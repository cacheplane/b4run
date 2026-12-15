import { expect, it, vi } from "vitest"
import { createExecutionHost } from "../src/lib/runtime/executor.ts"
import { runtimeStorageRegistration } from "../src/lib/runtime/storage-host.ts"
import { body, fixture, threadId } from "./fixtures/protocol-admission.ts"

it("rolls back the entire cut on failure and recovers a sparse prefix with a live tail", async () => {
  const f = await fixture()
  try {
    const { runId } = await f.admit(body({ thread_id: threadId, if_not_exists: "create" }))
    const store = await f.store(threadId)
    vi.useFakeTimers({ toFake: ["Date"] })
    const append = () =>
      store.transaction((tx) =>
        tx.journal.append({
          ownerRunId: runId,
          namespace: [],
          event: {
            type: "event",
            method: "values",
            params: {
              namespace: [],
              timestamp: 1,
              data: {
                messages: [{ role: "user", id: "kept", content: "text" }],
                discard: "only in replay",
              },
            },
          },
        }),
      )
    const first = await append()
    const deadline = first.recordedAt! + 86_400_000
    vi.setSystemTime(deadline - 1)
    const tail = await append()
    const read = () => store.transaction((tx) => tx.journal.read(0))
    const before = await read()
    expect(before.at(-2)).toEqual(first)
    await expect(
      store.transaction(async (tx) => {
        await tx.retain!(new Date(deadline).toISOString())
        expect(await tx.journal.read(0)).toEqual([tail])
        throw new Error("abort projected cut")
      }),
    ).rejects.toThrow("abort projected cut")
    expect(await read()).toEqual(before)
    await store.transaction(async (tx) => {
      // The authorization callback can cross the deadline after transaction entry.
      vi.setSystemTime(deadline)
      expect(await tx.journal.read(first.seq - 1)).toEqual([tail])
      expect(await tx.journal.readHistory!(first.seq - 1)).toHaveLength(2)
    })
    expect(await read()).toEqual([tail])
    vi.setSystemTime(deadline - 1)
    const rebound = await f.store(threadId)
    await rebound.transaction(async (tx) => {
      expect(await tx.snapshot()).toMatchObject({
        compactedThroughSeq: first.seq,
        throughSeq: tail.seq,
      })
      const facts = await tx.journal.readHistory!(first.seq - 1)
      expect(facts[0]?.event.params.data).toEqual({
        messages: [{ role: "user", id: "kept", content: "text" }],
      })
      expect(facts[1]).toEqual(tail)
    })
  } finally {
    vi.useRealTimers()
    await f.close()
  }
}, 30000)

it("sweeps idle generations without reopening an active execution", async () => {
  const f = await fixture()
  const host = createExecutionHost({
    ...f.authority,
    invoke: async () => ({ values: { answer: 42 } }),
  })
  try {
    await f.admit(body({ thread_id: threadId, if_not_exists: "create" }))
    await host.tick()
    await host.idle()
    const registration = runtimeStorageRegistration(f.storage)
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(Date.now() + 8 * 86_400_000)
    const candidates = () => registration.retentionCandidates!(new Date().toISOString(), "")
    expect(await candidates()).toMatchObject([{ threadId }])
    await host.tick()
    expect(await candidates()).toEqual([])
    expect((await f.snapshot(threadId)).receipts[0]?.state).toBe("spent")
  } finally {
    vi.useRealTimers()
    await host.close()
    await f.close()
  }
}, 30000)
