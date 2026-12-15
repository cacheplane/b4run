import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { sqliteRuntimeStorage } from "@b4run/sqlite-storage"
import { Pool } from "pg"
import { expect, it, vi } from "vitest"
import { postgresRuntimeStorage } from "../../postgres-storage/dist/node.js"
import { withRun } from "../src/lib/dev/protocol/run-access.ts"
import { createExecutionHost } from "../src/lib/runtime/executor.ts"
import { runtimeStorageRegistration } from "../src/lib/runtime/storage-host.ts"
import { body, fixture } from "./fixtures/protocol-admission.ts"

it("expires independent results at seven days, checking original authority even after reopening", async () => {
  const f = await fixture()
  const host = createExecutionHost({
    ...f.authority,
    invoke: async () => ({ values: { answer: "private result" } }),
  })
  const boot = f.native.workerBoot
  const pool = boot && new Pool({ connectionString: boot.connectionString })
  let reopened: typeof f | undefined
  try {
    const { runId, threadId } = await f.admit()
    const store = await f.store(threadId)
    await store.transaction((tx) =>
      tx.journal.append({
        ownerRunId: runId,
        namespace: [],
        event: {
          type: "event",
          method: "custom",
          params: {
            namespace: [],
            timestamp: 0,
            data: { name: "opaque", payload: "\u0000\ud800" },
          },
        },
      }),
    )
    await host.tick()
    await host.idle()
    const storage = runtimeStorageRegistration(f.storage)
    const temporary = storage.temporary
    const retained = await temporary?.readRun(runId)
    if (!temporary || !retained) throw new Error("Missing retained Run")
    const read = (owner: typeof f) =>
      withRun(owner.authority, owner.request(), runId, "run.wait", ({ row }) => row.result)
    const deadline = Date.parse(retained.retainedUntil)
    vi.useFakeTimers({ toFake: ["Date"] })
    const replay = () =>
      temporary.readJournal?.({ ...retained.scope, runId, afterSeq: 0, limit: 1 })
    expect(await replay()).toHaveLength(1)
    vi.setSystemTime(Date.parse(retained.retainedAt) + 24 * 60 * 60 * 1000)
    expect(await replay()).toBeNull()
    if (!temporary.expire) throw new Error("Missing retention maintenance")
    await temporary.expire(new Date().toISOString())
    expect(await replay()).toBeNull()
    vi.setSystemTime(deadline - 1)
    expect(await read(f)).toMatchObject({ values: { answer: "private result" } })
    expect(await f.search({})).toHaveLength(1)
    vi.setSystemTime(deadline)
    // A stalled maintenance worker must not extend the public lifetime.
    await expect(read(f)).rejects.toMatchObject({ status: 410, code: "result_expired" })
    expect(await f.search({})).toEqual([])
    expect(await temporary.readRun(runId)).toBeUndefined()
    expect(await replay()).toBeUndefined()
    await expect(f.admit()).rejects.toMatchObject({ code: "receipt_expired" })
    await temporary.expire(retained.retainedUntil)
    await temporary.expire(retained.retainedUntil)
    await host.close()
    await f.storage.close()

    const payloads = async () => {
      if (boot && pool) {
        const table = `${boot.schema}.${boot.tablePrefix}`
        return (
          await pool.query(
            `SELECT payload FROM ${table}_retained_runs WHERE thread_id=$1
           UNION ALL SELECT payload FROM ${table}_receipts WHERE thread_id=$1
           UNION ALL SELECT payload FROM ${table}_journal WHERE thread_id=$1`,
            [threadId],
          )
        ).rows
      }
      const db = new DatabaseSync(
        join(f.directory, ".b4", "agent-protocol", "v1", "runtime.sqlite"),
        { readOnly: true },
      )
      try {
        return db
          .prepare(
            "SELECT payload FROM retained_runs UNION ALL SELECT payload FROM receipts UNION ALL SELECT payload FROM journal",
          )
          .all()
      } finally {
        db.close()
      }
    }
    const rows = await payloads()
    expect(rows).toHaveLength(2)
    expect(JSON.stringify(rows)).not.toContain("private result")
    expect(JSON.stringify(rows)).not.toContain("hello")
    reopened = await fixture(
      boot && pool
        ? postgresRuntimeStorage({ pool, schema: boot.schema, tablePrefix: boot.tablePrefix })
        : sqliteRuntimeStorage(f.directory),
    )
    await expect(read(reopened)).rejects.toMatchObject({ status: 410, code: "result_expired" })
    await expect(reopened.admit()).rejects.toMatchObject({ code: "receipt_expired" })
    expect(await reopened.search({})).toEqual([])
    reopened.removeOriginalAgent()
    await expect(read(reopened)).rejects.toMatchObject({ status: 404, code: "not_found" })
    reopened.deny()
    await expect(read(reopened)).rejects.toMatchObject({ status: 404, code: "not_found" })
    await expect(reopened.admit()).rejects.toMatchObject({ code: "not_found" })
  } finally {
    vi.useRealTimers()
    await host.close()
    await reopened?.close()
    await pool?.end()
    await f.close()
  }
}, 30_000)

