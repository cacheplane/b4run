import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { ThreadsStore } from "@b4run/sqlite-storage"
import { MemorySaver } from "@langchain/langgraph"
import { afterEach, describe, expect, it, vi } from "vitest"
import { createRuntimeFetchHandler } from "../src/lib/dev/runtime-fetch-core.js"
import { createRuntimeFetchHandler as createNodeRuntimeFetchHandler } from "../src/lib/dev/runtime-fetch-handler.js"
import type { RequestStores } from "../src/lib/dev/runtime-server.js"
import {
  fakeMemoryStore,
  fakePermissionsStore,
  memoryThreadsStore,
} from "./helpers/fetch-entry-fixture.js"
import { cleanup } from "./helpers/static-modules-fixture.js"

afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn()
  vi.restoreAllMocks()
})

interface ReadinessBody {
  readonly status: "ready" | "not_ready"
  readonly checks: Record<
    string,
    { readonly status: "ready" } | { readonly status: "not_ready"; readonly code?: string }
  >
}

function healthyStores(): RequestStores {
  return {
    checkpointer: new MemorySaver(),

    permissionsStore: fakePermissionsStore(),
    threadsStore: memoryThreadsStore().store,
  }
}

/** The edge shape: no filesystem fallback, so the factory is the only source of stores. */
async function edgeHandler(
  requestStores: (request: Request) => RequestStores | Promise<RequestStores>,
) {
  const handler = await createRuntimeFetchHandler({
    appRoot: "/ns",
    modules: { routes: [] },
    requestStores,
  })
  cleanup.push(() => handler.close())
  return handler
}

/**
 * `/healthz` is process liveness and `/readyz` is dependency readiness (#688).
 * On the vercel target the per-request store factory used to run for EVERY
 * request, health checks included, so a deployment with `DATABASE_URL` unset
 * looked completely down instead of "up, not ready".
 */
describe("liveness: GET /healthz", () => {
  it("answers 200 without ever calling the per-request store factory", async () => {
    const factory = vi.fn(() => {
      throw new Error("vercel target: DATABASE_URL is not set in the Vercel runtime environment")
    })
    const handler = await edgeHandler(factory)

    const response = await handler.fetch(new Request("http://x/healthz"))

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ status: "ready" })
    expect(factory).not.toHaveBeenCalled()
  })
})

