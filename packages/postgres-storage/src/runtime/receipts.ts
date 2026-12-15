import type {
  RuntimeGrantRecord,
  RuntimePendingRecord,
  RuntimeReceiptRecord,
  RuntimeStorageScope,
  RuntimeTransaction,
} from "@b4run/sdk/agent-protocol"
import {
  RECEIPT_WINDOW_MS,
  retainedReceipt,
  runtimePermissionProposalHash,
  spentReceipt,
  unresolvedReceiptTurns,
} from "@b4run/sdk/internal/runtime-identity"
import { sha256Hex } from "@b4run/sdk/pure"
import { expireWebhook } from "./inbox.js"
import { runtimeFields } from "./runtime-fields.js"
import { type Access, type RecordSpec, requireSame } from "./transaction.js"
/** Private physical key. Payload inputId remains the public namespace-local
 * interrupt ID; this exact projection also owns grant references and CAS. */
export function pendingKey(
  scope: RuntimeStorageScope,
  identity: Pick<
    RuntimeGrantRecord,
    "ownerRunId" | "pausedGeneration" | "namespace" | "inputId" | "proposalHash"
  >,
): string {
  return sha256Hex(
    JSON.stringify([
      scope.threadId,
      scope.generation,
      identity.ownerRunId,
      identity.pausedGeneration,
      identity.namespace,
      identity.inputId,
      identity.proposalHash,
    ]),
  )
}
export const grantSpec: RecordSpec<RuntimeGrantRecord> = {
  table: "grants",
  async fields(row, access) {
    await access.reference("runs", row.ownerRunId)
    await access.reference("runs", row.consumedByRunId)
    await access.reference("pending", pendingKey(access.scope, row))
    return {
      id: row.grantId,
      ownerRunId: row.ownerRunId,
      namespace: row.namespace,
      inputId: pendingKey(access.scope, row),
      pausedGeneration: row.pausedGeneration,
      consumedByRunId: row.consumedByRunId,
    }
  },
}
export const pendingSpec: RecordSpec<RuntimePendingRecord> = {
  table: "pending",
  async fields(row, access) {
    requireSame(row.input.namespace, row.namespace)
    requireSame(row.input.runId, row.ownerRunId)
    await access.reference("runs", row.ownerRunId)
    await access.reference("runs", row.input.turnId)
    return {
      id: pendingKey(access.scope, {
        ownerRunId: row.ownerRunId,
        namespace: row.namespace,
        inputId: row.input.data.interruptId,
        pausedGeneration: row.input.data.b4.pausedGeneration,
        proposalHash: row.input.data.b4.proposalHash,
      }),
      ownerRunId: row.ownerRunId,
      namespace: row.namespace,
      status: row.disposition,
      turnId: row.input.turnId,
    }
  },
}
export const receiptSpec: RecordSpec<RuntimeReceiptRecord> = {
  table: "receipts",
  async fields(row, access) {
    await access.reference("runs", row.receipt.runId)
    await access.reference("runs", row.receipt.turnId)
    const prior = await access.query<{ payload: string }>(
      "SELECT payload FROM receipts WHERE id=? AND thread_id=? AND generation=?",
      [row.receiptId, access.scope.threadId, access.scope.generation],
    )
    const old = prior.rows[0]
      ? (JSON.parse(prior.rows[0].payload) as RuntimeReceiptRecord)
      : undefined
    // Only locked retention and deletion may spend or retire a token.
    // In particular a stale caller cannot write the original receipt back.
    if (old?.state === "spent") requireSame(row, old)
    else {
      requireSame(row.state, "accepted")
      if (old) requireSame(old.state, "accepted")
    }
    if (
      old &&
      (old.operation?.permissionBindings !== undefined ||
        row.operation?.permissionBindings !== undefined ||
        old.operation?.protectedSource ||
        row.operation?.protectedSource)
    ) {
      requireSame(row.operation, old.operation)
      requireSame(row.receipt, old.receipt)
      requireSame(row.fingerprint, old.fingerprint)
    }
    if (row.operation?.permissionBindings !== undefined) {
      if (
        row.operation.method !== "input.respond" ||
        !Array.isArray(row.operation.permissionBindings) ||
        !row.operation.permissionBindings.length
      )
        throw new Error("Invalid native permission receipt")
      for (const binding of row.operation.permissionBindings) {
        const key = pendingKey(access.scope, binding)
        const selected = await access.query<{ payload: string }>(
          "SELECT payload FROM pending WHERE id=? AND thread_id=? AND generation=?",
          [key, access.scope.threadId, access.scope.generation],
        )
        const pending = selected.rows[0]
          ? (JSON.parse(selected.rows[0].payload) as RuntimePendingRecord)
          : undefined
        if (
          binding.v !== 1 ||
          binding.ownerRunId !== row.operation.targetRunId ||
          !pending ||
          pending.disposition !== "answered" ||
          pending.decision !== binding.decision
        )
          throw new Error("Invalid native accepted binding")
        requireSame(binding.namespace, pending.namespace)
        requireSame(binding.inputId, pending.input.data.interruptId)
        requireSame(binding.pausedGeneration, pending.input.data.b4.pausedGeneration)
        requireSame(binding.proposalHash, pending.input.data.b4.proposalHash)
        requireSame(binding.nativeBinding, pending.proposal?.nativeBinding)
        requireSame(binding.proposalHash, runtimePermissionProposalHash(pending))
        const selectedGrants = await access.query<{ payload: string }>(
          "SELECT payload FROM grants WHERE thread_id=? AND generation=? AND owner_run_id=? AND input_id=? AND paused_generation=?",
          [
            access.scope.threadId,
            access.scope.generation,
            binding.ownerRunId,
            key,
            binding.pausedGeneration,
          ],
        )
        const grants = selectedGrants.rows
          .map((value) => JSON.parse(value.payload) as RuntimeGrantRecord)
          .filter(
            (grant) =>
              grant.proposalHash === binding.proposalHash &&
              JSON.stringify(grant.namespace) === JSON.stringify(binding.namespace),
          )
        if (!["off", "optional", "required"].includes(binding.grantMode))
          throw new Error("Invalid native grant mode")
        if (binding.grantMode === "off") {
          if (binding.grantId !== null) throw new Error("Invalid native off-mode grant")
        } else if (
          (binding.grantMode === "required" && grants.length !== 1) ||
          (binding.grantId === null
            ? grants.length !== 0
            : grants.length !== 1 ||
              grants[0]?.grantId !== binding.grantId ||
              grants[0]?.consumedByRunId !== row.receipt.runId)
        )
          throw new Error("Invalid native consumed grant")
      }
    }

    return {
      id: row.receiptId,
      ownerRunId: row.receipt.runId,
      turnId: row.receipt.turnId,
      status: row.state,
    }
  },
}

