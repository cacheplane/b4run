import { once } from "node:events"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { allow, defineAuth, type MiddlewareHandler, reject } from "@b4run/sdk"
import type { B4Thread, RuntimeStorageFactory } from "@b4run/sdk/agent-protocol"
import { PostgreSqlContainer } from "@testcontainers/postgresql"
import { Pool } from "pg"
import { afterEach, expect, it, vi } from "vitest"
import WebSocket from "ws"
import { postgresRuntimeStorage } from "../../postgres-storage/dist/node.js"
import { startRuntimeServer } from "../src/lib/dev/runtime-server.ts"
import { serve } from "../src/lib/dev/serve.ts"

const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn()
})

async function fixture(runtimeStorage?: RuntimeStorageFactory, middleware?: MiddlewareHandler) {
  const appRoot = await mkdtemp(join(import.meta.dirname, "../.protocol-sockets-"))
  cleanup.push(() => rm(appRoot, { recursive: true, force: true, maxRetries: 5 }))
  await writeFile(join(appRoot, "package.json"), '{"type":"module"}')
  await writeFile(join(appRoot, "b4.config.ts"), "export default {}")
  const dir = join(appRoot, "src/app/echo")
  await mkdir(dir, { recursive: true })
  await writeFile(
    join(dir, "index.ts"),
    "export const agent = { async invoke() { return { answer: 42 } } }",
  )
  let revoked = false
  let blocked = ""
  let before: ((operation: string) => Promise<void>) | undefined
  const options = {
    appRoot,
    ...(middleware ? { middleware } : {}),
    auth: defineAuth({
      authenticate: ({ headers }) => {
        const id = headers["x-user"]
        return id && !revoked ? { id } : reject(401)
      },
    }),
    ...(runtimeStorage ? { config: { runtimeStorage } } : {}),
  }
  const boot = () =>
    startRuntimeServer({
      ...options,
      threadAccess: {
        fallback: async ({ operation }) => {
          await before?.(operation)
          return operation === blocked ? { decision: "deny" } : { decision: "allow" }
        },
      },
    })
  let server = await boot()
  cleanup.push(() => server.close())
  const request = async (path: string, body?: unknown) => {
    const response = await fetch(server.url + path, {
      signal: AbortSignal.timeout(10000),
      headers: { "content-type": "application/json", "x-user": "alice" },
      ...(body === undefined ? {} : { method: "POST", body: JSON.stringify(body) }),
    })
    expect(response.status).toBe(200)
    return response.json()
  }
  return {
    request,
    appRoot,
    options,
    close: () => server.close(),
    async replace(threadId: string) {
      const response = await fetch(`${server.url}/threads/${threadId}`, {
        method: "DELETE",
        headers: { "x-user": "alice" },
      })
      expect(response.status).toBe(204)
      return request("/threads", { thread_id: threadId })
    },
    pause(operation: string) {
      let release!: () => void
      const wait = new Promise<void>((done) => {
        release = done
      })
      const started = new Promise<void>((entered) => {
        before = async (name) => {
          if (name === operation) {
            before = undefined
            entered()
            await wait
          }
        }
      })
      cleanup.push(async () => release())
      return { started, release }
    },
    restart: async () => {
      await server.close()
      server = await boot()
    },
    revoke: () => {
      revoked = true
    },
    block: (operation: string) => {
      blocked = operation
    },
    url: (thread: string) => `${server.url.replace("http:", "ws:")}/threads/${thread}/stream`,
  }
}

async function connect(url: string, user = "alice") {
  const ws = new WebSocket(url, { headers: { "x-user": user } })
  cleanup.push(async () => ws.terminate())
  const queue: unknown[] = []
  let wake: (() => void) | undefined
  ws.on("message", (data) => {
    queue.push(JSON.parse(data.toString()))
    wake?.()
  })
  const next = async () => {
    if (!queue.length)
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error("WebSocket read timeout")), 5000)
        wake = () => {
          clearTimeout(timeout)
          resolve()
        }
      })
    return queue.shift()
  }
  await once(ws, "open")
  return {
    ws,
    next,
    command: (id: number, method: string, params: unknown) => {
      ws.send(JSON.stringify({ id, method, params }))
      return next()
    },
    async subscribe(channels: string[]) {
      const response = await this.command(1, "subscription.subscribe", { channels })
      expect(response).toMatchObject({
        type: "success",
        id: 1,
        result: { subscriptionId: expect.any(String) },
      })
      return (response as { result: { subscriptionId: string } }).result.subscriptionId
    },
    async close() {
      ws.close()
      await once(ws, "close")
    },
  }
}