describe("readiness: GET /readyz", () => {
  it("answers 200 when every store answers, and disposes them afterwards", async () => {
    const disposed: number[] = []
    const ready = vi.fn(async () => {})
    const handler = await edgeHandler(async () => {
      const stores = healthyStores()
      // A store that can migrate (the Postgres trio) exposes `ready()`; the
      // probe must exercise it so a fresh database reports ready only once its
      // schema is in place.
      Object.assign(stores.threadsStore as ThreadsStore, { ready })
      return { ...stores, dispose: async () => void disposed.push(1) }
    })

    const response = await handler.fetch(new Request("http://x/readyz"))

    expect(response.status).toBe(200)
    expect(response.headers.get("cache-control")).toBe("no-store")
    const body = (await response.json()) as ReadinessBody
    expect(body).toEqual({
      checks: {
        checkpointer: { status: "ready" },
        permissionsStore: { status: "ready" },
        threadsStore: { status: "ready" },
      },
      status: "ready",
    })
    expect(ready).toHaveBeenCalledTimes(1)
    expect(disposed).toEqual([1])
  })

  it("reports a throwing store factory by name, with connection credentials redacted", async () => {
    const errors: string[] = []
    vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
      errors.push(args.map(String).join(" "))
    })
    const handler = await edgeHandler(() => {
      throw new Error("connect to postgres://app:s3cret@db.internal:5432/b4 failed: ECONNREFUSED")
    })

    const response = await handler.fetch(new Request("http://x/readyz"))

    expect(response.status).toBe(503)
    const body = (await response.json()) as ReadinessBody
    expect(body.status).toBe("not_ready")
    const check = body.checks.requestStores
    expect(check).toEqual({ status: "not_ready" })
    expect(JSON.stringify(body)).not.toContain("s3cret")
    // The operator still gets the known connection diagnostic on stderr,
    // once per distinct failure — a probe fires every few seconds.
    await handler.fetch(new Request("http://x/readyz"))
    const logged = errors.filter((line) => line.includes("ECONNREFUSED"))
    expect(logged).toHaveLength(1)
    expect(logged[0]).not.toContain("s3cret")
  })

  it("logs the cause code of a driver ErrorEvent without printing its message", async () => {
    // `@neondatabase/serverless` rejects a failed WebSocket connect with the
    // socket's ErrorEvent — not an Error, with the real cause on `.error` and
    // `String(event)` equal to "[object ErrorEvent]" (#689). That is the single
    // most likely thing `/readyz` has to report, so it must not be the one
    // failure the probe cannot name.
    class ErrorEvent {
      readonly type = "error"
      constructor(
        readonly message: string,
        readonly error: unknown,
      ) {}
    }
    const errors = vi.spyOn(console, "error").mockImplementation(() => {})
    const socketError = Object.assign(
      new Error("connect ECONNREFUSED postgres://app:s3cret@10.0.0.7:5432/b4"),
      { code: "ECONNREFUSED" },
    )
    const handler = await edgeHandler(() => {
      throw new ErrorEvent("WebSocket connection failed", socketError)
    })

    const response = await handler.fetch(new Request("http://x/readyz"))

    expect(response.status).toBe(503)
    const body = (await response.json()) as ReadinessBody
    const check = body.checks.requestStores
    expect(check).toEqual({ status: "not_ready" })
    const log = errors.mock.calls.flat().join(" ")
    expect(log).not.toContain("[object")
    expect(log).toContain("(ECONNREFUSED)")
    expect(log).not.toContain("WebSocket connection failed")
    expect(log).not.toContain("postgres://")
    expect(log).not.toContain("s3cret")
    expect(JSON.stringify(body)).not.toContain("s3cret")
  })

  it("names the one store that fails and still reports the others", async () => {
    const handler = await edgeHandler(() => {
      const stores = healthyStores()
      const threadsStore: ThreadsStore = {
        ...(stores.threadsStore as ThreadsStore),
        getThread: async () => {
          throw new Error('relation "b4_threads" does not exist')
        },
      }
      return { ...stores, threadsStore }
    })

    const response = await handler.fetch(new Request("http://x/readyz"))

    expect(response.status).toBe(503)
    const body = (await response.json()) as ReadinessBody
    expect(body.status).toBe("not_ready")
    expect(body.checks.checkpointer).toEqual({ status: "ready" })
    expect(body.checks.permissionsStore).toEqual({ status: "ready" })
    expect(body.checks.threadsStore).toEqual({
      status: "not_ready",
    })
  })

  it("names a store the factory omitted, with its registry code", async () => {
    const handler = await edgeHandler(() => ({ checkpointer: new MemorySaver() }))

    const response = await handler.fetch(new Request("http://x/readyz"))

    expect(response.status).toBe(503)
    const body = (await response.json()) as ReadinessBody
    expect(body.checks.checkpointer).toEqual({ status: "ready" })
    expect(body.checks.threadsStore).toMatchObject({ code: "B4_E5301", status: "not_ready" })
    expect(body.checks.permissionsStore).toMatchObject({ code: "B4_E5301", status: "not_ready" })
  })

  it("answers 200 on the node runtime, against its boot-resolved stores", async () => {
    const appRoot = await mkdtemp(join(tmpdir(), "b4-health-probes-"))
    cleanup.push(() => rm(appRoot, { force: true, recursive: true }))
    const files: Record<string, string> = {
      "b4.config.ts": "export default {}\n",
      "package.json": '{ "name": "health-probes-fixture", "type": "module" }\n',
      "src/app/noop/index.ts": "export const graph = async () => ({ ok: true })\n",
    }
    for (const [rel, body] of Object.entries(files)) {
      const filePath = join(appRoot, rel)
      await mkdir(join(filePath, ".."), { recursive: true })
      await writeFile(filePath, body, "utf8")
    }
    const handler = await createNodeRuntimeFetchHandler({ appRoot })
    cleanup.push(() => handler.close())

    expect((await handler.fetch(new Request("http://x/healthz"))).status).toBe(200)
    const response = await handler.fetch(new Request("http://x/readyz"))
    expect(response.status).toBe(200)
    expect((await response.json()) as ReadinessBody).toEqual({
      checks: {
        coordinator: { status: "ready" },
        memoryStore: { status: "ready" },
        store: { status: "ready" },
        checkpointer: { status: "ready" },
        permissionsStore: { status: "ready" },
        threadsStore: { status: "ready" },
      },
      status: "ready",
    })
  }, 60_000)
})

