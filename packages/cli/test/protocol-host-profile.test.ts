import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { sqliteRuntimeStorage } from "@b4run/sqlite-storage"
import { MemorySaver } from "@langchain/langgraph"
import { expect, it, vi } from "vitest"
import { createRuntimeFetchHandler } from "../src/lib/dev/runtime-fetch-core.ts"
import { createRuntimeFetchHandler as createNodeHandler } from "../src/lib/dev/runtime-fetch-handler.ts"
import { fakePermissionsStore, memoryThreadsStore } from "./helpers/fetch-entry-fixture.ts"

it("reports coordinator failures without leaking failures or touching stores for liveness", async () => {
  const appRoot = await mkdtemp(join(tmpdir(), "b4-ready-"))
  const logged = vi.spyOn(console, "error").mockImplementation(() => {})
  const runtimeStorage = vi.fn(async (): Promise<never> => {
    throw new Error("private factory failure")
  })
  const handler = await createNodeHandler({
    appRoot,
    modules: { routes: [] },
    config: {},
    runtimeStorage,
    deferEmptyProtocolStorage: true,
  })
  try {
    expect((await handler.fetch(new Request("http://local/healthz"))).status).toBe(200)
    expect(runtimeStorage).not.toHaveBeenCalled()
    const readiness = await handler.fetch(new Request("http://local/readyz"))
    expect(readiness.status).toBe(503)
    const body = await readiness.json()
    expect(body).toMatchObject({
      status: "not_ready",
      checks: { coordinator: { status: "not_ready" } },
    })
    expect(JSON.stringify(body)).not.toContain("private")
    expect(runtimeStorage).toHaveBeenCalledOnce()
    expect(logged.mock.calls.flat().join(" ")).not.toContain("private")
  } finally {
    logged.mockRestore()
    await handler.close()
    await rm(appRoot, { force: true, recursive: true })
  }
})

it("rejects unsupported work before admission on a reduced Fetch host", async () => {
  const appRoot = await mkdtemp(join(tmpdir(), "b4-reduced-"))
  const handler = await createRuntimeFetchHandler({
    appRoot,
    modules: { routes: [] },
    config: {},
    threadsStore: memoryThreadsStore().store,
    checkpointer: new MemorySaver(),
    permissionsStore: fakePermissionsStore(),
    protocolProfile: "host-reduced",
    runtimeStorage: sqliteRuntimeStorage(appRoot),
  })
  try {
    const thread_id = crypto.randomUUID()
    const post = (path: string, body: unknown) =>
      handler.fetch(
        new Request(`http://local${path}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
      )
    for (const [path, extra] of [
      ["/runs", {}],
      ["/runs/wait", { on_disconnect: "continue" }],
      ["/runs/stream", { webhook: "https://example.com/hook" }],
    ] as const) {
      const response = await post(path, {
        agent_id: "/test#workflow",
        thread_id,
        if_not_exists: "create",
        input: {},
        ...extra,
      })
      expect(response.status).toBe(422)
      expect(await response.json()).toMatchObject({ code: "not_supported" })
    }
    expect(await (await post("/runs/search", {})).json()).toEqual([])
    expect(await (await post("/threads/search", {})).json()).toEqual([])
  } finally {
    await handler.close()
    await rm(appRoot, { force: true, recursive: true })
  }
})

it("does not treat a request-local database driver as a durable executor", async () => {
  const dispose = vi.fn(async () => {})
  const handler = await createRuntimeFetchHandler({
    appRoot: "/worker",
    modules: { routes: [] },
    config: {},
    protocolProfile: "host-reduced",
    requestStores: () => ({
      threadsStore: memoryThreadsStore().store,
      checkpointer: new MemorySaver(),
      permissionsStore: fakePermissionsStore(),
      dispose,
    }),
  })
  try {
    for (const [path, options] of [
      ["/runs", {}],
      ["/runs/wait", { on_disconnect: "continue" }],
      ["/runs/stream", { webhook: "https://example.com/hook" }],
    ] as const) {
      const response = await handler.fetch(
        new Request(`http://local${path}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ agent_id: "/test#workflow", input: {}, ...options }),
        }),
      )
      expect(response.status).toBe(422)
      expect(await response.json()).toMatchObject({ code: "not_supported" })
    }
  } finally {
    await handler.close()
  }
  expect(dispose).toHaveBeenCalledTimes(3)
})
