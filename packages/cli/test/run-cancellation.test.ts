import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import { createRuntimeFetchHandler } from "../src/lib/dev/runtime-fetch-handler.ts"
import { createStandaloneNativeHandler } from "./helpers/standalone-native.ts"

const cleanup: Array<() => Promise<void> | void> = []

afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn()
})

// ---------------------------------------------------------------------------
// Fixture: a route that blocks until released, so a run can be held in
// flight while a second request arrives to probe the concurrency gate. It
// uses a real native graph and a release barrier. Stop must finish the active
// node without aborting it; cleanup releases every barrier on a failed test.
// ---------------------------------------------------------------------------

function blockingGraphSource(startedFile?: string, releaseFile?: string): string {
  return `
import {readFile, writeFile} from "node:fs/promises"
import {Annotation, StateGraph, START, END} from ${JSON.stringify(
    createRequire(import.meta.url)
      .resolve("@langchain/langgraph")
      .replace(/\.cjs$/, ".js"),
  )}
const input = Annotation.Root({startedFile:Annotation(),releaseFile:Annotation()})
const output = Annotation.Root({ok:Annotation()})
const state = Annotation.Root({...input.spec,...output.spec})
export const graph = new StateGraph({stateSchema:state,input,output})
.addNode("active",async (value) => {
 const started = value.startedFile ?? ${JSON.stringify(startedFile) ?? "undefined"}
 const release = value.releaseFile ?? ${JSON.stringify(releaseFile) ?? "undefined"}
 if (started) await writeFile(started,"started")
 while (release) {
  try {await readFile(release,"utf8");break} catch {}
  await new Promise(resolve => setTimeout(resolve,10))
 }
 return {ok:true}
})
.addNode("next",() => ({ok:true}))
.addEdge(START,"active").addEdge("active","next").addEdge("next",END).compile()
`
}
const BLOCKING_ROUTE = blockingGraphSource()
// Keep an opaque hard-abort-ignoring call for the shutdown ownership test.
const OPAQUE_ROUTE = `
import {readFile,writeFile} from "node:fs/promises"
export const graph = async (input) => {
 await writeFile(input.startedFile,"started")
 for (;;) {try {await readFile(input.releaseFile,"utf8");break} catch {} await new Promise(resolve=>setTimeout(resolve,10))}
 return {ok:true}
}
`

// A trivial second route, used only to prove that a route recorded in thread
// metadata by a REJECTED request (one that lost the concurrency gate) is not
// the one actually running.
const OTHER_ROUTE = ["export const graph = async () => ({ ok: true })", ""].join("\n")

// A route that fails immediately, used to prove the run slot is released on
// the failure path too — not just on normal completion and cancellation.
const BOOM_ROUTE = [
  "export const graph = async () => {",
  "  throw new Error('boom')",
  "}",
  "",
].join("\n")

// A minimal in-memory ThreadsStore whose updateStatus() rejects when asked to
// mark a thread "busy" — used to simulate a setup failure (e.g. a locked or
// corrupted SQLite file) between claiming the run slot and starting the
// stream, to prove the slot is released even then. Plain JS (no imports from
// workspace packages): b4.config.ts is loaded from a scratch tmp directory
// with no node_modules, so it can only rely on what tsx can transpile inline.
const FAULTY_THREADS_STORE_CONFIG = [
  "const threads = new Map()",
  "function nowIso() { return new Date().toISOString() }",
  "const store = {",
  "  async createThread(input) {",
  "    const threadId = input.thread_id ?? ('t-' + Math.random().toString(36).slice(2))",
  "    const thread = {",
  "      thread_id: threadId,",
  "      created_at: nowIso(),",
  "      updated_at: nowIso(),",
  "      metadata: input.metadata ?? {},",
  "      status: 'idle',",
  "    }",
  "    threads.set(threadId, thread)",
  "    return thread",
  "  },",
  "  async getThread(threadId) { return threads.get(threadId) },",
  "  async deleteThread(threadId) { threads.delete(threadId) },",
  "  async listThreads() { return [...threads.values()] },",
  "  async updateStatus(threadId, status) {",
  "    if (status === 'busy') throw new Error('simulated updateStatus failure')",
  "    const thread = threads.get(threadId)",
  "    if (thread) { thread.status = status; thread.updated_at = nowIso() }",
  "  },",
  "  async updateMetadata(threadId, patch) {",
  "    const thread = threads.get(threadId)",
  "    if (thread) { thread.metadata = { ...thread.metadata, ...patch }; thread.updated_at = nowIso() }",
  "  },",
  "}",
  "export default { threadsStore: store }",
  "",
].join("\n")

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

