import { EventEmitter, once } from "node:events"
import { createServer, type RequestListener } from "node:http"
import type { Server } from "node:net"
import { createServer as createTlsServer } from "node:tls"
import { afterEach, expect, it, vi } from "vitest"
import { createWebhookTransport } from "../src/lib/runtime/webhook-transport.ts"

const lookup = vi.hoisted(() => vi.fn())
vi.mock("node:dns/promises", () => ({ lookup }))

const runId = "11111111-2222-4333-8444-555555555555"
const body = JSON.stringify({ output: "done ☀" })
const signal = new AbortController().signal
const transport = createWebhookTransport()
const local = createWebhookTransport({
  allowPrivate: (url, address) => url.hostname === "callback.test" && address === "127.0.0.1",
})
const loopback = { address: "127.0.0.1", family: 4 }
const servers: Server[] = []

async function listen(server: Server) {
  servers.push(server)
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  const address = server.address()
  if (!address || typeof address === "string") throw new Error("Expected TCP server")
  return `callback.test:${address.port}`
}

async function receiver(handler: RequestListener) {
  lookup.mockResolvedValue([loopback])
  return `http://${await listen(createServer(handler))}/hook?q=1`
}

afterEach(async () => {
  lookup.mockReset()
  await Promise.all(servers.splice(0).map((server) => server[Symbol.asyncDispose]()))
})

it("admits public HTTPS only and refuses ambiguous or credentialed URLs even with an exception", async () => {
  await transport.validate("https://8.8.8.8")
  await transport.validate("https://[2606:4700:4700::1111]")
  const permissive = createWebhookTransport({ allowPrivate: () => true })
  await permissive.validate("http://[::1]")
  await permissive.validate("http://10.0.0.1")
  await permissive.validate("https://[fc00::1]")
  for (const target of [
    "bad:secret",
    "https:8.8.8.8",
    "https://secret@127.0.0.1",
    "https://@127.0.0.1",
    "https://127.0.0.1/#fragment",
    "http://8.8.8.8",
    "file:///etc/hosts",
    "http://[::ffff:8.8.8.8]",
    "http://169.254.169.254",
    "https://255.255.255.255",
  ]) {
    await expect(permissive.validate(target)).rejects.toThrow(/^Invalid webhook destination$/)
  }
})

it("blocks non-public addresses including mapped, translated and abbreviated forms", async () => {
  for (const host of [
    "0.0.0.0",
    "10.0.0.1",
    "100.64.0.1",
    "127.1",
    "0x7f000001",
    "169.254.169.254",
    "172.31.1.1",
    "192.168.0.1",
    "198.18.0.1",
    "224.0.0.1",
    "255.255.255.255",
    "[::1]",
    "[::ffff:127.0.0.1]",
    "[64:ff9b::a00:1]",
    "[fc00::1]",
    "[fe80::1]",
    "[2002:7f00:1::]",
    "[ff02::1]",
  ]) {
    await expect(transport.validate(`https://${host}`)).rejects.toThrow(
      "Invalid webhook destination",
    )
  }
  expect(lookup).not.toHaveBeenCalled()
})

it("checks all addresses and rechecks on delivery after a public admission", async () => {
  const target = "https://callback.test/hook"
  const publicAddress = { address: "8.8.8.8", family: 4 }
  lookup
    .mockResolvedValueOnce([publicAddress, loopback])
    .mockResolvedValueOnce([publicAddress])
    .mockResolvedValueOnce([loopback])
  await expect(transport.validate(target)).rejects.toThrow("Invalid webhook destination")
  await transport.validate(target)
  expect(await transport.send(target, runId, body, 1000, signal)).toEqual({ state: "failed" })
})

it("pins a permitted local destination, keeps Host, and POSTs exactly the serialized callback", async () => {
  const received = vi.fn()
  const target = await receiver(async (req, res) => {
    let text = ""
    for await (const chunk of req.setEncoding("utf8")) text += chunk
    received(req.method, req.url, req.headers, text)
    res.writeHead(204).end()
  })
  await expect(transport.validate(target)).rejects.toThrow("Invalid webhook destination")
  await local.validate(target)
  lookup.mockClear()
  expect(await local.send(target, runId, body, 1000, signal)).toEqual({ state: "delivered" })
  expect(lookup).toHaveBeenCalledTimes(1)
  expect(received).toHaveBeenCalledWith(
    "POST",
    "/hook?q=1",
    {
      host: new URL(target).host,
      "content-type": "application/json",
      "content-length": String(Buffer.byteLength(body)),
      "b4-webhook-id": runId,
      connection: "close",
    },
    body,
  )
})

