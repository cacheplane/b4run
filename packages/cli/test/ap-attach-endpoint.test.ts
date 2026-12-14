import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { nativeThreadUUID } from "@b4run/ag-ui/view"
import { ownedThreads } from "@b4run/sdk"
import type { AspEvent, RecoveryV1 } from "@b4run/sdk/agent-protocol"
import { sqliteCheckpointer } from "@b4run/sqlite-storage"
import { AIMessage, type BaseMessage } from "@langchain/core/messages"
import { Annotation, END, START, StateGraph } from "@langchain/langgraph"
import { afterEach, expect, it } from "vitest"
import { createAimock } from "../../testing/dist/aimock-runner.js"
import { script } from "../../testing/dist/fixture-builder.js"
import { createRuntimeFetchHandler } from "../src/lib/dev/runtime-fetch-handler.ts"
import { createSseFrameParser } from "../src/lib/threads/sse-frames.ts"
import { headerAuth } from "./helpers/header-auth.ts"
import { createStandaloneNativeHandler } from "./helpers/standalone-native.ts"

const cleanup: Array<() => Promise<void> | void> = []

afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn()
})

/** Plain graph route: completes immediately, never parks, never checkpoints. */
const ECHO_ROUTE = ["export const graph = async () => ({ ok: true })", ""].join("\n")

/** Agent route with no gating: every tool it discovers under `tools/` runs
 * immediately. Used to give the live-producer tests a real checkpointer-backed
 * turn (agent routes checkpoint; plain graph routes never do) that a blocking
 * tool can hold open long enough to attach mid-run. */
const CHAT_ROUTE = [
  'import { agent } from "@b4run/sdk"',
  "export default agent({",
  '  model: "gpt-5-mini",',
  '  systemPrompt: "You are a test agent. Use the provided tools when asked.",',
  "})",
  "",
].join("\n")

/** Agent route whose `deployProd` tool requires human approval, so the first
 * call to it parks the turn on a real checkpointer-backed HITL interrupt. */
const PARK_ROUTE = [
  'import { agent } from "@b4run/sdk"',
  "export default agent({",
  '  model: "gpt-5-mini",',
  '  systemPrompt: "You are a test agent. Use the provided tools when asked.",',
  '  tools: { approve: ["deployProd"] },',
  "})",
  "",
].join("\n")

/** Ungated tool that blocks until a release file appears, so a live turn can
 * be held open deterministically. Modeled on the identical fixture in
 * run-cancellation.test.ts / pending-interrupts-endpoint.test.ts. Self-releases
 * after 15s so a bug here can never hang the suite forever. */
const SLOW_PING_TOOL = [
  'import { readFile, writeFile } from "node:fs/promises"',
  "/** Ping a host, slowly. */",
  "export default async function slowPing(input: {",
  "  startedFile: string",
  "  releaseFile: string",
  "}): Promise<string> {",
  "  await writeFile(input.startedFile, 'started')",
  "  const deadline = Date.now() + 15000",
  "  while (Date.now() < deadline) {",
  "    try { await readFile(input.releaseFile, 'utf8'); break } catch {}",
  "    await new Promise((r) => setTimeout(r, 25))",
  "  }",
  "  return 'pong'",
  "}",
  "",
].join("\n")

/** The approve-gated tool itself, made to block AFTER approval so the
 * resume-attach test can attach while the resumed turn is actually
 * executing. */
const BLOCKING_DEPLOY_TOOL = [
  'import { readFile, writeFile } from "node:fs/promises"',
  "/** Deploy to an environment, slowly. */",
  "export default async function deployProd(input: {",
  "  env: string",
  "  startedFile: string",
  "  releaseFile: string",
  "}): Promise<string> {",
  "  await writeFile(input.startedFile, 'started')",
  "  const deadline = Date.now() + 15000",
  "  while (Date.now() < deadline) {",
  "    try { await readFile(input.releaseFile, 'utf8'); break } catch {}",
  "    await new Promise((r) => setTimeout(r, 25))",
  "  }",
  "  return 'deployed to ' + input.env",
  "}",
  "",
].join("\n")

