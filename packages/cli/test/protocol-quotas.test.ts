import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { afterEach, expect, it } from "vitest"
import { ProtocolError } from "../src/lib/dev/protocol/errors.ts"
import { subscriptionResponse } from "../src/lib/dev/protocol/sse.ts"
import { createRuntimeFetchHandler } from "../src/lib/dev/runtime-fetch-handler.ts"
import { createExecutionHost } from "../src/lib/runtime/executor.ts"
import { parkPermissions } from "../src/lib/runtime/permissions.ts"
import { resolveProtocolLimits } from "../src/lib/runtime/protocol-limits.ts"
import { body, fixture, threadId, token } from "./fixtures/protocol-admission.ts"

const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close()
})

async function boot(limits: object) {
  const appRoot = await mkdtemp(join(import.meta.dirname, "../.protocol-quotas-"))
  cleanup.push(() => rm(appRoot, { recursive: true, force: true, maxRetries: 5 }))
  const dir = join(appRoot, "src/app/chat")
  await mkdir(dir, { recursive: true })
  await writeFile(join(appRoot, "package.json"), '{"type":"module"}')
  await writeFile(join(appRoot, "b4.config.ts"), "export default {}")
  await writeFile(
    join(dir, "index.ts"),
    'import { agent } from "@b4run/sdk"; export default agent({ model: "gpt-5-mini", systemPrompt: "Hello" })',
  )
  const runtime = await createRuntimeFetchHandler({
    appRoot,
    config: { server: { agentProtocol: { limits } } },
  })
  cleanup.push(() => runtime.close())
  return (path: string, body?: string) =>
    runtime.fetch(
      new Request(
        "http://local" + path,
        body === undefined
          ? {}
          : {
              method: "POST",
              body,
              headers: { "content-type": "application/json" },
            },
      ),
    )
}

it("advertises immutable boot limits and counts the raw UTF-8 request before accepting work", async () => {
  const limits = {
    requestBytes: 100,
    pendingPrompts: 3,
    inbox: { entries: 1 },
    viewer: { events: 2 },
    eventBytes: 3000,
    snapshotBytes: 4000,
  }
  const send = await boot(limits)
  limits.requestBytes = 200
  limits.inbox.entries = 4
  const agent = await (await send("/agents/%2Fchat%23agent")).json()
  expect(agent).toMatchObject({
    metadata: {
      b4: {
        limits: {
          requestBytes: 100,
          pendingPrompts: 3,
          inbox: { entries: 1, bytes: 1048576, textBytes: 65536 },
          viewer: { events: 2, bytes: 4194304 },
          eventBytes: 3000,
          snapshotBytes: 4000,
        },
      },
    },
  })
  const id = crypto.randomUUID()
  const exact = JSON.stringify({ thread_id: id, metadata: { name: "é" } }).padEnd(99)
  expect(Buffer.byteLength(exact)).toBe(100)
  for (const path of [
    "/threads",
    "/runs",
    "/runs/wait",
    "/runs/stream",
    "/threads/" + id + "/commands",
  ]) {
    const response = await send(path, exact + " ")
    expect(response.status).toBe(413)
    expect(await response.json()).toMatchObject({ code: "body_too_large" })
  }
  expect((await send("/threads/" + id)).status).toBe(404)
  expect((await send("/threads", exact)).status).toBe(200)
})

it.each([
  { pendingPrompts: -1 },
  { inbox: { bytes: 0 } },
  { viewer: { events: 1.5 } },
  { requestBytes: null },
])("rejects malformed quotas at boot %j", async (limits) => {
  await expect(boot(limits)).rejects.toThrow(/server.agentProtocol.limits/)
})

it("rejects an oversized recovery snapshot before committing a Thread", async () => {
  const send = await boot({ snapshotBytes: 1400 })
  const id = crypto.randomUUID()
  const response = await send(
    "/threads",
    JSON.stringify({ thread_id: id, metadata: { note: "é".repeat(800) } }),
  )
  expect(response.status).toBe(429)
  expect(response.headers.get("Retry-After")).toBe("1")
  expect((await send("/threads/" + id)).status).toBe(404)
  expect((await send("/threads", JSON.stringify({ thread_id: id }))).status).toBe(200)
})