async function refused(url: string, user: string, status: number, origin?: string) {
  const client = new WebSocket(url, { headers: { "x-user": user }, ...(origin ? { origin } : {}) })
  client.on("error", () => {})
  try {
    const [, res] = await once(client, "unexpected-response")
    expect(res.statusCode).toBe(status)
    res.resume()
  } finally {
    client.terminate()
  }
}

it("authenticates and gates the Thread before 101 and resolves authority on every command", async () => {
  const app = await fixture()
  const thread = (await app.request("/threads", {})) as B4Thread
  const url = app.url(thread.thread_id)
  await refused(url, "", 401)
  await refused(url, "alice", 403, "https://untrusted.example")
  app.block("thread.stream")
  await refused(url, "alice", 404)
  app.block("")
  expect(await app.request("/agents/%2Fecho%23agent")).toMatchObject({
    capabilities: { "run.b4.protocol": { transports: { websocket: true } } },
  })
  const peer = await connect(url)
  peer.ws.send("{")
  expect(await peer.next()).toMatchObject({ type: "error", id: null, error: "invalid_argument" })
  expect(await peer.command(2, "state.listCheckpoints", {})).toMatchObject({
    type: "success",
    id: 2,
  })
  app.revoke()
  expect(
    await peer.command(3, "run.start", { assistantId: "/echo#agent", input: "test" }),
  ).toMatchObject({ type: "error", id: 3, error: "permission_denied" })
}, 30000)

it("applies POST command policy to live frames and each restored filter", async () => {
  let deny = "run.start"
  const app = await fixture(undefined, ({ method, url, body }) => {
    const command = body as { method?: string; params?: { channels?: string[] } } | undefined
    if (
      method === "POST" &&
      url.endsWith("/commands") &&
      command?.method === deny &&
      (deny !== "subscription.subscribe" || command.params?.channels?.includes("lifecycle"))
    )
      return reject(403)
    return allow({})
  })
  const { thread_id } = (await app.request("/threads", {})) as B4Thread
  const url = app.url(thread_id)
  const peer = await connect(url)
  const params = { assistantId: "/echo#agent", input: {} }
  const refused = await app.request(`/threads/${thread_id}/commands`, {
    id: 1,
    method: "run.start",
    params,
  })
  expect(refused).toMatchObject({ type: "error", id: 1 })
  expect(await peer.command(1, "run.start", params)).toEqual(refused)
  expect(await app.request("/runs/search", { thread_id })).toEqual([])
  const subscription = await peer.subscribe(["lifecycle"])
  await peer.close()
  const { run } = (await app.request("/runs/wait", {
    thread_id,
    agent_id: "/echo#agent",
    input: {},
  })) as { run: { run_id: string } }
  const client = await connect(url)
  const restore = { runId: run.run_id, subscriptions: [subscription] }
  deny = "subscription.subscribe"
  expect(await client.command(2, "subscription.reconnect", restore)).toMatchObject({
    type: "error",
    id: 2,
  })
  deny = ""
  expect(await client.command(3, "subscription.reconnect", restore)).toMatchObject({
    type: "success",
    result: { restored: true },
  })
  for (const event of ["started", "running", "completed"])
    expect(await client.next()).toMatchObject({ method: "lifecycle", params: { data: { event } } })
  deny = "subscription.subscribe"
  await app.request("/runs/wait", { thread_id, agent_id: "/echo#agent", input: {} })
  expect(await client.next()).toMatchObject({ type: "error", id: null })
}, 30000)