it("keeps results until cleanup plus seven days when the receipt expires first", async () => {
  const f = await fixture(undefined, undefined, {
    async prepareTemporaryCleanup(scope) {
      vi.useFakeTimers({ toFake: ["Date"] })
      vi.setSystemTime(Date.now() + 25 * 3600_000)
      return { kind: "none", ...scope }
    },
  })
  const host = createExecutionHost({
    ...f.authority,
    invoke: async () => ({ values: { answer: 42 } }),
  })
  try {
    const { runId } = await f.admit()
    await host.tick()
    await host.idle()
    const temporary = runtimeStorageRegistration(f.storage).temporary
    const retained = await temporary?.readRun(runId)
    if (!temporary?.expire || !retained?.record.metadata.settledAt)
      throw new Error("Missing settlement")
    // Live compaction ran before finalization. Losing its cursor would turn
    // an unavailable prefix into an apparently complete empty stream.
    expect(
      await temporary.readJournal?.({ ...retained.scope, runId, afterSeq: 0, limit: 1 }),
    ).toBeNull()
    const deadline = Date.parse(retained.record.metadata.settledAt) + 7 * 24 * 3600_000
    expect(deadline).toBeLessThan(Date.parse(retained.retainedUntil))
    vi.setSystemTime(deadline - 1)
    expect((await f.admit()).runId).toBe(runId)
    // Cross each deadline during the policy recheck, after the native read.
    const read = vi.spyOn(temporary, "readOperation")
    const fallback = f.authority.policy.fallback
    let crossAt = deadline
    const policy = vi.spyOn(f.authority.policy, "fallback").mockImplementation(async (request) => {
      const result = await fallback(request)
      if (read.mock.calls.length) vi.setSystemTime(crossAt)
      return result
    })
    try {
      await expect(f.admit()).rejects.toMatchObject({ code: "receipt_expired" })
      read.mockClear()
      vi.setSystemTime(deadline - 1)
      expect(await f.lookup()).toMatchObject([
        { run_id: runId, metadata: { b4: { lookup: { state: "expired" } } } },
      ])
      read.mockClear()
      crossAt = Date.parse(retained.retainedUntil)
      vi.setSystemTime(crossAt - 1)
      await expect(f.lookup()).rejects.toMatchObject({ code: "submission_target_gone" })
    } finally {
      policy.mockRestore()
      read.mockRestore()
    }
    vi.setSystemTime(deadline)
    await temporary.expire(new Date().toISOString())
    expect((await temporary.readRun(runId))?.record.result?.values).toEqual({ answer: 42 })
    expect(await f.lookup()).toMatchObject([
      { run_id: runId, metadata: { b4: { lookup: { state: "expired" } } } },
    ])
  } finally {
    vi.useRealTimers()
    await host.close()
    await f.close()
  }
}, 30_000)

it("spends an overdue receipt only after a pending provider teardown settles", async () => {
  const f = await fixture(undefined, undefined, {
    async prepareTemporaryCleanup({ installationId, threadId, generation }) {
      return {
        kind: "owned",
        installationId,
        threadId,
        generation,
        resources: [
          {
            associationId: "owned",
            revision: "1",
            reference: "local",
            exclusiveOwnershipProof: "proof",
          },
        ],
      }
    },
  })
  const host = createExecutionHost({ ...f.authority, invoke: async () => ({}) })
  try {
    const { runId, threadId } = await f.admit()
    const before = await f.snapshot(threadId)
    const receiptId = before.receipts[0]?.receiptId
    const { generation } = before.scope
    await host.tick()
    await host.idle()
    const { temporary, teardown } = runtimeStorageRegistration(f.storage)
    const retained = await temporary?.readRun(runId)
    if (!temporary?.expire || !retained || !receiptId || !teardown)
      throw new Error("Missing cleanup evidence")
    const receipt = () => temporary.readOperation({ threadId, generation, receiptId })
    await temporary.expire(retained.retainedUntil)
    expect(await receipt()).toMatchObject({ run: undefined, receipt: { state: "accepted" } })
    const [job] = await f.native.maintenance(threadId, generation)
    expect(job.status).toBe("pending")
    expect(
      await teardown.replace(generation, job.jobId, JSON.stringify(job), {
        ...job,
        status: "complete",
      }),
    ).toBe(true)
    await temporary.expire(retained.retainedUntil)
    expect(await receipt()).toMatchObject({ run: undefined, receipt: { state: "spent" } })
  } finally {
    await host.close()
    await f.close()
  }
}, 30_000)

it("rechecks earlier results before paginating a slow authorized search", async () => {
  const f = await fixture()
  const host = createExecutionHost({ ...f.authority, invoke: async () => ({}) })
  try {
    for (let i = 0; i < 2; i++) {
      await f.admit(body({ metadata: { b4: { v: 1, submissionId: crypto.randomUUID() } } }))
      await host.tick()
      await host.idle()
    }
    const store = runtimeStorageRegistration(f.storage)
    const retained = await store.temporary!.listRuns()
    expect(retained).toHaveLength(2)
    const last = Math.max(...retained.map((item) => Date.parse(item.retainedUntil)))
    vi.useFakeTimers({ toFake: ["Date"] })
    const original = store.findRun!
    const find = vi.spyOn(store, "findRun").mockImplementation(async (id) => {
      const candidate = await original(id)
      if (id === retained[1]?.record.run.run_id) vi.setSystemTime(last)
      return candidate
    })
    try {
      expect(await f.search({}, { limit: 1 })).toEqual([])
      expect(find).toHaveBeenCalledTimes(2)
    } finally {
      find.mockRestore()
    }
  } finally {
    vi.useRealTimers()
    await host.close()
    await f.close()
  }
}, 30000)