it("dials the checked IP with the original TLS server name and retries a failed handshake", async () => {
  const names: string[] = []
  const host = await listen(
    createTlsServer({
      SNICallback(name, callback) {
        names.push(name)
        callback(new Error("Stop before sending any data"))
      },
    }),
  )
  lookup.mockResolvedValue([loopback])
  expect(await local.send(`https://${host}`, runId, body, 1000, signal)).toEqual({ state: "retry" })
  expect(names).toEqual(["callback.test"])
})

it.each<[number, string]>([
  [200, "delivered"],
  [299, "delivered"],
  [307, "failed"],
  [401, "failed"],
  [408, "retry"],
  [429, "retry"],
  [500, "retry"],
  [599, "retry"],
  [600, "failed"],
])("classifies HTTP %i without following redirects", async (status, state) => {
  let count = 0
  const target = await receiver((_req, res) => {
    count++
    res.writeHead(status, { Location: "/elsewhere", "Retry-After": "7" }).end("response")
  })
  expect(await local.send(target, runId, body, 1000, signal)).toEqual(
    state === "retry" ? { state, retryAfterMs: 7000 } : { state },
  )
  expect(count).toBe(1)
})

it("bounds Retry-After dates and ignores malformed delays", async () => {
  const future = new Date(Date.now() + 3_600_000).toUTCString()
  for (const [value, expected] of [
    [future, { retryAfterMs: 600_000 }],
    ["-1", {}],
  ] as const) {
    const target = await receiver((_req, res) => res.writeHead(429, { "Retry-After": value }).end())
    expect(await local.send(target, runId, body, 1000, signal)).toEqual({
      state: "retry",
      ...expected,
    })
  }
})

it.each([1, 64 * 1024])(
  "accepts a 2xx without waiting for a stalled %i byte body",
  async (size) => {
    const target = await receiver((_req, res) => res.write(Buffer.alloc(size)))
    expect(await local.send(target, runId, body, 1000, signal)).toEqual({ state: "delivered" })
  },
)

it("redacts lookup errors, retries network failures and bounds DNS and HTTP by the same deadline", async () => {
  const target = await receiver(() => {})
  lookup
    .mockRejectedValueOnce(new Error("private DNS failure"))
    .mockRejectedValueOnce(new Error("private DNS failure"))
  await expect(local.validate(target)).rejects.toThrow(/^Invalid webhook destination$/)
  expect(await local.send(target, runId, body, 1000, signal)).toEqual({ state: "retry" })
  lookup.mockReturnValueOnce(new Promise(() => {}))
  expect(await local.send(target, runId, body, 30, signal)).toEqual({ state: "retry" })
  expect(await local.send(target, runId, body, 30, signal)).toEqual({ state: "retry" })
})

it("aborts a pending lookup without letting a late answer start a request", async () => {
  const controller = new AbortController()
  const pending = new EventEmitter()
  const received = vi.fn()
  const target = await receiver(received)
  lookup.mockReturnValueOnce(once(pending, "answer"))
  const sending = local.send(target, runId, body, 10_000, controller.signal)
  controller.abort()
  expect(await sending).toEqual({ state: "retry" })
  pending.emit("answer", loopback)
  await new Promise<void>((resolve) => setImmediate(resolve))
  expect(received).not.toHaveBeenCalled()
})

it("applies the ten second cap even to a caller requesting a longer DNS wait", async () => {
  vi.useFakeTimers()
  try {
    lookup.mockReturnValueOnce(new Promise(() => {}))
    const sending = local.send("https://callback.test", runId, body, 60_000, signal)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(await sending).toEqual({ state: "retry" })
  } finally {
    vi.useRealTimers()
  }
})

it("does not retry a redirect with a stalled response body", async () => {
  const target = await receiver((_req, res) => {
    res.writeHead(307, { Location: "/other" }).flushHeaders()
  })
  expect(await local.send(target, runId, body, 500, signal)).toEqual({ state: "failed" })
})

it("closes unexpected protocol upgrades as terminal responses", async () => {
  const target = await receiver((_req, res) => {
    res.writeHead(101, { Connection: "Upgrade", Upgrade: "example" }).end()
  })
  expect(await local.send(target, runId, body, 500, signal)).toEqual({ state: "failed" })
})