it("bounds the ASP baseline by the advertised observer buffer", async () => {
  const send = await boot({ viewer: { events: 1, bytes: 64 } })
  const id = crypto.randomUUID()
  expect((await send("/threads", JSON.stringify({ thread_id: id }))).status).toBe(200)
  const response = await send(
    "/threads/" + id + "/stream",
    JSON.stringify({ channels: ["values"] }),
  )
  await response.body?.cancel()
  expect(response.status).toBe(429)
})

it("refuses an entire over-capacity pause before saving prompts or grants", async () => {
  const f = await fixture()
  cleanup.push(() => f.close())
  const accepted = await f.admit(body({ on_completion: "keep" }))
  let failure: unknown
  const host = createExecutionHost({
    storage: f.storage,
    async invoke({ run, store }) {
      try {
        await store.transaction((tx) =>
          parkPermissions(
            tx,
            run.run.run_id,
            Array.from({ length: 65 }, (_, i) => ({
              namespace: [],
              interruptId: "p-" + i,
              request: { kind: "tool", detail: { toolName: "effect", suggestedPattern: "effect" } },
              protectedProposal: { i },
            })),
            "required",
          ),
        )
      } catch (error) {
        failure = error
        throw error
      }
      return {}
    },
  })
  cleanup.push(() => host.close())
  await host.tick()
  await host.idle()
  expect(failure).toMatchObject({ code: "capacity_exceeded" })
  const snapshot = await f.snapshot(accepted.threadId)
  expect(snapshot.pending).toHaveLength(0)
  expect(snapshot.grants).toHaveLength(0)
  expect(snapshot.thread?.pausedGeneration).toBeNull()
})

it.each([{ eventBytes: 1000 }, { snapshotBytes: 1800 }])(
  "rolls back Run acceptance when its authorized output cannot fit %j",
  async (limits) => {
    const f = await fixture(undefined, undefined, { protocolLimits: resolveProtocolLimits(limits) })
    cleanup.push(() => f.close())
    const request = body({
      thread_id: threadId,
      if_not_exists: "create",
      on_completion: "keep",
      input: { messages: [{ id: "m-1", role: "user", content: "é".repeat(1500) }] },
    })
    await expect(f.admit(request)).rejects.toMatchObject({ code: "capacity_exceeded" })
    expect(await f.lookup(token)).toEqual([])
    const retried = await f.admit(
      body({ thread_id: threadId, if_not_exists: "create", on_completion: "keep" }),
    )
    expect(retried.responseMeta.b4.receipt.replayed).toBe(false)
  },
)

it.each([{ eventBytes: 2048 }, { viewer: { bytes: 2048 } }])(
  "rejects a creation stream before its opening Run frame would overflow %j",
  async (limits) => {
    const f = await fixture(undefined, undefined, { protocolLimits: resolveProtocolLimits(limits) })
    cleanup.push(() => f.close())
    const creation = { ...body(), thread_id: threadId, if_not_exists: "create" }
    const oversized = { ...creation, metadata: { ...creation.metadata, note: "é".repeat(2048) } }
    await expect(f.service.admitRestCreation(f.request(), oversized)).rejects.toMatchObject({
      code: "capacity_exceeded",
    })
    expect(await f.lookup(token)).toEqual([])
    const accepted = await f.service.admitRestCreation(f.request(), creation)
    expect(accepted.responseMeta.b4.receipt.replayed).toBe(false)
  },
)

it("fails a tiny viewer explicitly even when its capacity error frame cannot fit", async () => {
  const response = subscriptionResponse({
    controller: new AbortController(),
    bytes: 64,
    heartbeatMs: 1000,
    stallMs: 10000,
    subscription: {
      boundary: 0,
      baseline: undefined,
      async next() {
        throw new ProtocolError("capacity_exceeded")
      },
    },
  })
  const reader = response.body?.getReader()
  expect((await reader?.read())?.done).toBe(false)
  await expect(reader?.read()).rejects.toMatchObject({ code: "capacity_exceeded" })
})