it("runs the composed host guard before a WebSocket upgrade", async () => {
  const app = await fixture()
  const thread = (await app.request("/threads", {})) as B4Thread
  await app.close()
  const server = await serve({
    ...app.options,
    installSignalHandlers: false,
    guard(req, res) {
      if (req.headers["x-user"] === "alice") return false
      res.writeHead(403).end()
      return true
    },
  })
  cleanup.push(() => server.close())
  const url = `${server.url.replace("http:", "ws:")}/threads/${thread.thread_id}/stream`
  await refused(url, "bob", 403)
  await connect(url)
}, 30000)

it("cannot admit a command on a successor generation after its preflight passed", async () => {
  const app = await fixture()
  const thread = (await app.request("/threads", {})) as B4Thread
  const peer = await connect(app.url(thread.thread_id))
  const pause = app.pause("run.create")
  const admission = peer.command(1, "run.start", { assistantId: "/echo#agent", input: {} })
  await pause.started
  try {
    const replacement = (await app.replace(thread.thread_id)) as B4Thread
    expect(replacement.metadata.b4.generation).not.toBe(thread.metadata.b4.generation)
  } finally {
    pause.release()
  }
  expect(await admission).toMatchObject({
    type: "error",
    meta: { b4: { code: "stale_generation" } },
  })
  expect(await app.request(`/threads/${thread.thread_id}`)).toMatchObject({
    metadata: { b4: { throughSeq: 0, run: null } },
  })
}, 30000)

it("closes an overloaded socket explicitly without stalling other clients", async () => {
  const app = await fixture()
  const thread = (await app.request("/threads", {})) as B4Thread
  const peer = await connect(app.url(thread.thread_id))
  const pause = app.pause("state.listCheckpoints")
  const frame = JSON.stringify({ id: 1, method: "state.listCheckpoints", params: {} })
  peer.ws.send(frame)
  await pause.started
  try {
    const ended = once(peer.ws, "close")
    for (let i = 0; i < 80; i++) peer.ws.send(frame)
    expect((await ended)[0]).toBe(1013)
  } finally {
    pause.release()
  }
  const next = await connect(app.url(thread.thread_id))
  expect(await next.command(2, "state.listCheckpoints", {})).toMatchObject({ type: "success" })
}, 30000)

it("replays from the original join before a first cursor, even across key rotation and a later Run", async () => {
  const app = await fixture()
  const thread = (await app.request("/threads", {})) as B4Thread
  const url = app.url(thread.thread_id)
  const peer = await connect(url)
  const one = await peer.subscribe(["lifecycle"])
  const two = await peer.subscribe(["lifecycle"])
  expect(one).not.toBe(two)
  await peer.close()
  const body = { thread_id: thread.thread_id, agent_id: "/echo#agent", input: {} }
  const first = (await app.request("/runs/wait", body)) as { run: { run_id: string } }
  const second = (await app.request("/runs/wait", body)) as { run: { run_id: string } }
  const command = { runId: first.run.run_id, subscriptions: [one, two] }
  const client = await connect(url)
  const now = Date.now()
  const clock = vi.spyOn(Date, "now")
  try {
    clock.mockReturnValue(now + 86_400_001)
    expect(await client.command(4, "subscription.reconnect", command)).toMatchObject({
      result: { restored: false },
      meta: { b4: { code: "resync_required" } },
    })
    clock.mockReturnValue((Math.floor(now / 86_400_000) + 1) * 86_400_000)
    expect(await client.command(5, "subscription.reconnect", command)).toMatchObject({
      result: { restored: true },
    })
  } finally {
    clock.mockRestore()
  }
  for (const runId of [first.run.run_id, second.run.run_id]) {
    for (const event of ["started", "running", "completed"])
      expect(await client.next()).toMatchObject({
        method: "lifecycle",
        params: { data: { event } },
        b4: { runId },
      })
  }
}, 30000)