async function setupBlockingRoute(options: { readonly apSseHeartbeatIntervalMs?: number } = {}) {
  const appRoot = await mkdtemp(join(tmpdir(), "b4-run-cancellation-"))
  cleanup.push(() => rm(appRoot, { force: true, recursive: true }))

  const files: Record<string, string> = {
    "b4.config.ts": "export default {}\n",
    "package.json": '{ "name": "run-cancellation-fixture", "type": "module" }\n',
    "src/app/blocking/index.ts": BLOCKING_ROUTE,
    "src/app/boom/index.ts": BOOM_ROUTE,
    "src/app/other/index.ts": OTHER_ROUTE,
    "src/app/opaque/index.ts": OPAQUE_ROUTE,
    "src/app/outcome/index.ts": OPAQUE_ROUTE.replace(
      "graph = async (input)",
      "workflow = async (input,ctx)",
    ).replace(
      "return {ok:true}",
      `
      if(ctx.signal.aborted) throw new Error("unexpected hard abort")
      if(input.mode==="observe")ctx.stopSignal?.throwIfAborted()
      if(input.mode==="failure")throw new Error("independent failure")
      return {cancelled:true}
    `,
    ),
    "src/app/sleepy/index.ts": blockingGraphSource(
      join(appRoot, "started.json"),
      join(appRoot, "release.json"),
    ),
  }
  for (const [rel, body] of Object.entries(files)) {
    const filePath = join(appRoot, rel)
    await mkdir(dirname(filePath), { recursive: true })
    await writeFile(filePath, body, "utf8")
  }

  // Short drain deadline: these fixtures deliberately leave a route running
  // after cancellation (that is the property under test), and close() now waits
  // for in-flight runs. Without a bound, afterEach cleanup would block for the
  // full 30s default on every cancellation test.
  const handler = await createRuntimeFetchHandler({
    appRoot,
    drainDeadlineMs: 250,
    ...(options.apSseHeartbeatIntervalMs !== undefined
      ? { apSseHeartbeatIntervalMs: options.apSseHeartbeatIntervalMs }
      : {}),
  })
  cleanup.push(() => handler.close())

  // Unique per setup() call (appRoot itself is unique per mkdtemp), so
  // multiple tests never cross-talk through a shared file.
  const startedFile = join(appRoot, "started.json")
  const releaseFile = join(appRoot, "release.json")

  cleanup.push(() => writeFile(releaseFile, "release"))

  return {
    appRoot,
    handler,
    releaseFile,
    releaseRoute: () => writeFile(releaseFile, "release"),
    startedFile,
  }
}

/**
 * A handler whose ThreadsStore rejects every "busy" status write — simulates
 * a setup failure (locked/corrupted DB, disk error) between claiming the run
 * slot and starting the stream. No blocking/started/release files: the run
 * never gets far enough to need them.
 */