/** Inside the generation writer transaction. Skip fetching any inbox or
 * maintenance payloads when there are no old settlements in this scope. */
export async function retainReceipts(
  access: Access,
  tx: RuntimeTransaction,
  now: string,
): Promise<void> {
  access.check()
  const { threadId, generation } = access.scope
  const cutoff = new Date(Date.parse(now) - RECEIPT_WINDOW_MS).toISOString()
  // Discover terminal deliveries in the same round trip as receipt expiry.
  const rows = await access.query<{ id: string; payload: string; webhook_run_id: string | null }>(
    `SELECT r.id,r.payload,NULL::text AS webhook_run_id FROM receipts r
     JOIN runs u ON u.thread_id=r.thread_id AND u.generation=r.generation AND u.id=r.owner_run_id
     WHERE r.thread_id=? AND r.generation=? AND r.status='accepted' AND (${runtimeFields("u.payload")}#>>'{metadata,settledAt}')::timestamptz<=?::timestamptz
     UNION ALL (
       SELECT i.id,r.payload,i.owner_run_id FROM inbox i JOIN runs r
       ON r.thread_id=i.thread_id AND r.generation=i.generation AND r.id=i.owner_run_id
       WHERE i.thread_id=? AND i.generation=? AND i.status<>'accepted'
         AND ${runtimeFields("i.payload")}->>'kind'='webhook'
         AND ${runtimeFields("r.payload")}#>>'{metadata,settledAt}'<=?
       LIMIT 64
     )`,
    [threadId, generation, cutoff, threadId, generation, cutoff],
  )
  const due = []
  for (const row of rows.rows) {
    if (row.webhook_run_id === null) due.push(row)
    else await expireWebhook(access, { ...row, runId: row.webhook_run_id })
  }
  if (!due.length) return
  const runs = await tx.runs.list()
  const owners = new Map(runs.map((run) => [run.run.run_id, run]))
  const unresolved = unresolvedReceiptTurns(
    runs,
    await tx.inbox.list(),
    await tx.maintenance.list(),
  )
  for (const row of due) {
    const record = JSON.parse(String(row.payload)) as RuntimeReceiptRecord
    requireSame(record.receiptId, row.id)
    const next = retainedReceipt(
      record,
      owners.get(record.receipt.runId),
      now,
      unresolved.has(record.receipt.turnId),
    )
    if (next === record) continue
    const updated = await access.query(
      "UPDATE receipts SET status='spent',payload=? WHERE thread_id=? AND generation=? AND id=? AND status='accepted' RETURNING id",
      [JSON.stringify(next), threadId, generation, record.receiptId],
    )
    requireSame(updated.rows.length, 1)
  }
}

/** A physically removed Run has no later settlement row to drive expiry.
 * Keep its exact authority and operation identity for authorized target-gone. */
export async function retireRunReceipts(access: Access, runId: string) {
  access.check()
  const { threadId, generation } = access.scope
  const rows = (
    await access.query<{ id: string; payload: string }>(
      "SELECT id,payload FROM receipts WHERE thread_id=? AND generation=? AND owner_run_id=?",
      [threadId, generation, runId],
    )
  ).rows
  for (const row of rows) {
    const record = JSON.parse(String(row.payload)) as RuntimeReceiptRecord
    requireSame(record.receiptId, row.id)
    requireSame(record.receipt.runId, runId)
    const payload = JSON.stringify({ ...spentReceipt(record), state: "retired" })
    const updated = await access.query(
      "UPDATE receipts SET status='retired',payload=? WHERE thread_id=? AND generation=? AND id=? AND owner_run_id=? RETURNING id",
      [payload, threadId, generation, record.receiptId, runId],
    )
    requireSame(updated.rows.length, 1)
  }
}
