import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { dirname, join } from "node:path"
import { createClientToolCallStore } from "@b4run/sqlite-storage"
import { MemorySaver } from "@langchain/langgraph"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createRuntimeFetchHandler } from "../src/lib/dev/runtime-fetch-core.ts"
import type { RequestStores } from "../src/lib/dev/runtime-server.ts"
import { startRuntimeServer } from "../src/lib/dev/runtime-server.ts"
import { fakePermissionsStore, memoryThreadsStore } from "./helpers/fetch-entry-fixture.ts"
import { buildStaticModulesForFixture } from "./helpers/static-modules-fixture.ts"

// What a client and an operator learn of a failure on the lane the Hono and
// Vercel targets use, where stores are opened per request and no Run is stored.

const SECRET = "postgres://app:hunter2@db.internal:5432/prod"
const GENERIC = "Run execution failed"
const SSE = "text/event-stream"
const PROTO = "application/vnd.ag-ui.event+proto"

const cleanups: Array<() => unknown> = []
let errors: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  errors = vi.spyOn(console, "error").mockImplementation(() => {})
})
afterEach(async () => {
  for (const close of cleanups.splice(0).reverse()) await close()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

const logged = () => errors.mock.calls.map((call: unknown[]) => call.join(" ")).join("\n")
const failureLines = () =>
  errors.mock.calls
    .map((call: unknown[]) => call.join(" "))
    .filter((line: string) => line.startsWith("B4.run run failed"))

const aguiBody = (extra: Record<string, unknown> = {}) => ({
  threadId: "thread-1",
  runId: "client-run-7",
  state: {},
  messages: [{ id: "u1", role: "user", content: "go" }],
  tools: [],
  context: [],
  forwardedProps: {},
  ...extra,
})

async function fixture(files: Record<string, string>) {
  const appRoot = await mkdtemp(join(import.meta.dirname, "../.request-stores-failure-"))
  cleanups.push(() => rm(appRoot, { force: true, recursive: true, maxRetries: 5 }))
  for (const [path, source] of Object.entries({
    "package.json": '{"type":"module"}',
    "b4.config.ts": "export default {}",
    ...files,
  })) {
    await mkdir(dirname(join(appRoot, path)), { recursive: true })
    await writeFile(join(appRoot, path), source)
  }
  return appRoot
}

async function app(
  files: Record<string, string>,
  requestStores: () => RequestStores | Promise<RequestStores> = () => ({}),
) {
  const appRoot = await fixture(files)
  const server = await startRuntimeServer({
    appRoot,
    port: 0,
    host: "127.0.0.1",
    requestStores,
  })
  cleanups.push(server.close)
  const post = async (path: string, body: unknown, accept = SSE) => {
    const response = await fetch(server.url + path, {
      method: "POST",
      headers: { accept, "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    })
    const text = await response.text()
    return {
      status: response.status,
      text,
      events: text
        .split("\n\n")
        .filter((frame) => frame.startsWith("data: "))
        .map((frame) => JSON.parse(frame.slice("data: ".length))),
    }
  }
  return {
    post,
    agui: (route: string, accept?: string) =>
      post(`/agui/${encodeURIComponent(route)}`, aguiBody(), accept),
  }
}

const throwing = (thrown: string) => ({
  "src/app/job/index.ts": `export const workflow = async () => { throw ${thrown} }`,
})

it.each([SSE, PROTO])(
  "tells an AG-UI client (%s) only that the run failed, and logs the cause once",
  async (accept) => {
    const send = await app(
      throwing(`Object.assign(new TypeError("cannot reach ${SECRET}"), { code: "ECONNREFUSED" })`),
    )
    const { status, text, events } = await send.agui("/job#workflow", accept)
    expect(status).toBe(200)
    expect(text).toContain(GENERIC)
    expect(text).not.toContain("cannot reach")
    expect(text).not.toContain("ECONNREFUSED")
    if (accept === SSE) expect(events.at(-1)).toEqual({ type: "RUN_ERROR", message: GENERIC })
    // No `run=`: this lane stores no Run, so there is no server id to name.
    expect(failureLines()).toEqual([
      "B4.run run failed — thread=thread-1 client_run=client-run-7 route=/job#workflow " +
        'error=TypeError message="cannot reach postgres://[redacted]@db.internal:5432/prod" ' +
        "code=ECONNREFUSED",
    ])
  },
  60_000,
)

it("leaves the message out of the log when the operator turned it off", async () => {
  vi.stubEnv("B4_LOG_ERROR_MESSAGE_DISABLED", "1")
  const send = await app(throwing(`new Error("quotes the prompt")`))
  expect((await send.agui("/job#workflow")).text).not.toContain("quotes the prompt")
  expect(failureLines()).toHaveLength(1)
  expect(logged()).toContain("error=Error")
  expect(logged()).not.toContain("quotes the prompt")
}, 60_000)

it("hides a throwing workflow tool and a failed model call alike", async () => {
  const provider = createServer((request, response) => {
    request.resume()
    response.writeHead(500, {
      "content-type": "application/json",
      "x-request-id": "req_123",
    })
    response.end(
      JSON.stringify({
        error: { message: "shard 7 is on fire", type: "server_error" },
      }),
    )
  })
  await new Promise<void>((resolve) => provider.listen(0, "127.0.0.1", resolve))
  cleanups.push(() => {
    provider.closeAllConnections()
    provider.close()
  })
  vi.stubEnv("OPENAI_BASE_URL", `http://127.0.0.1:${(provider.address() as AddressInfo).port}/v1`)
  vi.stubEnv("OPENAI_API_KEY", "sk-test-abcdefghijklmnop")
  const send = await app({
    "src/app/job/index.ts":
      "export const workflow = async (input, ctx) => ({ value: await ctx.tools.explode({}) })",
    "src/app/job/tools/explode.ts": `/** Explode. */
export default async (input: {}) => { throw new Error("tool exploded") }`,
    "src/app/chat/index.ts": `import { agent } from "@b4run/sdk"
export default agent({ model: "gpt-5.4-mini", systemPrompt: "Answer.", retry: { maxAttempts: 2, baseDelay: 0 } })`,
  })

  const tool = await send.agui("/job#workflow")
  expect(tool.events.at(-1)).toEqual({ type: "RUN_ERROR", message: GENERIC })
  expect(tool.text).not.toContain("tool exploded")
  expect(failureLines()).toHaveLength(1)
  expect(failureLines()[0]).toContain('message="tool exploded"')

  errors.mockClear()
  const model = await send.agui("/chat#agent")
  expect(model.events.at(-1)).toMatchObject({
    type: "RUN_ERROR",
    message: GENERIC,
  })
  expect(model.events.at(-1)).not.toHaveProperty("code")
  expect(model.text).not.toContain("shard 7")
  expect(failureLines()).toHaveLength(1)
  for (const field of ["route=/chat#agent", "shard 7 is on fire", "status=500"])
    expect(failureLines()[0]).toContain(field)
  expect(failureLines()[0]).toContain("request_id=req_123 model=gpt-5.4-mini attempts=2")
}, 60_000)

it("saves the same words on the thread as the client was told", async () => {
  const saver = new MemorySaver()
  const send = await app(
    {
      "src/app/chat/index.ts": `
import { AIMessage } from "@langchain/core/messages"
import { END, MessagesAnnotation, START, StateGraph } from "@langchain/langgraph"
export const agent = new StateGraph(MessagesAnnotation)
  .addNode("first", () => ({ messages: [new AIMessage("half")] }))
  .addNode("second", () => { throw new Error("cannot reach ${SECRET}") })
  .addEdge(START, "first").addEdge("first", "second").addEdge("second", END)
  .compile()`,
    },
    () => ({ checkpointer: saver }),
  )
  const { events } = await send.agui("/chat#agent")
  expect(events.at(-1)).toMatchObject({ type: "RUN_ERROR", message: GENERIC })
  const head = await saver.getTuple({
    configurable: { thread_id: "thread-1", checkpoint_ns: "" },
  })
  expect(JSON.stringify(head?.metadata ?? {})).not.toContain("cannot reach")
  expect(failureLines()).toHaveLength(1)
}, 60_000)

it("still sends the words an app chose, and logs no failed run for them", async () => {
  const send = await app({
    "src/middleware.ts": `
import { allow, defineMiddleware, reject } from "@b4run/sdk"
export default defineMiddleware({
  handle: (request) => request.routeId === "/closed" ? reject(403, { error: "no access" }) : allow(),
  after: (run) => {
    if (run.routeId === "/refused") return reject(422, { error: "refused: the answer said X" })
    throw new RangeError("after hook exploded")
  },
})`,
    "src/app/closed/index.ts": "export const workflow = async () => ({ ok: true })",
    "src/app/refused/index.ts": "export const workflow = async () => ({ ok: true })",
    "src/app/hook/index.ts": "export const workflow = async () => ({ ok: true })",
  })
  const closed = await send.agui("/closed#workflow")
  expect(closed.status).toBe(403)
  expect(closed.text).toContain("no access")
  const refused = await send.agui("/refused#workflow")
  expect(refused.events.at(-1)).toEqual({
    type: "RUN_ERROR",
    message: "refused: the answer said X",
    code: "middleware_rejected",
  })
  expect(logged()).toBe("")

  const hook = await send.agui("/hook#workflow")
  expect(hook.events.at(-1)).toEqual({ type: "RUN_ERROR", message: GENERIC })
  expect(failureLines()).toEqual([])
  expect(logged()).toContain("middleware after hook failed on /hook: RangeError")

  expect((await send.agui("/missing#workflow")).text).toContain("Unknown route: /missing#workflow")
  expect((await send.post(`/agui/${encodeURIComponent("/hook#workflow")}`, {})).status).toBe(400)
}, 60_000)

it("answers an unexpected failure before the stream with an opaque 500, and logs it", async () => {
  const job = {
    "src/app/job/index.ts": "export const workflow = async () => ({ ok: true })",
  }
  const secret = "cannot reach db.internal"
  const broken = memoryThreadsStore().store
  broken.updateMetadata = async () => {
    throw new Error(secret)
  }
  const sends = [
    await app(job, () => Promise.reject(new Error(secret))),
    await app(job, () => ({ threadsStore: broken })),
    await app({
      ...job,
      "src/auth.ts": `import { defineAuth } from "@b4run/sdk"
export default defineAuth({ authenticate: () => { throw new Error("${secret}") } })`,
    }),
    await app({
      ...job,
      "src/middleware.ts": `import { defineMiddleware } from "@b4run/sdk"
export default defineMiddleware(() => { throw new Error("${secret}") })`,
    }),
  ]
  for (const send of sends) {
    errors.mockClear()
    const { status, text } = await send.agui("/job#workflow")
    expect(status).toBe(500)
    expect(text).toContain("Unexpected runtime server failure")
    expect(text).not.toContain(secret)
    expect(logged()).toContain(secret)
  }
}, 120_000)

it("hides a storage failure that turns a finished run into a failed one", async () => {
  const { store } = memoryThreadsStore()
  const updateStatus = store.updateStatus.bind(store)
  store.updateStatus = async (id, status) => {
    if (status !== "busy") throw Object.assign(new Error(`lost ${SECRET}`), { code: "57P01" })
    return updateStatus(id, status)
  }
  const send = await app(
    {
      "src/app/job/index.ts": "export const workflow = async () => ({ ok: true })",
    },
    () => ({ threadsStore: store }),
  )
  const { events, text } = await send.agui("/job#workflow")
  expect(events.at(-1)).toEqual({ type: "RUN_ERROR", message: GENERIC })
  expect(text).not.toContain("RUN_FINISHED")
  expect(failureLines()).toHaveLength(1)
  expect(failureLines()[0]).toContain("code=57P01")
  expect(failureLines()[0]).not.toContain("hunter2")
}, 60_000)

it("runs no route for Agent Protocol requests, which need stored Runs", async () => {
  const send = await app(throwing(`new Error("${SECRET}")`))
  for (const path of ["/runs/wait", "/runs/stream"]) {
    const { status, text } = await send.post(path, {
      agent_id: "/job#workflow",
      thread_id: crypto.randomUUID(),
      if_not_exists: "create",
      input: {},
    })
    expect(status).toBeGreaterThanOrEqual(400)
    expect(JSON.parse(text)).toEqual({
      code: expect.any(String),
      message: expect.any(String),
    })
    expect(text).not.toContain("postgres")
  }
  expect(failureLines()).toEqual([])
}, 60_000)

/** The handler a generated Hono or Vercel entry builds: a manifest, and no filesystem. */
async function generated(files: Record<string, string>, stores: RequestStores = {}) {
  const appRoot = await fixture(files)
  const handler = await createRuntimeFetchHandler({
    appRoot,
    config: {
      server: {
        agui: { clientForwardedProps: { "/chat": ["responseSchema"] }, clientTools: ["/own"] },
      },
    },
    modules: await buildStaticModulesForFixture(appRoot),
    protocolProfile: "host-reduced",
    requestStores: () => ({
      checkpointer: new MemorySaver(),
      permissionsStore: fakePermissionsStore(),
      threadsStore: memoryThreadsStore().store,
      ...stores,
    }),
  })
  cleanups.push(() => handler.close())
  return (route: string, body = aguiBody()) =>
    handler.fetch(
      new Request(`http://localhost/agui/${encodeURIComponent(route)}`, {
        method: "POST",
        headers: { accept: SSE, "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    )
}

it("tears a stream down without the cause, which a Node host would write to the client", async () => {
  const post = await generated(
    {
      "src/app/job/index.ts": "export const workflow = async () => ({ ok: true })",
    },
    {
      runAdmission: {
        signal: new AbortController().signal,
        tryAcquire: async () => true,
        release: () => Promise.reject(new Error(`lost ${SECRET}`)),
      },
    },
  )
  const failure = await (await post("/job#workflow")).text().catch((error: unknown) => error)
  expect(failure).toBeInstanceOf(Error)
  expect((failure as Error).message).toBe(GENERIC)
  expect(failureLines()).toHaveLength(1)
  expect(failureLines()[0]).toContain("lost postgres://[redacted]@db.internal")
}, 60_000)

it("still says why it refused a request that only the run can judge there", async () => {
  const appDir = await mkdtemp(join(import.meta.dirname, "../.request-stores-tools-"))
  cleanups.push(() => rm(appDir, { force: true, recursive: true, maxRetries: 5 }))
  const clientToolStore = createClientToolCallStore({ path: join(appDir, "calls.sqlite") })
  const post = await generated(
    {
      "src/app/own/index.ts": "export const agent = { invoke: async () => ({ messages: [] }) }",
      "src/app/chat/index.ts": `import { agent } from "@b4run/sdk"
export default agent({ model: "gemini-2.5-flash", provider: "google", systemPrompt: "Answer." })`,
    },
    { clientToolStore },
  )
  const schema = { responseSchema: { type: "object", properties: {} } }
  const tools = [{ name: "pick", description: "Pick.", parameters: { type: "object" } }]
  const refused = [
    [await post("/chat#agent", aguiBody({ forwardedProps: schema })), /response schema/],
    [await post("/own#agent", aguiBody({ tools, threadId: "thread-2" })), /client-provided tools/],
  ] as const
  for (const [response, reason] of refused) {
    const text = await response.text()
    expect(text).toContain("RUN_ERROR")
    expect(text).toMatch(reason)
    expect(text).not.toContain(GENERIC)
  }
  expect(failureLines()).toEqual([])
}, 60_000)

it("keeps the cause out of the answer to a request that shutdown cut short", async () => {
  const appRoot = await fixture({
    "src/app/job/index.ts": "export const workflow = async () => ({ ok: true })",
  })
  let fail!: (error: Error) => void
  let opened!: () => void
  const opening = new Promise<void>((resolve) => {
    opened = resolve
  })
  const handler = await createRuntimeFetchHandler({
    appRoot,
    config: {},
    modules: await buildStaticModulesForFixture(appRoot),
    requestStores: () =>
      new Promise((_, reject) => {
        fail = reject
        opened()
      }),
  })
  const pending = handler.fetch(new Request("http://localhost/threads", { method: "POST" }))
  await opening
  const closing = handler.close()
  fail(new Error(`lost ${SECRET}`))
  const response = await pending
  await closing
  expect(response.status).toBe(503)
  const text = await response.text()
  expect(text).toContain("Request canceled during server shutdown")
  expect(text).not.toContain("postgres")
}, 60_000)
