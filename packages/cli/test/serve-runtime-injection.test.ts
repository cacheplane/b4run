import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { sqliteRuntimeStorage, type Thread, type ThreadsStore } from "@b4run/sqlite-storage"
import { afterEach, describe, expect, it, vi } from "vitest"

import { serveRuntime } from "../src/lib/dev/serve-runtime.js"

const cleanup: Array<() => Promise<void> | void> = []

afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn()
})

async function fixtureApp(): Promise<string> {
  const appRoot = await mkdtemp(join(tmpdir(), "b4-serve-injection-"))
  cleanup.push(() => rm(appRoot, { force: true, maxRetries: 5, recursive: true, retryDelay: 100 }))
  const files: Record<string, string> = {
    "b4.config.ts": "export default {}\n",
    "package.json": '{ "name": "serve-injection-fixture", "type": "module" }\n',
    "src/app/probe/index.ts": "export const workflow = async (_input: unknown) => ({ ok: true })\n",
  }
  for (const [rel, body] of Object.entries(files)) {
    const filePath = join(appRoot, rel)
    await mkdir(join(filePath, ".."), { recursive: true })
    await writeFile(filePath, body, "utf8")
  }
  return appRoot
}

function memoryThreadsStore(): {
  readonly store: ThreadsStore
  readonly threads: Map<string, Thread>
} {
  const threads = new Map<string, Thread>()
  let seq = 0
  const store: ThreadsStore = {
    createThread: async (input) => {
      const now = new Date().toISOString()
      const thread: Thread = {
        created_at: now,
        metadata: input.metadata ?? {},
        status: "idle",
        thread_id: input.thread_id ?? `mem-${++seq}`,
        updated_at: now,
      }
      threads.set(thread.thread_id, thread)
      return thread
    },
    deleteThread: async (threadId) => {
      threads.delete(threadId)
    },
    getThread: async (threadId) => threads.get(threadId),
    listThreads: async () => [...threads.values()],
    updateMetadata: async (threadId, patch) => {
      const thread = threads.get(threadId)
      if (thread) {
        threads.set(threadId, { ...thread, metadata: { ...thread.metadata, ...patch } })
      }
    },
    updateStatus: async (threadId, status) => {
      const thread = threads.get(threadId)
      if (thread) threads.set(threadId, { ...thread, status })
    },
  }
  return { store, threads }
}

// ---------------------------------------------------------------------------
// ServeRuntimeOptions pass-through: the injection options survive the
// serveRuntime → startRuntimeServer hop and reach the live HTTP server.
// ---------------------------------------------------------------------------

describe("serveRuntime — injected-store pass-through", () => {
  it("a real HTTP turn uses injected dependencies and one coordinated Thread", async () => {
    const appRoot = await fixtureApp()
    const { store: threadsStore, threads } = memoryThreadsStore()
    const getThread = vi.spyOn(threadsStore, "getThread")
    const threadId = crypto.randomUUID()
    const middleware = vi.fn(() => ({ action: "continue" as const }))

    const server = await serveRuntime({
      appRoot,
      host: "127.0.0.1",
      middleware,
      port: 0,
      threadsStore,
    })
    cleanup.push(() => server.close())

    const response = await fetch(`${server.url}/agui/${encodeURIComponent("/probe#workflow")}`, {
      body: JSON.stringify({
        context: [],
        forwardedProps: {},
        messages: [],
        state: {},
        tools: [],
        runId: "first",
        threadId,
      }),
      headers: { "content-type": "application/json", accept: "text/event-stream" },
      method: "POST",
    })
    expect(response.status).toBe(200)
    expect(await response.text()).toContain("RUN_FINISHED")

    // The injected store is consulted for existing native identities. The
    // coordinated backend owns the one new Thread, visible over standard HTTP.
    expect(getThread).toHaveBeenCalledWith(threadId)
    expect(threads.has(threadId)).toBe(false)
    const resource = await fetch(`${server.url}/threads/${threadId}`)
    expect(resource.status).toBe(200)
    expect(await resource.json()).toMatchObject({ thread_id: threadId, status: "idle" })
    expect(middleware).toHaveBeenCalled()
  }, 30_000)
})

it("reopens an explicit SQLite installation through config at another app root", async () => {
  const backend = await fixtureApp()
  const runtimeStorage = vi.fn(sqliteRuntimeStorage(backend))
  const first = await serveRuntime({
    appRoot: await fixtureApp(),
    host: "127.0.0.1",
    port: 0,
    runtimeStorage,
    config: {
      runtimeStorage: () => {
        throw new Error("explicit option must win")
      },
    },
  })
  cleanup.push(() => first.close())
  const created = await fetch(`${first.url}/threads`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  })
  expect(created.status).toBe(200)
  const { thread_id } = (await created.json()) as { thread_id: string }
  await first.close()
  const second = await serveRuntime({
    appRoot: await fixtureApp(),
    host: "127.0.0.1",
    port: 0,
    config: { runtimeStorage },
  })
  cleanup.push(() => second.close())
  expect(runtimeStorage).toHaveBeenCalledTimes(2)
  expect(await (await fetch(`${second.url}/threads/${thread_id}`)).json()).toMatchObject({
    thread_id,
    status: "idle",
  })
}, 20000)

it("rejects an invalid configured runtimeStorage instead of defaulting to SQLite", async () => {
  const appRoot = await fixtureApp()
  await writeFile(join(appRoot, "b4.config.ts"), "export default { runtimeStorage: null }")
  await expect(
    serveRuntime({ appRoot, host: "127.0.0.1", port: 0 }).then((server) => {
      cleanup.push(() => server.close())
    }),
  ).rejects.toThrow(/runtimeStorage/)
})