async function replay(a: Awaited<ReturnType<typeof fixture>>, b = a) {
  const thread = (await a.request("/threads", {})) as B4Thread
  const peer = await connect(a.url(thread.thread_id))
  const subscription = await peer.subscribe(["lifecycle"])
  const removed = await peer.subscribe(["values"])
  expect(await peer.next()).toMatchObject({
    method: "values",
    b4: { delivery: "snapshot", throughSeq: 0 },
  })
  for (const type of ["success", "error"]) {
    expect(
      await peer.command(2, "subscription.unsubscribe", { subscriptionId: removed }),
    ).toMatchObject({
      type,
      ...(type === "error" ? { error: "no_such_subscription" } : { result: {} }),
    })
  }
  const result = await peer.command(3, "run.start", {
    assistantId: "/echo#agent",
    input: { query: "hello 🧭" },
  })
  expect(result).toMatchObject({ type: "success", id: 3, result: { runId: expect.any(String) } })
  const { runId } = (result as { result: { runId: string } }).result
  const first = (await peer.next()) as { eventId: string }
  expect(first).toMatchObject({ method: "lifecycle", params: { data: { event: "started" } } })
  await peer.close()
  expect(await a.request(`/runs/${runId}/wait`)).toMatchObject({ run: { status: "success" } })
  if (a === b) await a.restart()
  const url = b.url(thread.thread_id)
  const command = { runId, lastEventId: first.eventId, subscriptions: [subscription] }
  const other = await connect(url, "bob")
  expect(await other.command(4, "subscription.reconnect", command)).toMatchObject({
    error: "no_such_subscription",
  })
  await other.close()
  const client = await connect(url)
  expect(
    await client.command(5, "subscription.reconnect", {
      ...command,
      subscriptions: [`${subscription}x`],
    }),
  ).toMatchObject({ error: "no_such_subscription" })
  for (const lastEventId of [
    "invalid",
    `b4e1.${crypto.randomUUID()}.1`,
    `b4e1.${thread.metadata.b4.generation}.9007199254740991`,
  ]) {
    expect(
      await client.command(6, "subscription.reconnect", { ...command, lastEventId }),
    ).toMatchObject({
      type: "success",
      result: { restored: false },
      meta: {
        b4: {
          v: 1,
          code: "resync_required",
          generation: thread.metadata.b4.generation,
          oldestSeq: 1,
          latestSeq: expect.any(Number),
        },
      },
    })
  }
  b.block("subscription.subscribe")
  expect(await client.command(7, "subscription.reconnect", command)).toMatchObject({
    error: "permission_denied",
  })
  b.block("")
  expect(await client.command(8, "subscription.reconnect", command)).toMatchObject({
    type: "success",
    result: { restored: true },
  })
  for (const event of ["running", "completed"])
    expect(await client.next()).toMatchObject({
      method: "lifecycle",
      params: { data: { event } },
      b4: { runId },
    })
  expect(
    await client.command(9, "subscription.unsubscribe", { subscriptionId: removed }),
  ).toMatchObject({ error: "no_such_subscription" })
  await client.close()
  return { url, command }
}

it("recovers only requested filters after restart and rejects expired history", async () => {
  const app = await fixture()
  const { url, command } = await replay(app)
  const db = new DatabaseSync(join(app.appRoot, ".b4/agent-protocol/v1/runtime.sqlite"))
  try {
    db.prepare("DELETE FROM journal WHERE seq<=?").run(
      Number(command.lastEventId.split(".").at(-1)),
    )
  } finally {
    db.close()
  }
  const peer = await connect(url)
  expect(await peer.command(1, "subscription.reconnect", command)).toMatchObject({
    result: { restored: false },
    meta: { b4: { code: "resync_required" } },
  })
}, 30000)

it.skipIf(process.env.B4_TEST_PGSTORAGE !== "1")(
  "restores a live socket on an independent Postgres replica",
  async () => {
    const db = await new PostgreSqlContainer("postgres:16").withStartupTimeout(180000).start()
    cleanup.push(() => db.stop())
    const host = async () => {
      const pool = new Pool({ connectionString: db.getConnectionUri() })
      cleanup.push(() => pool.end())
      const replica = await fixture(
        postgresRuntimeStorage({ pool, schema: "sockets", tablePrefix: "b4_ap_v1_socket" }),
      )
      expect(await replica.request("/agents/%2Fecho%23agent")).toMatchObject({
        capabilities: { "run.b4.protocol": { profile: "node-postgres" } },
      })
      return replica
    }
    await replay(await host(), await host())
  },
  240000,
)