async function setupFaultyThreadsStore() {
  const appRoot = await mkdtemp(join(tmpdir(), "b4-run-cancellation-faulty-"))
  cleanup.push(() => rm(appRoot, { force: true, recursive: true }))

  const files: Record<string, string> = {
    "b4.config.ts": FAULTY_THREADS_STORE_CONFIG,
    "package.json": '{ "name": "run-cancellation-faulty-fixture", "type": "module" }\n',
    "src/app/other/index.ts": OTHER_ROUTE,
    "src/app/opaque/index.ts": OPAQUE_ROUTE,
  }
  for (const [rel, body] of Object.entries(files)) {
    const filePath = join(appRoot, rel)
    await mkdir(dirname(filePath), { recursive: true })
    await writeFile(filePath, body, "utf8")
  }

  // Short drain deadline: these fixtures deliberately leave a route running
  // after cancellation (that is the property under test), and close() now waits
  // for in-flight runs. Without a bound, afterEach cleanup would block for the
  // full 30s default on every cancellation test.
  const handler = await createStandaloneNativeHandler({
    appRoot,
    drainDeadlineMs: 250,
  })
  cleanup.push(() => handler.close())

  return { appRoot, handler }
}

function agUiRunRequest(threadId: string, route = "/other#graph"): Request {
  return new Request(`http://localhost/agui/${encodeURIComponent(route)}`, {
    body: JSON.stringify({
      context: [],
      forwardedProps: {},
      messages: [{ id: "1", role: "user", content: "hello" }],
      runId: crypto.randomUUID(),
      state: {},
      threadId,
      tools: [],
    }),
    headers: { "content-type": "application/json" },
    method: "POST",
  })
}

