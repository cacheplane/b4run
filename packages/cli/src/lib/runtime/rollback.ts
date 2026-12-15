import type {
  RuntimeCheckpointRecord,
  RuntimeRunRecord,
  RuntimeStorageRegistrationOptions,
  RuntimeThreadRecord,
  RuntimeTransaction,
} from "@b4run/sdk/agent-protocol"
import { ProtocolError } from "../dev/protocol/errors.js"
import { retainJournalAuthority } from "./journal-authority.js"
import { hash } from "./operation-ledger.js"
import { staleOwnership } from "./ownership.js"
import { retirePermissionPause } from "./permissions.js"

async function preflight(
  tx: RuntimeTransaction,
  thread: RuntimeThreadRecord,
  row: RuntimeRunRecord,
) {
  const id = row.run.run_id
  if (thread.currentRunId !== id) throw new ProtocolError("rollback_conflict")
  // A continuation would restore a protected proposal. Without a qualified
  // non-executing re-park hook no old approval authority can be made live.
  if (!row.preRunState || row.metadata.previousRunId)
    throw new ProtocolError("not_supported", { feature: "rollback" })
  if (row.ownershipLoss || row.metadata.reason === "execution_lost")
    throw new ProtocolError("storage_unavailable", { executionLost: true })
  const checkpoints = await tx.checkpoints.list()
  const owned = new Set(
    checkpoints.filter((cp) => cp.ownerRunId === id).map((cp) => cp.state.checkpoint.checkpoint_id),
  )
  const head = thread.headCheckpointId
  if (head !== row.preRunCheckpointId && (!head || !owned.has(head)))
    throw new ProtocolError("rollback_conflict")
  if (
    row.preRunCheckpointId &&
    !checkpoints.some(
      (cp) => cp.state.checkpoint.checkpoint_id === row.preRunCheckpointId && cp.ownerRunId !== id,
    )
  )
    throw new ProtocolError("rollback_conflict")
  for (const cp of checkpoints) {
    if (cp.ownerRunId === id) continue
    if (
      (cp.parentCheckpointId && owned.has(cp.parentCheckpointId)) ||
      cp.lineage.some((entry) => entry.runId === id || owned.has(entry.checkpointId))
    )
      throw new ProtocolError("rollback_conflict")
  }
  for (const later of await tx.runs.list()) {
    if (later.run.run_id === id) continue
    if (
      later.metadata.previousRunId === id ||
      later.preRunState?.currentRunId === id ||
      (later.preRunCheckpointId && owned.has(later.preRunCheckpointId))
    )
      throw new ProtocolError("rollback_conflict")
  }
  return checkpoints
}

/** Same exclusion and transaction as accepting the exact cooperative stop.
 * Nothing is signalled if authority, capability or dependency checks fail. */
export async function prepareRollback(
  tx: RuntimeTransaction,
  thread: RuntimeThreadRecord,
  row: RuntimeRunRecord,
) {
  const jobs = (await tx.maintenance.list()).filter((job) => job.status !== "complete")
  const pending = jobs.find((job) => job.kind === "rollback" && job.runId === row.run.run_id)
  if (pending) return pending.jobId
  if (jobs.length) throw new ProtocolError("thread_busy")
  await preflight(tx, thread, row)
  const jobId = crypto.randomUUID()
  await tx.maintenance.put({
    jobId,
    kind: "rollback",
    runId: row.run.run_id,
    status: "pending",
    payload: {
      generation: tx.scope.generation,
      preRunCheckpointId: row.preRunCheckpointId,
    },
  })
  return jobId
}

// LangGraph can enqueue writes on the previous head before creating its
// first checkpoint. Remove only writes tagged with this invocation's UUID.
async function cleanWrites(tx: RuntimeTransaction, cp: RuntimeCheckpointRecord, runId: string) {
  const native = cp.payload
  if (
    cp.ownerRunId === runId ||
    !native ||
    typeof native !== "object" ||
    !("kind" in native) ||
    native.kind !== "langgraph" ||
    !("writes" in native) ||
    !Array.isArray(native.writes)
  )
    return
  const writes = native.writes.filter(
    (item: unknown) =>
      !(item && typeof item === "object" && "ownerRunId" in item && item.ownerRunId === runId),
  )
  if (writes.length !== native.writes.length)
    await tx.checkpoints.put({ ...cp, payload: { ...native, writes } })
}

/** Durable maintenance, retried by the ordinary execution poll after a crash.
 * Re-read the authoritative generation under exclusion. Cleanup, restoration,
 * the immutable history marker and job completion commit together. */
export async function finishRollback(
  registration: RuntimeStorageRegistrationOptions,
  target: { threadId: string; generation: string; jobId: string },
): Promise<boolean> {
  try {
    const store = await registration.openThread(target.threadId, false, target.generation)
    if (!store) throw new ProtocolError("storage_unavailable")
    return await store.transaction(async (tx) => {
      const job = await tx.maintenance.get(target.jobId)
      if (!job || job.kind !== "rollback" || !job.runId)
        throw new ProtocolError("storage_unavailable")
      if (job.status === "complete") return true
      if (await tx.executionOwner()) return false
      // A permission can park between accepting stop and invocation unwind.
      await retirePermissionPause(tx, job.runId, new Date().toISOString())
      const thread = await tx.thread.get()
      const row = await tx.runs.get(job.runId)
      if (!thread || !row?.preRunState) throw new ProtocolError("storage_unavailable")
      const checkpoints = await preflight(tx, thread, row)
      if (
        !row.unwoundAt ||
        row.metadata.phase !== "settled" ||
        row.metadata.webhook?.state === "pending"
      )
        return false
      const now = new Date().toISOString()
      const revision = thread.revision + 1
      for (const cp of checkpoints) await cleanWrites(tx, cp, job.runId)
      const protectedMetadata = await retainJournalAuthority(tx, thread, row)
      await tx.rollback({
        maintenanceJobId: job.jobId,
        runId: job.runId,
        expectedRevision: thread.revision,
        preRunCheckpointId: row.preRunCheckpointId,
      })
      const { cleanupIntent: _intent, ...record } = thread
      const { values: _values, messages: _messages, ...current } = thread.thread
      const { cleanupIntent, currentRunId, ...previous } = row.preRunState
      await tx.thread.put({
        ...record,
        protectedMetadata,
        revision,
        headCheckpointId: row.preRunCheckpointId,
        pausedGeneration: null,
        // A finished predecessor without checkpoints may have been
        // explicitly deleted since this Run was admitted.
        currentRunId: currentRunId && (await tx.runs.get(currentRunId)) ? currentRunId : null,
        ...(cleanupIntent ? { cleanupIntent } : {}),
        thread: { ...current, ...previous, updated_at: now },
      })
      const through = (await tx.snapshot()).throughSeq + 1
      const historyRevision = hash([tx.scope.generation, revision, row.preRunCheckpointId, through])
      await tx.journal.append({
        ownerRunId: null,
        namespace: [],
        event: {
          type: "event",
          method: "custom",
          params: {
            namespace: [],
            timestamp: Date.parse(now),
            data: {
              name: "b4.history",
              payload: {
                v: 1,
                reason: "rollback",
                revision: historyRevision,
                removedRunIds: [job.runId],
              },
            },
          },
        },
      })
      await tx.maintenance.put({ ...job, status: "complete" })
      return true
    })
  } catch (error) {
    if (staleOwnership(error)) return false
    throw error
  }
}