it("bounds the whole readiness response but disposes a late pool only after it settles", async () => {
  let resolveStores!: (value: RequestStores) => void
  const stores = new Promise<RequestStores>((resolve) => {
    resolveStores = resolve
  })
  const dispose = vi.fn(async () => {})
  const handler = await edgeHandler(() => stores)
  vi.useFakeTimers()
  try {
    const response = handler.fetch(new Request("http://x/readyz"))
    await vi.advanceTimersByTimeAsync(4_000)
    const timedOut = await response
    expect(timedOut.status).toBe(503)
    expect(await timedOut.json()).toEqual({
      status: "not_ready",
      checks: { runtime: { status: "not_ready", code: "timeout" } },
    })
    expect(dispose).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
    resolveStores({ ...healthyStores(), dispose })
  }
  await handler.close()
  expect(dispose).toHaveBeenCalledOnce()
})

it("keeps a timed-out request store alive while its point lookup unwinds", async () => {
  let finish!: () => void
  const query = new Promise<void>((resolve) => {
    finish = resolve
  })
  const dispose = vi.fn(async () => {})
  const getThread = vi.fn(async () => {
    await query
    return undefined
  })
  const handler = await edgeHandler(() => ({
    ...healthyStores(),
    threadsStore: { ...memoryThreadsStore().store, getThread },
    dispose,
  }))
  vi.useFakeTimers()
  try {
    const response = handler.fetch(new Request("http://x/readyz"))
    await vi.advanceTimersByTimeAsync(4_000)
    expect((await response).status).toBe(503)
    expect(getThread).toHaveBeenCalledOnce()
    expect(dispose).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
    finish()
  }
  await handler.close()
  expect(dispose).toHaveBeenCalledOnce()
})

it.each(["boot", "request"])(
  "uses the %s memory store's point lookup without triggering search",
  async (source) => {
    const memory = fakeMemoryStore()
    const get = vi.spyOn(memory, "get").mockRejectedValue(new Error("private connection string"))
    const search = vi.spyOn(memory, "search")
    const handler =
      source === "request"
        ? await edgeHandler(() => ({ ...healthyStores(), memoryStore: memory }))
        : await createRuntimeFetchHandler({
            appRoot: "/ns",
            modules: { routes: [] },
            checkpointer: new MemorySaver(),
            threadsStore: memoryThreadsStore().store,
            permissionsStore: fakePermissionsStore(),
            memoryStore: async () => memory,
          })
    if (source === "boot") cleanup.push(() => handler.close())
    expect((await handler.fetch(new Request("http://x/healthz"))).status).toBe(200)
    expect(get).not.toHaveBeenCalled()
    const response = await handler.fetch(new Request("http://x/readyz"))
    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({
      checks: { memoryStore: { status: "not_ready" } },
    })
    expect(get).toHaveBeenCalledOnce()
    expect(search).not.toHaveBeenCalled()
  },
)
