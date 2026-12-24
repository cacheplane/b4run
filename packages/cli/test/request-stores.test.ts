import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { agUiContentType } from "@b4run/ag-ui/sse"
import { sqliteMemoryStore } from "@b4run/memory"
import { sqliteRuntimeStorage, type ThreadsStore } from "@b4run/sqlite-storage"
import { MemorySaver } from "@langchain/langgraph"
import { afterEach, describe, expect, it, vi } from "vitest"
import { createRuntimeFetchHandler, isStreamingBody } from "../src/lib/dev/runtime-fetch-core.js"
import { createRuntimeFetchHandler as createNodeRuntimeFetchHandler } from "../src/lib/dev/runtime-fetch-handler.js"
import type { RequestStores } from "../src/lib/dev/runtime-server.js"
import {
  chatFixtureApp,
  fakeMemoryStore,
  fakePermissionsStore,
  inMemoryFilesystem,
  memoryThreadsStore,
  simpleScript,
} from "./helpers/fetch-entry-fixture.js"
import { atomicWriteLines, waitForFile } from "./helpers/probe-file.js"
import {
  buildStaticModulesForFixture,
  cleanup,
  withAimock,
} from "./helpers/static-modules-fixture.js"

afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn()
})

/**
 * The per-request store seam exists for edge runtimes whose connections are
 * bound to a single request's I/O context. On workerd a module-scope Postgres
 * pool hands request N+1 an idle WebSocket belonging to request N's dead
 * context, which hangs for ~30s until the runtime cancels — alternating, so
 * half of all requests fail (spike, 2026-08-07). Hence: build per request,
 * dispose after the response settles.
 */