async function fixtureApp(overrides: Record<string, string> = {}): Promise<string> {
  const appRoot = await mkdtemp(join(tmpdir(), "b4-ap-attach-"))
  cleanup.push(() => rm(appRoot, { force: true, maxRetries: 5, recursive: true, retryDelay: 100 }))
  const files: Record<string, string> = {
    "b4.config.ts": "export default {}\n",
    "package.json": '{ "name": "ap-attach-fixture", "type": "module" }\n',
    "src/app/echo/index.ts": ECHO_ROUTE,
    ...overrides,
  }
  for (const [rel, body] of Object.entries(files)) {
    const filePath = join(appRoot, rel)
    await mkdir(dirname(filePath), { recursive: true })
    await writeFile(filePath, body, "utf8")
  }
  return appRoot
}

/** Point OPENAI_BASE_URL/OPENAI_API_KEY at a local aimock for this test,
 * restoring the previous env afterward. Call BEFORE creating the handler. */
async function withAimock(fixtures: ReturnType<ReturnType<typeof script>["build"]>): Promise<void> {
  const aimock = await createAimock({ fixtures: [] })
  cleanup.push(() => aimock.close())
  const prevBaseUrl = process.env.OPENAI_BASE_URL
  const prevKey = process.env.OPENAI_API_KEY
  process.env.OPENAI_BASE_URL = aimock.baseUrl
  process.env.OPENAI_API_KEY = process.env.OPENAI_API_KEY ?? "test-not-used"
  cleanup.push(() => {
    if (prevBaseUrl === undefined) delete process.env.OPENAI_BASE_URL
    else process.env.OPENAI_BASE_URL = prevBaseUrl
    if (prevKey === undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY = prevKey
  })
  aimock.addFixtures(fixtures)
}

async function waitForFile(path: string, timeoutMs = 15_000): Promise<string> {
  const startedAt = Date.now()
  while (Date.now() - startedAt < timeoutMs) {
    try {
      return await readFile(path, "utf8")
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
  }
  throw new Error(`probe file never appeared: ${path}`)
}

async function createHandler(
  appRoot: string,
  options: Partial<Parameters<typeof createRuntimeFetchHandler>[0]> = {},
) {
  const handler = await createRuntimeFetchHandler({
    auth: headerAuth("x-pause"),
    appRoot,
    apSseHeartbeatIntervalMs: 60_000,
    drainDeadlineMs: 250,
    ...options,
  })
  cleanup.push(() => handler.close())
  return handler
}

type Handler = Awaited<ReturnType<typeof createHandler>>

function chatAguiRequest(threadId: string, message: string, agent = "/chat#agent"): Request {
  return new Request(`http://localhost/agui/${encodeURIComponent(agent)}`, {
    body: JSON.stringify({
      context: [],
      forwardedProps: {},
      messages: [{ id: crypto.randomUUID(), role: "user", content: message }],
      runId: crypto.randomUUID(),
      state: {},
      threadId,
      tools: [],
    }),
    headers: { accept: "text/event-stream", "content-type": "application/json" },
    method: "POST",
  })
}

function post(path: string, body: unknown) {
  return new Request(`http://localhost${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
}

async function run(handler: Handler, thread_id: string, agent_id: string, message?: string) {
  const input = message ? { messages: [{ role: "user", content: message }] } : {}
  const response = await handler.fetch(
    post("/runs/wait", { thread_id, agent_id, input, if_not_exists: "create" }),
  )
  expect(response.status).toBe(200)
  return JSON.parse(await response.text()).run
}

async function thread(handler: Handler, id: string): Promise<RecoveryV1> {
  const response = await handler.fetch(new Request(`http://localhost/threads/${id}`))
  expect(response.status).toBe(200)
  return JSON.parse(await response.text()).metadata.b4
}

function attach(id: string) {
  return post(`/threads/${id}/stream`, { channels: ["values", "tools", "custom:b4.run"] })
}

async function observe(handler: Handler, id: string) {
  const response = await handler.fetch(attach(id))
  expect(response.status).toBe(200)
  expect(response.headers.get("content-type")).toMatch(/^text\/event-stream/)
  const reader = response.body?.getReader()
  if (!reader) throw new Error("empty stream")
  cleanup.push(() => reader.cancel())
  const parser = createSseFrameParser()
  const decoder = new TextDecoder()
  const next = async (): Promise<AspEvent | null> => {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return null
      const events = parser.push(decoder.decode(value, { stream: true }))
      if (!events.length) continue
      expect(events).toHaveLength(1)
      const frame = events[0]
      const event = frame?.data as AspEvent
      expect(frame?.event).toBe("message")
      expect(event.type).toBe("event")
      expect(frame?.id).toEqual(event.eventId)
      return event
    }
  }
  const snapshot = await next()
  expect(snapshot).toMatchObject({ method: "values", b4: { delivery: "snapshot", v: 1 } })
  expect(snapshot).not.toHaveProperty("seq")
  expect(snapshot).not.toHaveProperty("eventId")
  async function completion(runId: string) {
    const collected: AspEvent[] = []
    for (;;) {
      const item = await next()
      if (!item) throw new Error("stream ended before Run settled")
      expect(item.b4).toMatchObject({ runId })
      collected.push(item)
      if (item.method === "custom" && item.params.data.name === "b4.run") {
        const data = item.params.data.payload as { phase: string }
        if (data.phase === "settled") {
          expect(data).toMatchObject({ runId, status: "success" })
          return collected
        }
      }
    }
  }
  return { snapshot, next, completion }
}

it("hydrates a durable Thread and keeps observing after a settled Run until shutdown", async () => {
  const handler = await createHandler(await fixtureApp())
  const id = crypto.randomUUID()
  const settled = await run(handler, id, "/echo#graph")
  expect(settled.status).toBe("success")
  const { generation, throughSeq, run: latest, pending } = await thread(handler, id)
  expect(latest).toMatchObject({ runId: settled.run_id, phase: "settled" })
  expect(pending).toEqual([])
  const events = await observe(handler, id)
  expect(events.snapshot?.b4).toMatchObject({ generation, throughSeq })
  const next = await run(handler, id, "/echo#graph")
  const collected = await events.completion(next.run_id)
  expect(collected[0]?.seq).toBeGreaterThan(throughSeq)
  const waiting = events.next()
  await handler.close()
  expect(await waiting).toBeNull()
})

it("conceals missing threads and permits a never-run Thread at H=0", async () => {
  const handler = await createHandler(await fixtureApp())
  const missing = await handler.fetch(attach(crypto.randomUUID()))
  expect(missing.status).toBe(404)
  expect(await missing.json()).toMatchObject({ code: "not_found" })
  const created = await handler.fetch(post("/threads", {}))
  const { thread_id } = JSON.parse(await created.text())
  const { snapshot } = await observe(handler, thread_id)
  expect(snapshot?.b4).toMatchObject({ throughSeq: 0 })
  expect((await thread(handler, thread_id)).run).toBeNull()
})

it("hydrates the committed messages at H mid-tool, then delivers the live result before settlement", async () => {
  const appRoot = await fixtureApp({
    "src/app/chat/index.ts": CHAT_ROUTE,
    "src/app/chat/tools/slowPing.ts": SLOW_PING_TOOL,
  })
  const startedFile = join(appRoot, "started")
  const releaseFile = join(appRoot, "release")
  await withAimock(
    script()
      .user("hi")
      .replies("hi there")
      .user("run it")
      .callsTool("slowPing", { startedFile, releaseFile })
      .replies("done")
      .build(),
  )
  const handler = await createHandler(appRoot)
  const id = crypto.randomUUID()
  expect((await run(handler, id, "/chat#agent", "hi")).status).toBe("success")
  const running = run(handler, id, "/chat#agent", "run it")
  try {
    await waitForFile(startedFile)
    const cut = await thread(handler, id)
    expect(cut.run?.phase).toBe("running")
    const events = await observe(handler, id)
    expect(events.snapshot?.b4).toMatchObject({
      throughSeq: cut.throughSeq,
      generation: cut.generation,
    })
    expect(events.snapshot?.params.data).toMatchObject({
      messages: expect.arrayContaining([
        expect.objectContaining({ role: "user", content: "hi" }),
        expect.objectContaining({ role: "assistant", content: "hi there" }),
        expect.objectContaining({ role: "user", content: "run it" }),
      ]),
    })
    await writeFile(releaseFile, "release")
    const collected = await events.completion(String(cut.run?.runId))
    const finished = collected.find(
      (item) => item.method === "tools" && item.params.data.event === "tool-finished",
    )
    expect(finished?.params.data).toMatchObject({ toolName: "slowPing" })
    expect(JSON.stringify(finished?.params.data)).toContain("pong")
    expect(finished?.seq).toBeGreaterThan(cut.throughSeq)
    expect((await running).status).toBe("success")
  } finally {
    await writeFile(releaseFile, "release")
    await running
  }
}, 60000)

it("reattaches to the approved successor while the real tool is running", async () => {
  const appRoot = await fixtureApp({
    "src/app/park/index.ts": PARK_ROUTE,
    "src/app/park/tools/deployProd.ts": BLOCKING_DEPLOY_TOOL,
  })
  const startedFile = join(appRoot, "started")
  const releaseFile = join(appRoot, "release")
  await withAimock(
    script()
      .user("deploy to staging")
      .callsTool("deployProd", { env: "staging", startedFile, releaseFile })
      .replies("Deployed.")
      .build(),
  )
  const handler = await createHandler(appRoot)
  const id = crypto.randomUUID()
  const first = await run(handler, id, "/park#agent", "deploy to staging")
  expect(first.status).toBe("interrupted")
  const before = await thread(handler, id)
  expect(before.pending).toHaveLength(1)
  const responses = before.pending.map(({ namespace, data }) => ({
    namespace,
    interruptId: data.interruptId,
    response: { decision: "once", grant: data.b4.grant },
  }))
  const response = await handler.fetch(
    post(`/threads/${id}/commands`, { id: 1, method: "input.respond", params: { responses } }),
  )
  expect(response.status).toBe(200)
  const accepted = JSON.parse(await response.text())
  expect(accepted).toMatchObject({ type: "success", id: 1 })
  try {
    await waitForFile(startedFile)
    const current = await thread(handler, id)
    expect(current.run).toMatchObject({
      runId: accepted.result.runId,
      previousRunId: first.run_id,
      phase: "running",
    })
    expect(current.pending).toEqual([])
    const events = await observe(handler, id)
    expect(events.snapshot?.b4).toMatchObject({
      throughSeq: current.throughSeq,
      generation: before.generation,
    })
    await writeFile(releaseFile, "release")
    const tail = await events.completion(accepted.result.runId)
    expect(JSON.stringify(tail)).toContain("deployed to staging")
  } finally {
    await writeFile(releaseFile, "release")
  }
}, 60000)

it("allows only the native producer’s owner to observe its UUID and detach without cancellation", async () => {
  const appRoot = await fixtureApp({
    "src/app/chat/index.ts": CHAT_ROUTE,
    "src/app/chat/tools/slowPing.ts": SLOW_PING_TOOL,
  })
  const startedFile = join(appRoot, "started")
  const releaseFile = join(appRoot, "release")
  await withAimock(
    script()
      .user("run it")
      .callsTool("slowPing", { startedFile, releaseFile })
      .replies("done")
      .build(),
  )
  const handler = await createHandler(appRoot, { threadAccess: ownedThreads() })
  const id = crypto.randomUUID()
  const asOwner = (request: Request) => {
    request.headers.set("x-pause", "owner")
    return handler.fetch(request)
  }
  const running = asOwner(chatAguiRequest(id, "run it")).then((r) => r.text())
  try {
    await waitForFile(startedFile)
    const unauthorized = attach(id)
    unauthorized.headers.set("x-pause", "viewer")
    const response = await handler.fetch(unauthorized)
    expect(response.status).toBe(404)
    expect(await response.text()).not.toContain("run it")
    const stream = await asOwner(attach(id))
    expect(stream.status).toBe(200)
    const reader = stream.body?.getReader()
    if (!reader) throw new Error("Expected owner stream")
    try {
      const [frame] = createSseFrameParser().push(
        new TextDecoder().decode((await reader.read()).value),
      )
      expect(frame?.data).toMatchObject({ method: "values", b4: { delivery: "snapshot" } })
      expect(JSON.stringify(frame?.data)).toContain("run it")
    } finally {
      await reader.cancel()
    }
    expect(
      await (await asOwner(new Request(`http://localhost/threads/${id}`))).json(),
    ).toMatchObject({ status: "busy", metadata: { b4: { run: { phase: "running" } } } })
  } finally {
    await writeFile(releaseFile, "release")
  }
  expect(await running).toContain("RUN_FINISHED")
  expect(await (await asOwner(new Request(`http://localhost/threads/${id}`))).json()).toMatchObject(
    { status: "idle", metadata: { b4: { run: { phase: "settled", status: "success" } } } },
  )
}, 60000)

it.each(["/public#agent", "/echo#graph"])(
  "rechecks admin checkpoint authority after a %s run and restart",
  async (route) => {
    const appRoot = await fixtureApp({
      "src/app/admin/index.ts": CHAT_ROUTE,
      "src/app/public/index.ts": CHAT_ROUTE,
    })
    await withAimock(
      script()
        .user("private question")
        .replies("private answer")
        .user("public question")
        .replies("public answer")
        .build(),
    )
    const options = {
      middleware: (r: import("@b4run/sdk").MiddlewareRequest) =>
        r.url.endsWith("/stream") && r.routeId === "/admin"
          ? { action: "reject" as const, status: 403, body: "denied" }
          : { action: "continue" as const },
    }
    const handler = await createHandler(appRoot, options)
    const id = crypto.randomUUID()
    expect((await run(handler, id, "/admin#agent", "private question")).status).toBe("success")
    expect(
      (await run(handler, id, route, route === "/public#agent" ? "public question" : undefined))
        .status,
    ).toBe("success")
    expect((await thread(handler, id)).run?.agentId).toBe(route)
    expect((await handler.fetch(attach(id))).status).toBe(404)
    await handler.close()
    const restarted = await createHandler(appRoot, options)
    expect((await thread(restarted, id)).run?.agentId).toBe(route)
    const response = await restarted.fetch(attach(id))
    expect(response.status).toBe(404)
    expect(await response.text()).not.toContain("private answer")
  },
  60000,
)

it("checks the actual producer if a private route commits while stream authorization waits", async () => {
  const appRoot = await fixtureApp({ "src/app/admin/index.ts": CHAT_ROUTE })
  await withAimock(script().user("private question").replies("private answer").build())
  let entered!: () => void
  const gateEntered = new Promise<void>((resolve) => {
    entered = resolve
  })
  let release!: () => void
  const gateReleased = new Promise<void>((resolve) => {
    release = resolve
  })
  const handler = await createHandler(appRoot, {
    threadAccess: {
      fallback: () => ({ decision: "allow" }),
      read: async (r) => {
        if (r.principal?.id === "viewer") {
          entered()
          await gateReleased
        }
        return { decision: "allow" }
      },
    },
    middleware: (r) =>
      r.routeId === "/admin" && r.principal?.id === "viewer"
        ? { action: "reject", status: 403, body: "denied" }
        : { action: "continue" },
  })
  const id = crypto.randomUUID()
  expect((await run(handler, id, "/echo#graph")).status).toBe("success")
  const request = attach(id)
  request.headers.set("x-pause", "viewer")
  const attaching = handler.fetch(request)
  await gateEntered
  try {
    expect((await run(handler, id, "/admin#agent", "private question")).status).toBe("success")
  } finally {
    release()
  }
  const response = await attaching
  expect(response.status).toBe(404)
  expect(await response.text()).not.toContain("private answer")
}, 60000)

it.each(["standalone", "coordinated"] as const)(
  "%s precompiled native graph preserves saver ownership and protects prior route history",
  async (mode) => {
    const appRoot = await fixtureApp({
      "src/app/admin/index.ts": "export const agent=globalThis.__nativeReplayGraph",
      "src/app/foreign/index.ts": "export const agent=globalThis.__foreignReplayGraph",
    })
    const checkpointer = sqliteCheckpointer({ path: join(appRoot, "checkpoints.sqlite") })
    const state = Annotation.Root({
      messages: Annotation<BaseMessage[]>({
        reducer: (current, update) => [...current, ...update],
        default: () => [],
      }),
      visits: Annotation<number>({
        reducer: (current, update) => current + update,
        default: () => 0,
      }),
    })
    const builder = new StateGraph(state)
      .addNode("record", ({ visits }) => ({
        visits: 1,
        messages: [new AIMessage({ id: crypto.randomUUID(), content: "private " + (visits + 1) })],
      }))
      .addEdge(START, "record")
      .addEdge("record", END)
    const foreign = builder.compile({ checkpointer })
    const graph = mode === "standalone" ? foreign : builder.compile()
    const originalSaver = graph.checkpointer
    const globals = globalThis as { __nativeReplayGraph?: unknown; __foreignReplayGraph?: unknown }
    globals.__nativeReplayGraph = graph
    globals.__foreignReplayGraph = foreign
    cleanup.push(() => {
      delete globals.__nativeReplayGraph
      delete globals.__foreignReplayGraph
    })
    const create = mode === "standalone" ? createStandaloneNativeHandler : createRuntimeFetchHandler
    const handler = await create({
      appRoot,
      auth: headerAuth("x-pause"),
      checkpointer,
      middleware: (req) =>
        req.routeId === "/admin" && req.principal?.id === "viewer"
          ? { action: "reject", status: 403, body: "denied" }
          : { action: "continue" },
    })
    cleanup.push(() => handler.close())
    // Arbitrary names are Agent-scoped on the coordinated host. A UUID lets
    // both agents address the same authorized history.
    const original = mode === "standalone" ? "flight/🧭" : crypto.randomUUID()
    if (mode === "coordinated") {
      const refused = await handler.fetch(chatAguiRequest(original, "hello", "/foreign#agent"))
      expect(refused.status).toBe(422)
      expect(await refused.json()).toMatchObject({ code: "not_supported" })
      expect(foreign.checkpointer).toBe(checkpointer)
      expect(
        await (await handler.fetch(post("/runs/search", { thread_id: original }))).json(),
      ).toEqual([])
    }
    const read = async (id: string, viewer = false) => {
      const uuid = await nativeThreadUUID(id)
      return handler.fetch(
        new Request(`http://localhost/threads/${uuid}`, {
          headers: {
            "B4-Native-Thread-Id": encodeURIComponent(id),
            ...(viewer ? { "x-pause": "viewer" } : {}),
          },
        }),
      )
    }
    const turn = async (id: string, agent: string) => {
      const result = await handler.fetch(chatAguiRequest(id, "hello", agent))
      expect(result.status).toBe(200)
      expect(await result.text()).toContain("RUN_FINISHED")
    }
    await turn(original, "/admin#agent")
    await turn(original, "/admin#agent")
    expect(graph.checkpointer).toBe(originalSaver)
    const replay = await read(original)
    expect(replay.status).toBe(200)
    const result = JSON.parse(await replay.text())
    if (mode === "coordinated") {
      expect(result.values.visits).toBe(2)
      expect(JSON.stringify(result.messages)).toContain("private 2")
    } else
      expect(result.values.agui.events).toContainEqual(
        expect.objectContaining({ type: "TEXT_MESSAGE_CONTENT", delta: "private 2" }),
      )
    await turn(original, "/echo#graph")
    const denied = await read(original, true)
    expect(denied.status).toBe(404)
    expect(await denied.text()).not.toContain("private")
    const blank = crypto.randomUUID()
    await turn(blank, "/echo#graph")
    const empty = await (await read(blank)).json()
    expect(empty).toMatchObject({
      thread_id: blank,
      values: {
        agui: {
          events:
            mode === "standalone"
              ? []
              : expect.arrayContaining([
                  expect.objectContaining({ type: "RUN_STARTED" }),
                  expect.objectContaining({ type: "RUN_FINISHED" }),
                ]),
        },
      },
    })
    expect(JSON.stringify(empty)).not.toContain("private")
  },
  60000,
)
