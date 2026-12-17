// Opt-in transport check. Never print peer-controlled data, URLs or credentials.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import type { IncomingMessage } from "node:http"
import { request } from "node:https"
import { pathToFileURL } from "node:url"
import WebSocket, { createWebSocketStream } from "ws"
import { z } from "zod"

const uuid = z.uuid()
const bytes = 1024 * 1024
const message = z.object({
  role: z.literal("assistant"),
  content: z.union([
    z.string(),
    z
      .array(z.object({ type: z.literal("text"), text: z.string() }))
      .transform((blocks) => blocks.map((b) => b.text).join("")),
  ]),
})

type Target = { url: string; token: string; agent: string }

function transport(base: URL, token: string, ca?: Buffer) {
  const root = base.href.replace(/\/$/, "")
  const signal = AbortSignal.timeout(90000)
  const headers = (bearer: string) => (bearer ? { authorization: `Bearer ${bearer}` } : {})
  const tls = { rejectUnauthorized: true, ...(ca ? { ca } : {}) }
  async function http(path: string, body?: unknown, bearer = token): Promise<unknown> {
    const req = request(root + path, {
      ...tls,
      signal,
      agent: false,
      method: body ? "POST" : "GET",
      headers: { ...headers(bearer), "content-type": "application/json" },
    })
    const ready = new Promise<IncomingMessage>((resolve, reject) => {
      req.once("response", resolve)
      req.once("error", reject)
    })
    req.end(JSON.stringify(body))
    const response = await ready
    try {
      if (bearer !== token) {
        assert(response.statusCode === 401 || response.statusCode === 403)
        return
      }
      assert(response.statusCode === 200)
      const chunks: Buffer[] = []
      let length = 0
      for await (const chunk of response) {
        length += chunk.length
        assert(length <= bytes)
        chunks.push(chunk)
      }
      return JSON.parse(Buffer.concat(chunks).toString())
    } finally {
      response.destroy()
    }
  }

  async function socket<T>(
    path: string,
    bearer: string,
    exchange?: (ws: WebSocket, next: () => Promise<unknown>) => Promise<T>,
  ) {
    signal.throwIfAborted()
    const ws = new WebSocket(`${root.replace(/^https:/, "wss:") + path}/stream`, {
      ...tls,
      headers: headers(bearer),
      followRedirects: false,
      handshakeTimeout: 10000,
      maxPayload: bytes,
      perMessageDeflate: false,
    })
    const close = () => ws.terminate()
    signal.addEventListener("abort", close, { once: true })
    ws.on("error", () => {}) // shutdown can race an unfinished upgrade
    try {
      const status = await new Promise<number>((resolve, reject) => {
        ws.once("error", reject)
        ws.once("unexpected-response", (_, response) => {
          response.destroy()
          resolve(response.statusCode ?? 0)
        })
        ws.once("open", () => resolve(101))
      })
      if (!exchange) {
        assert(status === 401 || status === 403)
        return
      }
      assert(status === 101)
      const stream = createWebSocketStream(ws, { readableObjectMode: true })
      // The socket may close while the HTTPS command is in flight. The iterator surfaces the error on read.
      stream.on("error", () => {})
      const frames = stream[Symbol.asyncIterator]()
      try {
        return await exchange(ws, async () => {
          const frame = await frames.next()
          assert(!frame.done && typeof frame.value === "string")
          return JSON.parse(frame.value)
        })
      } finally {
        stream.destroy()
      }
    } finally {
      signal.removeEventListener("abort", close)
      close()
    }
  }

  return { http, socket }
}

