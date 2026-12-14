import { afterEach, expect, it } from "vitest"
import { createExecutionHost, type ExecutionHostOptions } from "../src/lib/runtime/executor.ts"
import { parkPermissions } from "../src/lib/runtime/permissions.ts"
import { runtimeStorageRegistration } from "../src/lib/runtime/storage-host.ts"
import { body, fixture, threadId } from "./fixtures/protocol-admission.ts"

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close()
})
async function setup(invoke: ExecutionHostOptions["invoke"] = async () => ({})) {
  const f = await fixture()
  cleanup.push(() => f.close())
  const host = createExecutionHost({ ...f.authority, invoke })
  cleanup.push(() => host.close({ drainMs: 100 }))
  const accepted = await f.admit(body({ thread_id: threadId, if_not_exists: "create" }))
  const rollback = (wait = true) =>
    host.cancel(f.request(), threadId, accepted.runId, { wait, action: "rollback" })
  const run = async () => {
    await host.tick()
    await host.idle()
  }
  return { f, host, accepted, rollback, run }
}

it("recovers a committed rollback on a replacement execution host without running the admitted work", async () => {
  let invocations = 0
  const s = await setup(async () => {
    invocations++
    return {}
  })
  await s.rollback(false)
  expect((await s.f.snapshot(threadId)).maintenance).toMatchObject([
    { kind: "rollback", status: "pending" },
  ])
  await expect(s.f.service.admit(s.f.request(), { thread_id: threadId })).rejects.toMatchObject({
    code: "thread_busy",
  })
  const second = createExecutionHost({
    ...s.f.authority,
    async invoke() {
      invocations++
      return {}
    },
  })
  cleanup.push(() => second.close())
  await second.tick()
  await second.idle()
  const snapshot = await s.f.snapshot(threadId)
  expect(snapshot.maintenance).toMatchObject([{ status: "complete" }])
  expect(snapshot.runs).toHaveLength(0)
  expect(snapshot.thread?.currentRunId).toBeNull()
  expect(snapshot.thread?.thread.messages).toBeUndefined()
  expect(invocations).toBe(0)
  await expect(s.f.lookup()).rejects.toMatchObject({ code: "submission_target_gone" })
})

it("wait=true observes cooperative unwind before restoring state", async () => {
  let started!: () => void
  const ready = new Promise<void>((resolve) => {
    started = resolve
  })
  let release!: () => void
  const blocked = new Promise<void>((resolve) => {
    release = resolve
  })
  let stopped!: () => void
  const stopping = new Promise<void>((resolve) => {
    stopped = resolve
  })
  const s = await setup(async ({ stopSignal }) => {
    stopSignal.addEventListener("abort", stopped, { once: true })
    started()
    await blocked
    stopSignal.throwIfAborted()
    return {}
  })
  await s.host.tick()
  await ready
  const pending = s.rollback()
  try {
    await stopping
    expect((await s.f.snapshot(threadId)).runs).toHaveLength(1)
  } finally {
    release()
  }
  await pending
  expect((await s.f.snapshot(threadId)).runs).toHaveLength(0)
}, 15_000)

it("removes owned nested checkpoints, restores earlier state, and keeps immutable invalidation evidence", async () => {
  const root = crypto.randomUUID()
  const child = crypto.randomUUID()
  const effects: string[] = []
  const s = await setup(async ({ store, run }) => {
    effects.push("committed outside the transaction")
    await store.transaction(async (tx) => {
      const thread = await tx.thread.get()
      if (!thread) throw new Error("Missing fixture Thread")
      for (const id of [root, child])
        await tx.checkpoints.put({
          state: { checkpoint: { checkpoint_id: id }, values: { result: 42 } },
          namespace: id === root ? [] : ["child"],
          parentCheckpointId: id === root ? null : root,
          ownerRunId: run.run.run_id,
          lineage: [],
          masked: false,
          payload: null,
        })
      await tx.thread.put({
        ...thread,
        headCheckpointId: root,
        thread: { ...thread.thread, values: { result: 42 } },
        revision: thread.revision + 1,
      })
    })
    return { values: { result: 42 } }
  })
  await s.run()
  await s.rollback()
  const cut = await s.f.snapshot(threadId)
  expect(cut.checkpoints).toEqual([])
  expect(cut.thread?.thread.values).toBeUndefined()
  expect(cut.thread?.headCheckpointId).toBeNull()
  expect(effects).toEqual(["committed outside the transaction"])
  const journal = await (await s.f.store(threadId)).transaction((tx) => tx.journal.read(0))
  expect(journal.at(-1)?.event).toMatchObject({
    method: "custom",
    params: {
      data: {
        name: "b4.history",
        payload: { reason: "rollback", removedRunIds: [s.accepted.runId] },
      },
    },
  })
})