describe("per-request stores", () => {
  it("serializes native and standard creation of the same UUID against the request store", async () => {
    const appRoot = await chatFixtureApp()
    const { store } = memoryThreadsStore()
    const handler = await createNodeRuntimeFetchHandler({
      appRoot,
      runtimeStorage: sqliteRuntimeStorage(appRoot),
      requestStores: () => ({ threadsStore: store }),
    })
    cleanup.push(() => handler.close())
    const id = crypto.randomUUID()
    const native = () => store.createThread({ thread_id: id })
    const standard = () =>
      handler.fetch(
        new Request("http://x/threads", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ thread_id: id }),
        }),
      )
    const read = store.getThread.bind(store)
    const check = vi.spyOn(store, "getThread").mockImplementationOnce(async (key) => {
      const previous = await read(key)
      await native()
      return previous
    })
    expect((await standard()).status).toBe(404)
    expect(check).toHaveBeenCalledWith(id)
    expect((await standard()).status).toBe(404)
    expect(await read(id)).toBeDefined()
    expect((await handler.fetch(new Request(`http://x/threads/${id}`))).status).toBe(404)
  })
  it.each(["both", "threads", "permissions"])(
    "keeps discovery but rejects durable execution when %s stores are only request-scoped",
    async (missing) => {
      const appRoot = await chatFixtureApp()
      const modules = await buildStaticModulesForFixture(appRoot)
      const threadsStore = memoryThreadsStore().store
      const handler = await createRuntimeFetchHandler({
        appRoot,
        modules,
        config: {},
        runtimeStorage: sqliteRuntimeStorage(appRoot),
        ...(missing === "permissions" ? { threadsStore } : {}),
        ...(missing === "threads" ? { permissionsStore: fakePermissionsStore() } : {}),
        requestStores: () => ({
          threadsStore,
          permissionsStore: fakePermissionsStore(),
          checkpointer: new MemorySaver(),
        }),
      })
      cleanup.push(handler.close)
      const post = (path: string, body: unknown) =>
        handler.fetch(
          new Request(`http://localhost${path}`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          }),
        )
      const agents = await post("/agents/search", {})
      expect(agents.status).toBe(200)
      const [agent] = (await agents.json()) as Array<{
        capabilities: Record<string, unknown>
      }>
      expect(agent?.capabilities).toHaveProperty(["run.b4.agui"])
      expect(agent?.capabilities).not.toHaveProperty(["run.b4.protocol"])
      const thread_id = crypto.randomUUID()
      for (const path of ["/runs", "/runs/wait", "/runs/stream"]) {
        const result = await post(path, {
          thread_id,
          agent_id: "/chat#agent",
          if_not_exists: "create",
          input: {},
        })
        expect(result.status).toBe(422)
        expect(await result.json()).toMatchObject({ code: "not_supported" })
      }
      const command = await post(`/threads/${thread_id}/commands`, {
        type: "command",
        id: 1,
        method: "run.start",
        params: { assistantId: "/chat#agent", input: {} },
      })
      expect(await command.json()).toMatchObject({
        type: "error",
        id: 1,
        error: "not_supported",
      })
      expect(await (await post("/runs/search", {})).json()).toEqual([])
      expect(await (await post("/threads/search", {})).json()).toEqual([])
    },
  )
  it("executes with boot-owned lazy providers while request stores are supplied", async () => {
    const appRoot = await chatFixtureApp()
    const route = join(appRoot, "src/app/test")
    await mkdir(route, { recursive: true })
    await writeFile(join(route, "index.ts"), "export const workflow = async () => ({ok:true})")
    const modules = await buildStaticModulesForFixture(appRoot)
    const permissionsStore = vi.fn(async () => fakePermissionsStore())
    const memoryStore = vi.fn(async () => fakeMemoryStore())
    const threadsStore = memoryThreadsStore().store
    const handler = await createRuntimeFetchHandler({
      appRoot,
      modules,
      config: { backends: { filesystem: inMemoryFilesystem() } },
      runtimeStorage: sqliteRuntimeStorage(appRoot),
      threadsStore,
      permissionsStore,
      memoryStore,
      requestStores: () => ({
        threadsStore,
        permissionsStore: fakePermissionsStore(),
        memoryStore: fakeMemoryStore(),
        checkpointer: new MemorySaver(),
      }),
    })
    cleanup.push(handler.close)
    expect(permissionsStore).not.toHaveBeenCalled()
    expect(memoryStore).not.toHaveBeenCalled()
    const result = await handler.fetch(
      new Request("http://localhost/runs/wait", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          agent_id: "/test#workflow",
          thread_id: crypto.randomUUID(),
          if_not_exists: "create",
          input: {},
        }),
      }),
    )
    expect(await result.json()).toMatchObject({
      run: { status: "success" },
      values: { ok: true },
    })
    expect(permissionsStore).toHaveBeenCalled()
    expect(memoryStore).not.toHaveBeenCalled()
  }, 30000)
  it("builds and disposes stores once per request, never reusing them", async () => {
    const appRoot = await chatFixtureApp()
    const modules = await buildStaticModulesForFixture(appRoot)
    const built: number[] = []
    const disposed: number[] = []
    let seq = 0

    const handler = await createRuntimeFetchHandler({
      appRoot,
      config: {},
      modules,
      requestStores: async () => {
        const id = ++seq
        built.push(id)
        return {
          checkpointer: new MemorySaver(),
          dispose: async () => {
            disposed.push(id)
          },
          memoryStore: sqliteMemoryStore({ path: ":memory:" }),
          permissionsStore: fakePermissionsStore(),
          threadsStore: memoryThreadsStore().store,
        }
      },
      // No `bootFallbacks` and no boot-resolved stores: the edge shape, where
      // the factory below is the ONLY source of stores.
    })
    cleanup.push(() => handler.close())

    // `/readyz`, not `/healthz`: liveness deliberately never builds stores
    // (#688), so the cheapest route that does is the readiness probe.
    expect((await handler.fetch(new Request("http://x/readyz"))).status).toBe(200)
    expect((await handler.fetch(new Request("http://x/readyz"))).status).toBe(200)

    expect(built).toEqual([1, 2])
    expect(disposed).toEqual([1, 2])
  }, 120_000)

  it("disposes only AFTER an SSE body finishes, not when fetch resolves", async () => {
    const appRoot = await chatFixtureApp()
    const modules = await buildStaticModulesForFixture(appRoot)
    await withAimock(simpleScript())

    // A counter, not a flag: a flag would still pass if the stream path
    // disposed twice, which is exactly what a second settle hook would do.
    const disposed: number[] = []
    let seq = 0
    const { store: threadsStore, threads } = memoryThreadsStore()

    const handler = await createRuntimeFetchHandler({
      appRoot,
      config: { backends: { filesystem: inMemoryFilesystem() } },
      modules,
      requestStores: async () => {
        const id = ++seq
        return {
          checkpointer: new MemorySaver(),
          dispose: async () => {
            disposed.push(id)
          },
          memoryStore: fakeMemoryStore(),
          permissionsStore: fakePermissionsStore(),
          threadsStore,
        }
      },
    })
    cleanup.push(() => handler.close())

    const routeKey = encodeURIComponent("/chat#agent")
    const response = await handler.fetch(
      new Request(`http://localhost/agui/${routeKey}`, {
        body: JSON.stringify({
          context: [],
          forwardedProps: {},
          messages: [{ id: "1", role: "user", content: "hello from the bundle" }],
          runId: "rn-per-request",
          state: {},
          threadId: "th-per-request",
          tools: [],
        }),
        headers: {
          accept: "text/event-stream",
          "content-type": "application/json",
        },
        method: "POST",
      }),
    )
    expect(response.status).toBe(200)

    // `fetch()` has resolved, but the SSE body has not been read at all. A
    // naive `finally { dispose() }` disposes here — and a pool ended at this
    // point breaks the tail of every streaming turn.
    expect(disposed).toEqual([])

    const reader = response.body?.getReader()
    if (!reader) throw new Error("expected a streaming response body")
    const decoder = new TextDecoder()
    const chunks: string[] = []

    const first = await reader.read()
    expect(first.done).toBe(false)
    // Mid-stream: still not disposed.
    expect(disposed).toEqual([])
    if (first.value) chunks.push(decoder.decode(first.value))

    for (;;) {
      const next = await reader.read()
      if (next.done) break
      chunks.push(decoder.decode(next.value))
    }

    const body = chunks.join("")
    expect(body).toContain("RUN_STARTED")
    expect(body).toContain("bundled reply")
    expect(body).toContain("RUN_FINISHED")
    // The body has fully settled, and the turn's run slot frees a beat later
    // (the route's own cleanup unwinds behind the last byte) — only then may
    // the stores be torn down, and exactly once. The extra tick would catch a
    // second settle hook disposing again.
    await waitUntil(() => disposed.length > 0, "the finished turn's stores to dispose")
    await tick()
    expect(disposed).toEqual([1])
    // …and the turn genuinely ran against the PER-REQUEST threads store, not a
    // boot-resolved one (there is none here).
    expect(threads.has("th-per-request")).toBe(true)
  }, 120_000)

  it("holds the in-flight slot for a protobuf AG-UI body until it is read", async () => {
    const appRoot = await chatFixtureApp()
    const modules = await buildStaticModulesForFixture(appRoot)
    await withAimock(simpleScript())

    const disposed: number[] = []
    let seq = 0
    const { store: threadsStore } = memoryThreadsStore()

    const handler = await createRuntimeFetchHandler({
      appRoot,
      config: { backends: { filesystem: inMemoryFilesystem() } },
      modules,
      requestStores: async () => {
        const id = ++seq
        return {
          checkpointer: new MemorySaver(),
          dispose: async () => {
            disposed.push(id)
          },
          memoryStore: fakeMemoryStore(),
          permissionsStore: fakePermissionsStore(),
          threadsStore,
        }
      },
    })
    cleanup.push(() => handler.close())

    const response = await handler.fetch(
      new Request(`http://localhost/agui/${encodeURIComponent("/chat#agent")}`, {
        body: JSON.stringify({
          context: [],
          forwardedProps: {},
          messages: [{ id: "1", role: "user", content: "hello" }],
          runId: "rn-proto-slot",
          state: {},
          threadId: "th-proto-slot",
          tools: [],
        }),
        headers: {
          accept: "application/vnd.ag-ui.event+proto",
          "content-type": "application/json",
        },
        method: "POST",
      }),
    )
    expect(response.headers.get("content-type")).toBe("application/vnd.ag-ui.event+proto")
    // fetch() resolved, body unread: the slot must still be held, and nothing
    // disposed.
    expect(handler.state.activeRequests).toBe(1)
    expect(disposed).toEqual([])
    await response.arrayBuffer()
    await waitUntil(
      () => handler.state.activeRequests === 0,
      "the protobuf body to release its slot",
    )
    await waitUntil(() => disposed.length > 0, "the finished turn's stores to dispose")
    expect(disposed).toEqual([1])
  }, 120_000)

  it("fails loudly, naming the store, when the factory omits one", async () => {
    // Before this seam, the same misconfiguration rejected
    // createRuntimeFetchHandler at boot with the store's name in the rejection.
    // A generated `stores.mjs` that omits a store must still say WHICH one —
    // an opaque 500 on every request is not a diagnosis.
    const appRoot = await chatFixtureApp()
    const modules = await buildStaticModulesForFixture(appRoot)
    const errors: string[] = []
    const consoleError = vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
      errors.push(args.map(String).join(" "))
    })
    cleanup.push(() => consoleError.mockRestore())

    const handler = await createRuntimeFetchHandler({
      appRoot,
      config: {},
      modules,
      // Deliberately incomplete: a checkpointer but no threadsStore.
      requestStores: async () => ({
        checkpointer: new MemorySaver(),
        memoryStore: fakeMemoryStore(),
        permissionsStore: fakePermissionsStore(),
      }),
    })
    cleanup.push(() => handler.close())

    const response = await handler.fetch(
      new Request("http://localhost/agui/%2Fchat%23agent", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          context: [],
          forwardedProps: {},
          messages: [],
          state: {},
          tools: [],
          runId: "test",
          threadId: "test",
        }),
      }),
    )
    expect(response.status).toBe(500)
    const body = (await response.json()) as {
      error: {
        message: string
        code?: string
        details?: { store?: string }
        docsUrl?: string
      }
    }
    expect(body.error.message).toContain("threadsStore")
    expect(body.error.details?.store).toBe("threadsStore")
    expect(body.error.code).toBe("B4_E5301")
    expect(body.error.docsUrl).toContain("/docs/deployment")
    expect(errors.join("\n")).toContain("threadsStore")

    // Logged once per store, not once per request — a busy edge host must not
    // be flooded with the same line.
    const second = await handler.fetch(
      new Request("http://localhost/agui/%2Fchat%23agent", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          context: [],
          forwardedProps: {},
          messages: [],
          state: {},
          tools: [],
          runId: "test",
          threadId: "test",
        }),
      }),
    )
    expect(second.status).toBe(500)
    expect(errors.filter((line) => line.includes("threadsStore"))).toHaveLength(1)
  }, 120_000)

  it("close() does not return while a store disposal is still in flight", async () => {
    // Within the configured drain deadline, close waits for store disposal.
    const appRoot = await chatFixtureApp()
    const modules = await buildStaticModulesForFixture(appRoot)
    const gate = deferred()
    const events: string[] = []

    const handler = await createRuntimeFetchHandler({
      appRoot,
      config: {},
      drainDeadlineMs: 10_000,
      modules,
      requestStores: async () => ({
        checkpointer: new MemorySaver(),
        dispose: async () => {
          events.push("dispose:start")
          await gate.promise
          events.push("dispose:end")
        },
        memoryStore: sqliteMemoryStore({ path: ":memory:" }),
        permissionsStore: fakePermissionsStore(),
        threadsStore: memoryThreadsStore().store,
      }),
    })

    expect((await handler.fetch(new Request("http://x/readyz"))).status).toBe(200)
    expect(events).toEqual(["dispose:start"])

    let closed = false
    const closing = handler.close().then(() => {
      closed = true
      events.push("close:returned")
    })
    await tick()
    expect(closed).toBe(false)

    gate.resolve()
    await closing
    expect(events).toEqual(["dispose:start", "dispose:end", "close:returned"])
  }, 120_000)

  it("treats both AG-UI HTTP bindings, with or without parameters, as a stream", () => {
    // A future `; charset=utf-8` on any SSE producer would otherwise silently
    // downgrade a live stream to "settled when fetch() resolves" — disposing
    // the pool mid-stream, the exact bug this seam exists to prevent. The
    // protobuf binding is a live stream for the same reason.
    expect(isStreamingBody("text/event-stream")).toBe(true)
    expect(isStreamingBody("text/event-stream; charset=utf-8")).toBe(true)
    expect(isStreamingBody("Text/Event-Stream ;charset=utf-8")).toBe(true)
    expect(isStreamingBody("application/vnd.ag-ui.event+proto")).toBe(true)
    expect(isStreamingBody("Application/VND.AG-UI.Event+Proto; v=1")).toBe(true)
    expect(isStreamingBody("application/json")).toBe(false)
    expect(isStreamingBody("application/json; charset=utf-8", "no")).toBe(true)
    expect(isStreamingBody("application/octet-stream")).toBe(false)
    expect(isStreamingBody(null)).toBe(false)
    // The literal in the predicate must track what the producer emits.
    expect(isStreamingBody(agUiContentType("application/vnd.ag-ui.event+proto"))).toBe(true)
    expect(isStreamingBody(agUiContentType())).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// Run lifetime vs response lifetime
//
// A request's stores follow execution lifetime. An AG-UI viewer may disconnect
// before its route settles; a soft-stopped /runs/wait waits for its route's
// observation boundary. Both must keep stores live through final writes.
// `close()` already draws this distinction (it drains on the run registry as
// well as on activeRequests); disposal must draw it too.
//
// The fixture is a route that blocks on a probe file and deliberately ignores
// its ctx.signal, so "the response has settled but the run has not" is a state
// the test can hold open for as long as it needs.
// ---------------------------------------------------------------------------

/** Blocks until `releaseFile` exists; the paths arrive as route input. */
const BLOCKING_ROUTE = [
  'import { readFile, rename, writeFile } from "node:fs/promises"',
  "export const graph = async (",
  "  input: { startedFile?: string; releaseFile?: string } | undefined,",
  "  ctx: { signal: AbortSignal; stopSignal?: AbortSignal },",
  ") => {",
  "  if (input?.startedFile) {",
  ...atomicWriteLines("input.startedFile", "'started'", "    "),
  "  }",
  "  const deadline = Date.now() + 15000",
  "  while (Date.now() < deadline) {",
  "    if (!input?.releaseFile) break",
  "    try { await readFile(input.releaseFile, 'utf8'); break } catch {}",
  "    await new Promise((r) => setTimeout(r, 25))",
  "  }",
  "  ctx.stopSignal?.throwIfAborted()",
  "  return { ok: true }",
  "}",
  "",
].join("\n")

/**
 * The same route with the probe paths baked in as literals: AG-UI always
 * invokes a route with the message input, so there is nowhere to thread them
 * through the request body.
 */
function blockingRouteWithLiterals(startedFile: string, releaseFile: string): string {
  return [
    'import { readFile, rename, writeFile } from "node:fs/promises"',
    "export const graph = async () => {",
    ...atomicWriteLines(JSON.stringify(startedFile), "'started'"),
    "  const deadline = Date.now() + 15000",
    "  while (Date.now() < deadline) {",
    `    try { await readFile(${JSON.stringify(releaseFile)}, 'utf8'); break } catch {}`,
    "    await new Promise((r) => setTimeout(r, 25))",
    "  }",
    "  return { ok: true }",
    "}",
    "",
  ].join("\n")
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => undefined
  const promise = new Promise<void>((r) => {
    resolve = () => r()
  })
  return { promise, resolve }
}

/** One macrotask, so a promise chain that was already settled can run. */
function tick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 10))
}

