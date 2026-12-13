import type { RuntimeRollbackPlan, RuntimeTransaction } from "@b4run/sdk/agent-protocol"
import { type Access, diagnostic } from "./transaction.js"

/** Physical cleanup is enlisted in the restoring transaction. Identity rows,
 * spent grants, immutable events, and minimal authority proofs outlive the Run. */
export async function rollbackRun(
  access: Access,
  tx: RuntimeTransaction,
  plan: RuntimeRollbackPlan,
) {
  access.check()
  const job = await tx.maintenance.get(plan.maintenanceJobId)
  const run = await tx.runs.get(plan.runId)
  const thread = await tx.thread.get()
  if (
    !job ||
    job.kind !== "rollback" ||
    job.runId !== plan.runId ||
    job.status !== "pending" ||
    !run?.unwoundAt ||
    run.metadata.phase !== "settled" ||
    run.metadata.continuation !== "closed" ||
    run.preRunCheckpointId !== plan.preRunCheckpointId ||
    !thread ||
    thread.revision !== plan.expectedRevision ||
    thread.currentRunId !== plan.runId ||
    (await tx.executionOwner())
  )
    throw diagnostic(
      "unsupported_operation",
      "Rollback requires an unwound current Run and a durable maintenance record",
    )
  const { threadId, generation } = access.scope
  const args = [threadId, generation, plan.runId]
  const execute = (sql: string) => access.query(sql, args)
  await execute(
    "DELETE FROM checkpoint_lineage WHERE thread_id=? AND generation=? AND checkpoint_id IN (SELECT id FROM checkpoints WHERE owner_run_id=?)",
  )
  for (const name of [
    "native_writes",
    "native_checkpoints",
    "checkpoint_writes",
    "checkpoints",
    "inbox",
  ])
    await execute(`DELETE FROM ${name} WHERE thread_id=? AND generation=? AND owner_run_id=?`)
  await tx.runs.delete(plan.runId)
}