type Fixture = Awaited<ReturnType<typeof setupBlockingRoute>>
function send(
  f: Fixture,
  path: string,
  body?: unknown,
  method = body === undefined ? "GET" : "POST",
  signal?: AbortSignal,
) {
  return f.handler.fetch(
    new Request("http://localhost" + path, {
      method,
      ...(signal ? { signal } : {}),
      ...(body === undefined
        ? {}
        : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    }),
  )
}
function run(
  f: Fixture,
  thread_id: string,
  agent_id = "/other#graph",
  input: unknown = {},
  binding = "wait",
  signal?: AbortSignal,
) {
  return send(
    f,
    "/runs/" + binding,
    { thread_id, agent_id, if_not_exists: "create", input },
    "POST",
    signal,
  )
}
async function start(f: Fixture, binding = "wait", agent = "/blocking#graph", mode?: string) {
  const threadId = crypto.randomUUID()
  const response = run(
    f,
    threadId,
    agent,
    { startedFile: f.startedFile, releaseFile: f.releaseFile, mode },
    binding,
  )
  await waitForFile(f.startedFile)
  const rows = (await (await send(f, "/runs/search", { thread_id: threadId })).json()) as {
    run_id: string
  }[]
  expect(rows).toHaveLength(1)
  const path = "/runs/" + rows[0]?.run_id
  const cancel = () => send(f, path + "/cancel", undefined, "POST")
  return { path, response, threadId, cancel }
}
async function assertBusy(f: Fixture, threadId: string) {
  const response = await run(f, threadId)
  expect(response.status).toBe(409)
  expect(await response.json()).toMatchObject({ code: "thread_busy" })
}
const text = new TextDecoder()
async function frames(reader: ReadableStreamDefaultReader<Uint8Array>) {
  let output = ""
  for (;;) {
    const { value, done } = await reader.read()
    if (done) return output
    output += text.decode(value)
  }
}
function terminal(events: string) {
  expect(events.match(/^event: end$/gm)).toHaveLength(1)
  return JSON.parse(events.split("event: end\ndata: ")[1] ?? "")
}
describe("Run stream heartbeat", () => {
  it("sends fresh bytes until execution settles and no heartbeats after end", async () => {
    const f = await setupBlockingRoute({ apSseHeartbeatIntervalMs: 10 })
    const { response } = await start(f, "stream")
    const stream = await response
    expect(stream.headers.get("cache-control")).toBe("no-cache, no-transform")
    expect(stream.headers.get("content-type")).toContain("text/event-stream")
    const reader = stream.body?.getReader()
    if (!reader) throw new Error("Expected Run stream")
    expect(text.decode((await reader.read()).value)).toContain("event: metadata")
    const first = await reader.read()
    expect(text.decode(first.value)).toBe(": ping\n\n")
    first.value?.fill(0)
    expect(text.decode((await reader.read()).value)).toBe(": ping\n\n")
    await f.releaseRoute()
    const events = await frames(reader)
    expect(terminal(events)).toMatchObject({ run: { status: "success" }, values: { ok: true } })
    expect(events.split("event: end")[1]).not.toContain(": ping")
  }, 30_000)
  it("ends a failed Run once and permits a subsequent execution", async () => {
    const f = await setupBlockingRoute({ apSseHeartbeatIntervalMs: 10 })
    const thread = crypto.randomUUID()
    const failure = await run(f, thread, "/boom#graph", {}, "stream")
    const events = await failure.text()
    expect(terminal(events)).toMatchObject({ run: { status: "error" } })
    expect(events.split("event: end")[1]).not.toContain(": ping")
    expect(await (await run(f, thread)).json()).toMatchObject({ run: { status: "success" } })
  }, 30_000)
  it("disconnect ends the viewer and holds the claim until cooperative unwind", async () => {
    const f = await setupBlockingRoute({ apSseHeartbeatIntervalMs: 10 })
    const { response, threadId, path } = await start(f, "stream")
    const reader = (await response).body?.getReader()
    if (!reader) throw new Error("Expected Run stream")
    await reader.read()
    await reader.cancel()
    expect(await reader.read()).toEqual({ done: true, value: undefined })
    await assertBusy(f, threadId)
    await f.releaseRoute()
    expect(await (await send(f, path + "/wait")).json()).toMatchObject({
      run: { status: "interrupted", metadata: { b4: { reason: "client_disconnect" } } },
    })
  }, 30_000)
})

describe("Exact Run cancellation", () => {
  it.each(["wait", "stream"])(
    "retains the %s claim, original agent and native work until unwind",
    async (binding) => {
      const f = await setupBlockingRoute({ apSseHeartbeatIntervalMs: 10 })
      const { response, path, threadId, cancel } = await start(f, binding)
      await assertBusy(f, threadId)
      expect(await (await send(f, path)).json()).toMatchObject({
        agent_id: "/blocking#graph",
        status: "pending",
        metadata: { b4: { phase: "running" } },
      })
      expect(await (await run(f, crypto.randomUUID())).json()).toMatchObject({
        run: { status: "success" },
      })
      let settled = false
      const completion = response
        .then(async (r) => (binding === "wait" ? r.json() : terminal(await r.text())))
        .finally(() => {
          settled = true
        })
      expect((await cancel()).status).toBe(204)
      await assertBusy(f, threadId)
      expect(await (await send(f, "/threads/" + threadId)).json()).toMatchObject({ status: "busy" })
      expect(settled).toBe(false)
      await f.releaseRoute()
      expect(await completion).toMatchObject({
        run: { status: "interrupted", metadata: { b4: { reason: "user_stop" } } },
      })
      expect(await (await send(f, "/threads/" + threadId)).json()).toMatchObject({ status: "idle" })
      expect((await cancel()).status).toBe(204)
      expect(await (await run(f, threadId)).json()).toMatchObject({ run: { status: "success" } })
    },
    30_000,
  )
  it("rejects unknown Runs and retired Thread control without touching live work", async () => {
    const f = await setupBlockingRoute()
    const { response, threadId } = await start(f)
    for (const path of ["/runs/" + crypto.randomUUID(), "/threads/" + threadId])
      expect((await send(f, path + "/cancel", undefined, "POST")).status).toBe(404)
    await f.releaseRoute()
    expect(await (await response).json()).toMatchObject({ run: { status: "success" } })
    expect(await (await run(f, threadId)).json()).toMatchObject({ run: { status: "success" } })
  }, 30_000)
  it("does not dispatch or reserve a Run when the submission was already abandoned", async () => {
    const f = await setupBlockingRoute()
    const controller = new AbortController()
    controller.abort()
    const thread_id = crypto.randomUUID()
    expect((await run(f, thread_id, "/other#graph", {}, "wait", controller.signal)).ok).toBe(false)
    expect(await (await send(f, "/runs/search", { thread_id })).json()).toEqual([])
  }, 30_000)
  it.each([
    ["success", "success"],
    ["failure", "error"],
    ["observe", "interrupted"],
  ])(
    "preserves an opaque %s outcome independently of the requested stop",
    async (mode, status) => {
      const f = await setupBlockingRoute()
      const { response, threadId, cancel } = await start(f, "wait", "/outcome#workflow", mode)
      expect((await cancel()).status).toBe(204)
      await assertBusy(f, threadId)
      await f.releaseRoute()
      const end = await (await response).json()
      expect(end).toMatchObject({ run: { status } })
      if (mode === "success") expect(end).toMatchObject({ values: { cancelled: true } })
    },
    30_000,
  )
  it("close releases the wait, then stops waiting for hard-abort-ignoring work", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {})
    cleanup.push(() => errors.mockRestore())
    // `setupBlockingRoute` releases the route in cleanup, never before.
    const f = await setupBlockingRoute()
    const { response } = await start(f, "wait", "/opaque#graph")
    const closing = f.handler.close()
    expect((await response).status).toBe(503)
    await closing
    expect(errors.mock.calls.flat()).toEqual([
      expect.stringMatching(
        /^B4\.run route did not stop within the shutdown limit .* route=\/opaque#graph$/,
      ),
    ])
  }, 30_000)
})
describe("Native AG-UI", () => {
  it("holds a native claim until a disconnected execution unwinds", async () => {
    const f = await setupBlockingRoute()
    const thread = crypto.randomUUID(),
      controller = new AbortController()
    const response = await f.handler.fetch(
      new Request(agUiRunRequest(thread, "/sleepy#graph"), { signal: controller.signal }),
    )
    const events = response.text()
    await waitForFile(f.startedFile)
    const rows = (await (await send(f, "/runs/search", { thread_id: thread })).json()) as {
      run_id: string
    }[]
    expect(rows).toHaveLength(1)
    const path = `/runs/${rows[0]?.run_id}`
    controller.abort()
    const conflict = await f.handler.fetch(agUiRunRequest(thread))
    expect(conflict.status).toBe(409)
    expect(await conflict.json()).toMatchObject({ code: "thread_busy" })
    expect(await (await send(f, path)).json()).toMatchObject({
      agent_id: "/sleepy#graph",
      status: "pending",
    })
    await f.releaseRoute()
    const output = await events
    // Once the native response disconnects, recovery reads the settled Run.
    expect(output).toContain("RUN_STARTED")
    expect(output).not.toContain("RUN_ERROR")
    expect(await (await send(f, `${path}/wait`)).json()).toMatchObject({
      run: { status: "interrupted", metadata: { b4: { reason: "client_disconnect" } } },
    })
    expect(await (await send(f, `/threads/${thread}`)).json()).toMatchObject({ status: "idle" })
    expect(await (await f.handler.fetch(agUiRunRequest(thread))).text()).toContain("RUN_FINISHED")
  }, 30_000)
  it("releases the native slot when the initial busy write throws", async () => {
    const { handler } = await setupFaultyThreadsStore()
    const threadId = "t-setup-throws"
    for (let attempt = 0; attempt < 2; attempt++) {
      const failed = await handler.fetch(agUiRunRequest(threadId))
      expect(failed.status).toBe(500)
      expect(await failed.text()).not.toContain("run_in_flight")
    }
  }, 30_000)
})