it("rejects obsolete targets and denied authority before interrupting a successor", async () => {
  const s = await setup()
  await s.run()
  const next = await s.f.service.admit(s.f.request(), { thread_id: threadId })
  await expect(s.rollback()).rejects.toMatchObject({ code: "rollback_conflict" })
  s.f.deny()
  await expect(
    s.host.cancel(s.f.request(), threadId, next.runId, { action: "rollback" }),
  ).rejects.toMatchObject({ code: "not_found" })
  const cut = await s.f.snapshot(threadId)
  expect(cut.thread?.currentRunId).toBe(next.runId)
  expect(cut.inbox.some((entry) => entry.kind === "control")).toBe(false)
  expect(cut.maintenance).toEqual([])
})

it("retires a parked approval without consuming a grant or invoking a continuation", async () => {
  const s = await setup(async ({ store, run }) => {
    await store.transaction((tx) =>
      parkPermissions(
        tx,
        run.run.run_id,
        [
          {
            interruptId: "ask",
            namespace: [],
            request: { kind: "tool", detail: { toolName: "example", suggestedPattern: "example" } },
            protectedProposal: { tool: "example", args: {} },
          },
        ],
        "required",
      ),
    )
    return {}
  })
  await s.run()
  expect((await s.f.snapshot(threadId)).thread?.pausedGeneration).toBeTruthy()
  await s.rollback()
  const cut = await s.f.snapshot(threadId)
  expect(cut.pending).toMatchObject([{ disposition: "retired" }])
  expect(cut.grants).toMatchObject([{ consumedByRunId: null }])
  expect(cut.thread?.pausedGeneration).toBeNull()
  expect(await runtimeStorageRegistration(s.f.storage).findRun?.(s.accepted.runId)).toBeUndefined()
})

it("preserves the original head and only removes tagged pending writes", async () => {
  const checkpoint = crypto.randomUUID()
  const s = await setup(async ({ store, run }) => {
    await store.transaction(async (tx) => {
      const thread = await tx.thread.get()
      if (!thread) throw new Error("Missing fixture Thread")
      const first = await tx.checkpoints.get(checkpoint)
      if (first) {
        await tx.checkpoints.put({
          ...first,
          payload: {
            kind: "langgraph",
            writes: [{ ownerRunId: first.ownerRunId }, { ownerRunId: run.run.run_id }],
          },
        })
        await tx.thread.put({ ...thread, thread: { ...thread.thread, values: { n: 2 } } })
      } else {
        await tx.checkpoints.put({
          ownerRunId: run.run.run_id,
          namespace: [],
          lineage: [],
          masked: false,
          state: { checkpoint: { checkpoint_id: checkpoint }, values: { n: 1 } },
          parentCheckpointId: null,
          payload: { kind: "langgraph", writes: [] },
        })
        await tx.thread.put({
          ...thread,
          headCheckpointId: checkpoint,
          thread: { ...thread.thread, values: { n: 1 } },
        })
      }
    })
    return {}
  })
  await s.run()
  const next = await s.f.service.admit(s.f.request(), {
    thread_id: threadId,
    input: { messages: [{ role: "user", content: "next" }] },
  })
  await s.run()
  await s.host.cancel(s.f.request(), threadId, next.runId, { action: "rollback", wait: true })
  const cut = await s.f.snapshot(threadId)
  expect(cut.thread).toMatchObject({
    headCheckpointId: checkpoint,
    currentRunId: s.accepted.runId,
    thread: { values: { n: 1 }, messages: [{ content: "hello" }] },
  })
  expect(cut.checkpoints).toMatchObject([
    { payload: { kind: "langgraph", writes: [{ ownerRunId: s.accepted.runId }] } },
  ])
})
