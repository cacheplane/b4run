import { afterEach, expect, it, vi } from "vitest"
import { createExecutionHost } from "../src/lib/runtime/executor.ts"
import { threadId } from "./fixtures/protocol-admission.ts"
import { protocolTransport } from "./fixtures/protocol-transport.ts"

const cleanup: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close()
})

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

async function setup(options: Parameters<typeof protocolTransport>[0] = {}) {
  const t = await protocolTransport({ apAttachMaxViewers: 1, ...options })
  cleanup.push(t.close)
  const accepted = await t.start({ messages: [{ id: "m1", role: "user", content: "secret" }] })
  expect(accepted.type).toBe("success")
  const store = await t.f.store(threadId)
  async function publish(text: string) {
    return store.transaction((tx) =>
      tx.journal.append({
        ownerRunId: accepted.result.runId,
        namespace: [],
        event: {
          type: "event",
          method: "values",
          params: { namespace: [], timestamp: Date.now(), data: { text } },
        },
      }),
    )
  }
  const open = (signal?: AbortSignal) => t.post("stream", { channels: ["values"] }, signal)
  const reader = async (signal?: AbortSignal) => {
    const response = await open(signal)
    expect(response.status).toBe(200)
    if (!response.body) throw new Error("Missing stream body")
    const stream = response.body.getReader()
    expect(new TextDecoder().decode((await stream.read()).value)).toContain('"delivery":"snapshot"')
    return stream
  }
  return { ...t, store, open, publish, reader }
}

it("denies a live producer whose route is no longer accessible, independent of public annotations", async () => {
  const t = await setup()
  await t.store.transaction(async (tx) => {
    const original = await tx.thread.get()
    if (!original) throw new Error("Missing Thread")
    await tx.thread.put({
      ...original,
      thread: {
        ...original.thread,
        metadata: { ...original.thread.metadata, route: "/other#agent" },
      },
    })
  })
  t.f.removeOriginalAgent()
  const response = await t.open()
  expect(response.status).toBe(404)
  expect(await response.text()).not.toContain("secret")
})

it("requires the previous contributing route after a second Agent starts", async () => {
  const t = await setup()
  const host = createExecutionHost({ ...t.f.authority, invoke: async () => ({}) })
  cleanup.push(() => host.close())
  await host.tick()
  await host.idle()
  const second = await t.command("run.start", { assistantId: "/other#agent", input: "new" })
  expect(second.type).toBe("success")
  t.f.removeOriginalAgent()
  expect((await t.open()).status).toBe(404)
  t.f.restoreAgent("/chat#agent")
  t.f.removeAgent("/other#agent")
  expect((await t.open()).status).toBe(404)
})

it("rechecks changed authority while a read is waiting and does not leak the selected turn", async () => {
  const entered = deferred()
  const released = deferred()
  let allowed = true
  const t = await setup({
    policy: {
      fallback: () => ({ decision: "allow" }),
      read: async () => {
        const decision = allowed ? ("allow" as const) : ("deny" as const)
        entered.resolve()
        await released.promise
        return { decision }
      },
    },
  })
  const response = t.open()
  await entered.promise
  allowed = false
  released.resolve()
  const denied = await response
  expect(denied.status).toBe(404)
  expect(await denied.text()).not.toContain("secret")
})

it("makes denied and absent reads indistinguishable before route middleware", async () => {
  const authorizeAgent = vi.fn(async () => {})
  const read = vi.fn(() => ({ decision: "deny" as const }))
  const t = await setup({
    authorizeAgent,
    policy: { fallback: () => ({ decision: "allow" }), read },
  })
  const denied = await t.open()
  const missing = await t.handle(
    new Request(`http://local/threads/${crypto.randomUUID()}/stream`, {
      method: "POST",
      body: '{"channels":["values"]}',
    }),
  )
  expect(denied.status).toBe(404)
  expect(missing.status).toBe(404)
  expect(await denied.text()).toBe(await missing.text())
  expect(authorizeAgent).not.toHaveBeenCalled()
  expect(read).toHaveBeenCalledTimes(2)
})

it.each(["cancel", "abort"])(
  "%s releases viewer capacity, wakes a pending read and preserves execution",
  async (kind) => {
    const t = await setup()
    const controller = new AbortController()
    const first = await t.reader(controller.signal)
    const blocked = await t.open()
    expect(blocked.status).toBe(429)
    expect(blocked.headers.get("retry-after")).toBe("1")
    const waiting = first.read()
    if (kind === "cancel") await first.cancel()
    else controller.abort()
    expect((await waiting).done).toBe(true)
    const reader = await t.reader()
    await t.publish("alive")
    expect(new TextDecoder().decode((await reader.read()).value)).toContain("alive")
    await reader.cancel()
    const snapshot = await t.store.snapshot()
    expect(snapshot.runs[0]?.metadata.phase).toBe("accepted")
    expect(snapshot.inbox.filter((entry) => entry.kind === "control")).toEqual([])
  },
)

it.each([false, true])(
  "bounds stalled consumers before and after baseline delivery (%s)",
  async (readFirst) => {
    const t = await setup({ observerStallMs: 30, viewer: { bytes: 1024, events: 1 } })
    const response = await t.open()
    if (readFirst) {
      const reader = response.body?.getReader()
      await reader?.read()
      reader?.releaseLock()
    }
    await new Promise((resolve) => setTimeout(resolve, 60))
    const stalledReader = response.body?.getReader()
    const text = new TextDecoder().decode((await stalledReader?.read())?.value)
    expect((await stalledReader?.read())?.done).toBe(true)
    expect(text).toContain('"code":"capacity_exceeded"')
    expect(text).not.toContain("secret")
    const reader = await t.reader()
    await reader.cancel()
  },
)

it("does not silently truncate oversized snapshot or live output", async () => {
  const t = await setup({ viewer: { bytes: 1024, events: 1 } })
  const reader = await t.reader()
  const appended = await t.publish("x".repeat(2048))
  expect(new TextDecoder().decode((await reader.read()).value)).toContain(
    '"code":"capacity_exceeded"',
  )
  expect((await reader.read()).done).toBe(true)
  await t.store.transaction(async (tx) => {
    const current = await tx.thread.get()
    if (!current) throw new Error("Missing Thread")
    await tx.thread.put({
      ...current,
      thread: { ...current.thread, values: { text: "x".repeat(2048) } },
    })
    expect(await tx.journal.read(appended.seq - 1, 1)).toEqual([appended])
  })
  expect((await t.open()).status).toBe(429)
})

it("keeps independent heartbeat bytes, then releases the pending observer on shutdown", async () => {
  const t = await setup({ apSseHeartbeatIntervalMs: 5 })
  const reader = await t.reader()
  const ping = await reader.read()
  expect(new TextDecoder().decode(ping.value)).toBe(": ping\n\n")
  ping.value?.fill(0)
  expect(new TextDecoder().decode((await reader.read()).value)).toBe(": ping\n\n")
  const waiting = reader.read()
  t.shutdown.abort()
  expect((await waiting).done).toBe(true)
})