async function waitUntil(predicate: () => boolean, what: string, timeoutMs = 15_000) {
  const startedAt = Date.now()
  while (Date.now() - startedAt < timeoutMs) {
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw new Error(`timed out waiting for: ${what}`)
}

/**
 * A per-request store bag that records when it was disposed — and whether
 * anything used it afterwards, which is the failure mode under test rather
 * than a proxy for it.
 */
function storeProbe() {
  const shared = memoryThreadsStore()
  const disposals: string[] = []
  const useAfterDispose: string[] = []

  const requestStores = (request: Request): RequestStores => {
    const label = new URL(request.url).pathname
    let disposed = false
    const threadsStore: ThreadsStore = {
      ...shared.store,
      updateStatus: async (threadId, status) => {
        if (disposed) useAfterDispose.push(`${label} updateStatus(${status})`)
        await shared.store.updateStatus(threadId, status)
      },
    }
    return {
      dispose: async () => {
        disposed = true
        disposals.push(label)
      },
      threadsStore,
    }
  }

  return { disposals, requestStores, useAfterDispose }
}

async function setupBlockingApp(coordinated = true) {
  const appRoot = await mkdtemp(join(tmpdir(), "b4-request-store-lifetime-"))
  cleanup.push(() => rm(appRoot, { force: true, recursive: true }))

  const startedFile = join(appRoot, "started.json")
  const releaseFile = join(appRoot, "release.json")
  const literalStartedFile = join(appRoot, "started-literal.json")

  const files: Record<string, string> = {
    "b4.config.ts": "export default {}\n",
    "package.json": '{ "name": "request-store-lifetime-fixture", "type": "module" }\n',
    "src/app/blocking/index.ts": BLOCKING_ROUTE,
    "src/app/literal/index.ts": blockingRouteWithLiterals(literalStartedFile, releaseFile),
  }
  for (const [rel, body] of Object.entries(files)) {
    const filePath = join(appRoot, rel)
    await mkdir(dirname(filePath), { recursive: true })
    await writeFile(filePath, body, "utf8")
  }

  const probe = storeProbe()
  // Node boot fallbacks stay in place (checkpointer, permissions, memory come
  // from disk exactly as always); only the threads store is per request, which
  // is enough to observe the disposal timing.
  const handler = await createNodeRuntimeFetchHandler({
    appRoot,
    drainDeadlineMs: 250,
    requestStores: probe.requestStores,
    ...(coordinated ? { runtimeStorage: sqliteRuntimeStorage(appRoot) } : {}),
  })
  cleanup.push(() => handler.close())

  return {
    ...probe,
    handler,
    literalStartedFile,
    releaseFile,
    releaseRoute: () => writeFile(releaseFile, "release"),
    startedFile,
  }
}

describe("per-request stores outlive the response when the run does", () => {
  it("holds a stopped /runs/wait's stores until its awaited work settles", async () => {
    // An opaque route observes Stop only after its awaited work finishes.
    // Its stores and run ownership must remain live through that boundary.
    const { disposals, handler, releaseFile, releaseRoute, startedFile, useAfterDispose } =
      await setupBlockingApp()
    const threadId = crypto.randomUUID()
    const waitPath = "/runs/wait"
    cleanup.push(releaseRoute)
    let responseSettled = false

    const waitPromise = handler.fetch(
      new Request(`http://localhost${waitPath}`, {
        body: JSON.stringify({
          input: { releaseFile, startedFile },
          agent_id: "/blocking#graph",
          thread_id: threadId,
          if_not_exists: "create",
        }),
        headers: { "content-type": "application/json" },
        method: "POST",
      }),
    )
    void waitPromise.then(() => {
      responseSettled = true
    })
    await waitForFile(startedFile, { what: "started probe" })

    const thread = await handler.fetch(new Request(`http://localhost/threads/${threadId}`))
    const {
      metadata: {
        b4: { run },
      },
    } = (await thread.json()) as {
      metadata: { b4: { run: { runId: string } } }
    }
    const cancelPath = `/runs/${run.runId}/cancel`
    const cancelResponse = await handler.fetch(
      new Request(`http://localhost${cancelPath}`, { method: "POST" }),
    )
    expect(cancelResponse.status).toBe(204)

    expect(responseSettled).toBe(false)
    expect(disposals).not.toContain(waitPath)
    // The cancel request, which started no run, disposed normally.
    expect(disposals).toContain(cancelPath)
    const conflict = await handler.fetch(
      new Request("http://localhost/runs/stream", {
        body: JSON.stringify({
          thread_id: threadId,
          agent_id: "/blocking#graph",
          input: {},
        }),
        headers: { "content-type": "application/json" },
        method: "POST",
      }),
    )
    expect(conflict.status).toBe(409)
    expect(disposals).not.toContain(waitPath)

    await releaseRoute()
    const waitResponse = await waitPromise
    expect(waitResponse.status).toBe(200)
    expect(await waitResponse.json()).toMatchObject({
      run: { run_id: run.runId, status: "interrupted" },
    })
    await waitUntil(() => disposals.includes(waitPath), "the stopped run's stores to dispose")

    expect(disposals.filter((path) => path === waitPath)).toEqual([waitPath])
    expect(useAfterDispose).toEqual([])
  }, 60_000)

  it.each([false, true])(
    "an aborted AG-UI turn keeps its execution stores live (coordinated=%s)",
    async (coordinated) => {
      // A viewer disconnect settles its body and requests cooperative Stop.
      // This opaque route may finish naturally after its held work, and final
      // runtime writes must still use live request stores.
      const { disposals, handler, literalStartedFile, releaseRoute, useAfterDispose } =
        await setupBlockingApp(coordinated)
      const threadId = "t-aborted-agui"
      cleanup.push(releaseRoute)
      const aguiPath = `/agui/${encodeURIComponent("/literal#graph")}`

      const response = await handler.fetch(
        new Request(`http://localhost${aguiPath}`, {
          body: JSON.stringify({
            context: [],
            forwardedProps: {},
            messages: [{ id: "1", role: "user", content: "hello" }],
            runId: `agui-${threadId}`,
            state: {},
            threadId,
            tools: [],
          }),
          headers: {
            accept: "text/event-stream",
            "content-type": "application/json",
          },
          method: "POST",
        }),
      )
      expect(response.status).toBe(200)
      await waitForFile(literalStartedFile)

      // The client disconnects mid-stream.
      await response.body?.cancel()
      await tick()

      // The body has settled and the run is unwinding — the route ignores its
      // signal, so it is still executing against these stores.
      // A coordinated executor uses only boot-owned stores. Standalone
      // execution still owns the request stores until the invocation unwinds.
      if (!coordinated) {
        expect(disposals).not.toContain(decodeURIComponent(aguiPath))
        expect(disposals).not.toContain(aguiPath)
      }

      await releaseRoute()
      await waitUntil(
        () => disposals.some((path) => path.startsWith("/agui/")),
        "the aborted turn's stores to dispose",
      )

      expect(disposals.filter((path) => path.startsWith("/agui/"))).toHaveLength(1)
      // The handler's cleanup wrote the thread back to "idle" while unwinding;
      // that write must have landed on a live store.
      expect(useAfterDispose).toEqual([])
    },
    60_000,
  )
})
