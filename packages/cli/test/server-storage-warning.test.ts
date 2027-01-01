import { existsSync } from "node:fs"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createThreadsStore, sqliteRuntimeStorage } from "@b4run/sqlite-storage"
import { MemorySaver } from "@langchain/langgraph-checkpoint"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { run } from "../src/index.js"
import { createRuntimeFetchHandler } from "../src/lib/dev/runtime-fetch-handler.js"
import { serveRuntime } from "../src/lib/dev/serve-runtime.js"

// `b4.config.ts` reads its stores from here, so the config really is loaded
// from disk while the test keeps hold of the objects.
const shared = globalThis as { __b4StorageConfig?: Record<string, unknown> }
const cleanup: Array<() => Promise<void> | void> = []
let log: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  log = vi.spyOn(console, "log").mockImplementation(() => undefined)
})

afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn()
  delete shared.__b4StorageConfig
  log.mockRestore()
})

async function fixtureApp(config: Record<string, unknown> = {}): Promise<string> {
  const appRoot = await mkdtemp(join(tmpdir(), "b4-storage-warning-"))
  cleanup.push(() => rm(appRoot, { force: true, maxRetries: 5, recursive: true, retryDelay: 100 }))
  shared.__b4StorageConfig = config
  const files: Record<string, string> = {
    "b4.config.ts": "export default (globalThis as any).__b4StorageConfig\n",
    "package.json": '{ "name": "storage-warning-fixture", "type": "module" }\n',
    "src/app/probe/index.ts": "export const workflow = async (_input: unknown) => ({ ok: true })\n",
  }
  for (const [rel, body] of Object.entries(files)) {
    const filePath = join(appRoot, rel)
    await mkdir(join(filePath, ".."), { recursive: true })
    await writeFile(filePath, body, "utf8")
  }
  return appRoot
}

const localDatabase = (appRoot: string) =>
  join(appRoot, ".b4", "agent-protocol", "v1", "runtime.sqlite")

function storageWarnings(): string[] {
  return log.mock.calls
    .map((call: unknown[]) => String(call[0]))
    .filter((line: string) => line.includes("`runtimeStorage` is not"))
}

async function start(options: Omit<Parameters<typeof serveRuntime>[0], "host" | "port">) {
  const server = await serveRuntime({ ...options, host: "127.0.0.1", port: 0 })
  cleanup.push(() => server.close())
  return server
}

async function createThread(url: string): Promise<string> {
  const response = await fetch(`${url}/threads`, {
    body: "{}",
    headers: { "content-type": "application/json" },
    method: "POST",
  })
  expect(response.status).toBe(200)
  return ((await response.json()) as { thread_id: string }).thread_id
}

describe("server boot", () => {
  it("warns once, and the named file is where the thread really goes", async () => {
    const threadsStore = createThreadsStore({ path: ":memory:" })
    const appRoot = await fixtureApp({ checkpointer: new MemorySaver(), threadsStore })
    const server = await start({ appRoot })

    const warnings = storageWarnings()
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain("`checkpointer` and `threadsStore` are set")
    expect(warnings[0]).toContain(localDatabase(appRoot))
    expect(warnings[0]).toContain("https://b4.run/docs/configuration#runtimestorage")

    const threadId = await createThread(server.url)
    expect(existsSync(localDatabase(appRoot))).toBe(true)
    expect(await threadsStore.getThread(threadId)).toBeUndefined()
  }, 30_000)

  it("names only the setting that is configured", async () => {
    await start({ appRoot: await fixtureApp({ checkpointer: new MemorySaver() }) })
    expect(storageWarnings()[0]).toContain("`checkpointer` is set")
    expect(storageWarnings()[0]).not.toContain("threadsStore")
  }, 30_000)

  it("warns for stores passed by a custom entry point", async () => {
    await start({
      appRoot: await fixtureApp(),
      threadsStore: createThreadsStore({ path: ":memory:" }),
    })
    expect(storageWarnings()[0]).toContain("`threadsStore` is set")
  }, 30_000)

  it("stays quiet with default stores", async () => {
    await start({ appRoot: await fixtureApp() })
    expect(storageWarnings()).toEqual([])
  }, 30_000)

  it("stays quiet when request-scoped stores hold the threads", async () => {
    const threadsStore = createThreadsStore({ path: ":memory:" })
    const handler = await createRuntimeFetchHandler({
      appRoot: await fixtureApp({ threadsStore }),
      requestStores: () => ({ threadsStore }),
    })
    cleanup.push(() => handler.close())
    expect(storageWarnings()).toEqual([])
  }, 30_000)

  it("uses runtimeStorage set only in b4.config.ts, and stays quiet", async () => {
    const backend = await fixtureApp()
    const runtimeStorage = sqliteRuntimeStorage(backend)
    const appRoot = await fixtureApp({
      runtimeStorage,
      threadsStore: createThreadsStore({ path: ":memory:" }),
    })
    const server = await start({ appRoot })
    const threadId = await createThread(server.url)

    expect(storageWarnings()).toEqual([])
    expect(existsSync(localDatabase(appRoot))).toBe(false)
    expect(existsSync(localDatabase(backend))).toBe(true)
    await server.close()

    // A second instance with its own disk finds the thread in the same backend.
    const second = await start({ appRoot: await fixtureApp({ runtimeStorage }) })
    // Read the body: an unread one keeps the socket open and stalls close().
    const found = await fetch(`${second.url}/threads/${threadId}`)
    expect(await found.json()).toMatchObject({ thread_id: threadId })
  }, 30_000)
})