// Only the private integration fixture supplies a certificate. The command uses system trust.
export async function qualifyRemote({ url, token, agent }: Target, ca?: Buffer) {
  let stage = "configuration"
  try {
    const base = new URL(url)
    assert(base.protocol === "https:" && !base.username && !base.password && base.port !== "0")
    assert(!/[?#\\\s]/.test(url) && /^https:\/\/[^/@]+(\/|$)/.test(url))
    for (const part of url.split("/").slice(3)) {
      const decoded = decodeURIComponent(part)
      assert(decoded !== "." && decoded !== ".." && !/[\\/]/.test(decoded))
    }
    assert(/^[a-zA-Z0-9._~+/-]+=*$/.test(token) && agent.trim() && agent !== "." && agent !== "..")
    const { http, socket } = transport(base, token, ca)
    stage = "catalog"
    z.object({ agent_id: z.literal(agent) }).parse(
      await http(`/agents/${encodeURIComponent(agent)}`),
    )
    stage = "thread creation"
    const thread = randomUUID()
    const path = `/threads/${thread}`
    const threadSchema = z.object({
      thread_id: z.literal(thread),
      metadata: z.object({ b4: z.object({ generation: uuid }) }),
    })
    const created = threadSchema.parse(
      await http("/threads", { thread_id: thread, if_exists: "raise" }),
    )
    const generation = created.metadata.b4.generation

    for (const bearer of ["", randomUUID()]) {
      stage = "HTTPS refusal"
      await http(path, undefined, bearer)
      stage = "WSS refusal"
      await socket(path, bearer)
    }

    let cursor = 0
    function lifecycle(frame: unknown, runId: string, event: string) {
      const value = z
        .object({
          type: z.literal("event"),
          method: z.literal("lifecycle"),
          seq: z.int().positive(),
          params: z.object({ data: z.object({ event: z.literal(event) }) }),
          b4: z.object({
            generation: z.literal(generation),
            runId: z.literal(runId),
            turnId: z.literal(runId),
          }),
          eventId: z.string(),
        })
        .parse(frame)
      assert(value.seq > cursor && value.eventId === `b4e1.${generation}.${value.seq}`)
      cursor = value.seq
      return value.eventId
    }

    stage = "WSS subscription"
    const resume = await socket(path, token, async (ws, next) => {
      ws.send(
        JSON.stringify({
          id: 1,
          method: "subscription.subscribe",
          params: { channels: ["lifecycle"], namespaces: [[]] },
        }),
      )
      const { result } = z
        .object({
          id: z.literal(1),
          type: z.literal("success"),
          result: z.object({ subscriptionId: z.string().min(1) }),
        })
        .parse(await next())
      stage = "HTTPS admission"
      const submissionId = randomUUID()
      const reply = await http(`${path}/commands`, {
        id: 2,
        method: "run.start",
        params: {
          assistantId: agent,
          input: {
            messages: [
              {
                id: randomUUID(),
                role: "user",
                content: "Reply with exactly the word pong and nothing else.",
              },
            ],
          },
          metadata: { b4: { v: 1, submissionId, expected: { generation } } },
        },
      })
      const ack = z
        .object({
          id: z.literal(2),
          type: z.literal("success"),
          result: z.object({ runId: uuid }),
          meta: z.object({
            b4: z.object({
              receipt: z.object({
                submissionId: z.literal(submissionId),
                runId: uuid,
                replayed: z.literal(false),
              }),
            }),
          }),
        })
        .parse(reply)
      const runId = ack.result.runId
      assert(runId === ack.meta.b4.receipt.runId)
      stage = "WSS start"
      const lastEventId = lifecycle(await next(), runId, "started")
      return { runId, lastEventId, subscriptions: [result.subscriptionId] }
    })
    assert(resume)
    // Confirm settlement independently before reconnecting. This forces replay of the
    // completion, even on a slow provider, instead of just observing a future event.
    stage = "HTTPS settlement"
    const waited = await http(`/runs/${resume.runId}/wait`)
    z.object({
      run: z.object({
        run_id: z.literal(resume.runId),
        thread_id: z.literal(thread),
        status: z.literal("success"),
      }),
    }).parse(waited)
    stage = "WSS reconnect"
    await socket(path, token, async (ws, next) => {
      ws.send(JSON.stringify({ id: 3, method: "subscription.reconnect", params: resume }))
      z.object({
        id: z.literal(3),
        type: z.literal("success"),
        result: z.object({ restored: z.literal(true) }),
      }).parse(await next())
      stage = "WSS replay"
      for (const event of ["running", "completed"]) lifecycle(await next(), resume.runId, event)
    })
    stage = "HTTPS recovery"
    z.object({
      run_id: z.literal(resume.runId),
      thread_id: z.literal(thread),
      agent_id: z.literal(agent),
      status: z.literal("success"),
      metadata: z.object({
        b4: z.object({ phase: z.literal("settled"), reason: z.literal("completed") }),
      }),
    }).parse(await http(`/runs/${resume.runId}`))
    const recovered = threadSchema
      .extend({ messages: z.array(z.unknown()) })
      .parse(await http(path))
    assert(recovered.metadata.b4.generation === generation)
    assert(message.parse(recovered.messages.at(-1)).content.trim() === "pong")
  } catch {
    throw new Error(`Qualification failed at ${stage}`)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = process.env
  try {
    await qualifyRemote({
      url: env.B4APP_LIVE_B4_URL ?? "",
      token: env.B4APP_LIVE_B4_SECRET ?? "",
      agent: env.B4APP_LIVE_B4_AGENT_ID ?? "",
    })
    console.log(
      "Authenticated HTTPS and WSS transport checks passed. Deployment and provider identity require separate verification.",
    )
  } catch (error) {
    console.error((error as Error).message)
    process.exitCode = 1
  }
}
