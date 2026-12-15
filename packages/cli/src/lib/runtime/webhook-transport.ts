import { lookup } from "node:dns/promises"
import { once } from "node:events"
import { request as httpRequest } from "node:http"
import { request as httpsRequest } from "node:https"
import { BlockList, isIP } from "node:net"

type WebhookOptions = { allowPrivate?: (url: URL, address: string) => boolean }
type Delivery = { state: "delivered" | "retry" | "failed"; retryAfterMs?: number }

const attemptMs = 10_000

// Only private services and loopback are eligible for a server exception.
const privateServices = new BlockList()
privateServices.addSubnet("10.0.0.0", 8)
privateServices.addSubnet("100.64.0.0", 10)
privateServices.addSubnet("127.0.0.0", 8)
privateServices.addSubnet("172.16.0.0", 12)
privateServices.addSubnet("192.168.0.0", 16)
privateServices.addAddress("::1", "ipv6")
privateServices.addSubnet("fc00::", 7, "ipv6")

// Exclude special-use networks, including translation and tunnel prefixes.
// IPv6 must also be in the currently allocated global unicast range.
const reserved = new BlockList()
reserved.addSubnet("0.0.0.0", 8)
reserved.addSubnet("169.254.0.0", 16)
reserved.addSubnet("192.0.0.0", 24)
reserved.addSubnet("192.0.2.0", 24)
reserved.addSubnet("192.88.99.0", 24)
reserved.addSubnet("198.18.0.0", 15)
reserved.addSubnet("198.51.100.0", 24)
reserved.addSubnet("203.0.113.0", 24)
reserved.addSubnet("224.0.0.0", 3)
reserved.addSubnet("2001::", 23, "ipv6")
reserved.addSubnet("2001:db8::", 32, "ipv6")
reserved.addSubnet("2002::", 16, "ipv6")
reserved.addSubnet("3fff::", 20, "ipv6")
const globalV6 = new BlockList()
globalV6.addSubnet("2000::", 3, "ipv6")

function permitted(url: URL, address: string, options: WebhookOptions) {
  const family = isIP(address)
  if (!family) return false
  const type = family === 4 ? "ipv4" : "ipv6"
  if (privateServices.check(address, type)) {
    return options.allowPrivate?.(new URL(url), address) === true
  }
  if (type === "ipv6" && !globalV6.check(address, type)) return false
  return url.protocol === "https:" && !reserved.check(address, type)
}

async function resolveTarget(destination: string, options: WebhookOptions, signal: AbortSignal) {
  // Check the raw authority too. URL normalizes empty userinfo and backslashes.
  if (!/^https?:\/\/[^/?#@]+(?:[/?]|$)/i.test(destination) || /[\s\\#]/.test(destination)) return
  const url = URL.parse(destination)
  if (!url || url.username || url.password || url.port === "0") return
  const hostname = url.hostname.replace(/^\[|\]$/g, "")
  signal.throwIfAborted()
  const answers = isIP(hostname)
    ? [{ address: hostname }]
    : await Promise.race([lookup(hostname, { all: true }), once(signal, "abort").then(() => [])])
  signal.throwIfAborted()
  const address = answers[0]?.address
  if (!address) throw new Error("No DNS answer")
  if (!answers.every(({ address }) => permitted(url, address, options))) return
  return { url, hostname, address }
}

function classify(status: number, retryAfter?: string): Delivery {
  if (status >= 200 && status < 300) return { state: "delivered" }
  if (status !== 408 && status !== 429 && (status < 500 || status >= 600))
    return { state: "failed" }
  if (retryAfter) {
    const delay = /^\d+$/.test(retryAfter)
      ? Number(retryAfter) * 1000
      : /^[a-z]+,/i.test(retryAfter)
        ? Date.parse(retryAfter) - Date.now()
        : Number.NaN
    if (delay >= 0) return { state: "retry", retryAfterMs: Math.min(delay, 600_000) }
  }
  return { state: "retry" }
}

function post(
  { url, hostname, address }: { url: URL; hostname: string; address: string },
  runId: string,
  body: string,
  signal: AbortSignal,
): Promise<Delivery> {
  return new Promise((resolve, reject) => {
    // Use a fresh socket to the approved IP. Keep HTTP and TLS identity tied to
    // the original authority, with no second lookup, automatic redirects or auth.
    const request = url.protocol === "https:" ? httpsRequest : httpRequest
    const req = request(
      {
        hostname: address,
        port: url.port || (url.protocol === "https:" ? 443 : 80),
        ...(isIP(hostname) ? {} : { servername: hostname }),
        agent: false,
        signal,
        method: "POST",
        path: url.pathname + url.search,
        headers: {
          Host: url.host,
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body),
          "B4-Webhook-Id": runId,
        },
      },
      (res) => {
        const result = classify(res.statusCode ?? 0, res.headers["retry-after"])
        // No response payload is consumed. Even a stalled or unbounded body
        // cannot turn a confirmed acknowledgement into a duplicate attempt.
        resolve(result)
        res.destroy()
      },
    )
    // Node detaches an upgraded socket from the request and its abort signal.
    req.on("upgrade", (_res, socket) => {
      socket.destroy()
      resolve({ state: "failed" })
    })
    req.on("error", reject)
    req.end(body)
  })
}

export function createWebhookTransport(options: WebhookOptions = {}) {
  return {
    async validate(destination: string): Promise<void> {
      try {
        if (await resolveTarget(destination, options, AbortSignal.timeout(attemptMs))) return
      } catch {
        // A parser, DNS or policy error can contain a sensitive destination.
      }
      throw new Error("Invalid webhook destination")
    },
    async send(
      destination: string,
      runId: string,
      body: string,
      timeoutMs: number,
      signal: AbortSignal,
    ): Promise<Delivery> {
      if (signal.aborted || !(timeoutMs > 0)) return { state: "retry" }
      const controller = new AbortController()
      const abort = () => controller.abort()
      const timer = setTimeout(abort, Math.min(timeoutMs, attemptMs))
      signal.addEventListener("abort", abort, { once: true })
      try {
        const target = await resolveTarget(destination, options, controller.signal)
        if (!target) return { state: "failed" }
        controller.signal.throwIfAborted()
        return await post(target, runId, body, controller.signal)
      } catch {
        return { state: "retry" }
      } finally {
        clearTimeout(timer)
        signal.removeEventListener("abort", abort)
      }
    },
  }
}