it("keeps a deliberate local setup quiet with an explicit sqliteRuntimeStorage(appRoot)", async () => {
  const threadsStore = createThreadsStore({ path: ":memory:" })
  const appRoot = await fixtureApp({ threadsStore })
  const before = await start({ appRoot })
  // The default database opens on first use.
  expect(existsSync(localDatabase(appRoot))).toBe(false)
  const threadId = await createThread(before.url)
  await before.close()
  log.mockClear()

  const config = { runtimeStorage: sqliteRuntimeStorage(appRoot), threadsStore }
  const after = await start({ appRoot, config })
  expect(storageWarnings()).toEqual([])
  const found = await fetch(`${after.url}/threads/${threadId}`)
  expect(await found.json()).toMatchObject({ thread_id: threadId })

  // Set explicitly, it opens at boot.
  const fresh = await fixtureApp()
  await start({ appRoot: fresh, config: { runtimeStorage: sqliteRuntimeStorage(fresh) } })
  expect(existsSync(localDatabase(fresh))).toBe(true)
}, 30_000)

describe("commands", () => {
  async function invoke(argv: readonly string[], stdin = "") {
    let output = ""
    const write = (message: string) => {
      output += message
    }
    const exitCode = await run([...argv], {
      stderr: write,
      stdin: async () => stdin,
      stdout: write,
    })
    return { exitCode, output }
  }

  it("b4 check reports it and still passes", async () => {
    const appRoot = await fixtureApp({ checkpointer: new MemorySaver() })
    const { exitCode, output } = await invoke(["check", "--cwd", appRoot])
    expect(exitCode).toBe(0)
    expect(output).toContain("`checkpointer` is set, but `runtimeStorage` is not.")
    expect(output).toContain(localDatabase(appRoot))
  }, 30_000)

  it("b4 check stays quiet when runtimeStorage is set", async () => {
    const runtimeStorage = sqliteRuntimeStorage(await fixtureApp())
    const appRoot = await fixtureApp({ checkpointer: new MemorySaver(), runtimeStorage })
    const { exitCode, output } = await invoke(["check", "--cwd", appRoot])
    expect(exitCode).toBe(0)
    expect(output).not.toContain("`runtimeStorage` is not")
  }, 30_000)

  it("in-process b4 run does not warn", async () => {
    const appRoot = await fixtureApp({ checkpointer: new MemorySaver() })
    const { exitCode, output } = await invoke(["run", "/probe", "--cwd", appRoot], "{}")
    expect(exitCode).toBe(0)
    expect(output).not.toContain("runtimeStorage")
    expect(storageWarnings()).toEqual([])
    expect(existsSync(localDatabase(appRoot))).toBe(false)
  }, 30_000)
})
