import type {
  RuntimeInboxRecord,
  RuntimeMaintenanceRecord,
  RuntimeReceiptRecord,
  RuntimeRetainedOperation,
  RuntimeRunRecord,
} from "../agent-protocol/storage.js"

export const RECEIPT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000

type ReceiptOwner = Pick<RuntimeRunRecord, "execution" | "unwoundAt" | "ownershipLoss"> & {
  readonly run: Pick<RuntimeRunRecord["run"], "run_id">
  readonly metadata: Pick<
    RuntimeRunRecord["metadata"],
    "turnId" | "phase" | "continuation" | "settledAt" | "webhook"
  >
}

function unresolvedRun(run: ReceiptOwner): boolean {
  return (
    run.metadata.phase !== "settled" ||
    run.metadata.continuation === "waiting" ||
    (run.execution !== undefined && !run.unwoundAt && !run.ownershipLoss) ||
    run.metadata.webhook?.state === "pending"
  )
}

/** A native continuation validates earlier permission and injection receipts
 * in its turn. Keep the whole chain while any segment still needs it. */
export function unresolvedReceiptTurns(
  runs: readonly RuntimeRunRecord[],
  inbox: readonly RuntimeInboxRecord[],
  maintenance: readonly RuntimeMaintenanceRecord[],
): Set<string> {
  const outstanding = new Set(
    inbox.filter((row) => row.status === "accepted").map((row) => row.runId),
  )
  for (const job of maintenance) {
    if (job.status === "complete") continue
    if (!job.runId) return new Set(runs.map((row) => row.metadata.turnId))
    outstanding.add(job.runId)
  }
  return new Set(
    runs
      .filter((row) => unresolvedRun(row) || outstanding.has(row.run.run_id))
      .map((row) => row.metadata.turnId),
  )
}

/** Keep selectors, provenance and private authority proofs at their indexed
 * paths. Spent rows have no replay fingerprint, defaults or execution body. */
export function spentReceipt(record: RuntimeReceiptRecord): RuntimeReceiptRecord {
  const {
    operation,
    receipt: { submissionId, submissionKind, runId, turnId, acceptedAt, disposition },
  } = record
  return {
    receiptId: record.receiptId,
    state: "spent",
    fingerprint: "",
    receipt: {
      submissionId,
      submissionKind,
      runId,
      turnId,
      acceptedAt,
      replayed: false,
      disposition,
      // A stopped permission continuation still verifies applied checkpoint markers.
      ...(disposition === "applied" && record.receipt.inputId
        ? { inputId: record.receipt.inputId }
        : {}),
    },
    ...(operation
      ? {
          operation: {
            scopeKey: operation.scopeKey,
            method: operation.method,
            operationThreadId: operation.operationThreadId,
            targetRunId: operation.targetRunId,
            provenance: operation.provenance,
            ...(operation.protectedSource !== undefined
              ? { protectedSource: operation.protectedSource }
              : {}),
            ...(operation.permissionBindings
              ? { permissionBindings: operation.permissionBindings }
              : {}),
            normalization: {
              messages: false,
              mechanicalDefaults: {},
              configDefaults: {},
            },
            resolved: Object.fromEntries(
              [
                "agent_id",
                "permissionAgents",
                "namespace",
                "namespaceGeneration",
                "injectionAgent",
                "forkContinuation",
              ]
                .filter((key) => Object.hasOwn(operation.resolved, key))
                .map((key) => [key, operation.resolved[key]]),
            ),
          },
        }
      : {}),
  }
}

/** Return the original object unless the settlement window has elapsed.
 * Temporary cleanup is a conservative upper bound for an absent deleted Run. */
export function retainedReceipt(
  record: RuntimeReceiptRecord,
  run: ReceiptOwner | undefined,
  now: string,
  unresolved = false,
  settledBefore?: string,
): RuntimeReceiptRecord {
  const deadline = receiptDeadline(record, run, unresolved, settledBefore)
  return deadline !== null && Date.parse(now) >= deadline ? spentReceipt(record) : record
}

function receiptDeadline(
  record: RuntimeReceiptRecord,
  run: ReceiptOwner | undefined,
  unresolved: boolean,
  settledBefore?: string,
): number | null {
  if (
    record.state !== "accepted" ||
    unresolved ||
    (record.operation?.method === "input.inject" && record.receipt.disposition === "accepted") ||
    (run &&
      (unresolvedRun(run) ||
        run.run.run_id !== record.receipt.runId ||
        run.metadata.turnId !== record.receipt.turnId))
  )
    return null
  const settledAt = Date.parse((run ? run.metadata.settledAt : settledBefore) ?? "")
  return Number.isFinite(settledAt) ? settledAt + RECEIPT_WINDOW_MS : null
}

/** No public Run or result survives expiry. Preserve only the facts needed
 * for authorization and for spending a receipt after delayed teardown. */
export function expiredRunMarker(record: RuntimeRunRecord) {
  const { run_id, agent_id } = record.run
  const { turnId, previousRunId, phase, continuation, settledAt, webhook } = record.metadata
  return {
    expired: true,
    run: { run_id, ...(agent_id !== undefined ? { agent_id } : {}) },
    metadata: {
      turnId,
      phase,
      continuation,
      ...(previousRunId !== undefined ? { previousRunId } : {}),
      ...(settledAt !== undefined ? { settledAt } : {}),
      ...(webhook !== undefined ? { webhook } : {}),
    },
    ...(record.execution && !record.unwoundAt && !record.ownershipLoss
      ? { execution: record.execution }
      : {}),
  }
}

/** A durable marker must never become a readable Run if the clock moves back.
 * Apply the settlement clock independently from the temporary cleanup clock. */
export function retainedOperationPayload(
  receipt: RuntimeReceiptRecord,
  record: RuntimeRunRecord | ReturnType<typeof expiredRunMarker> | undefined,
  retainedAt: string,
  retainedUntil: string | null,
  unresolved: boolean,
  now: string,
) {
  return retainedOperationAt(
    {
      receipt,
      receiptExpiresAt: receiptDeadline(receipt, record, unresolved, retainedAt),
      run: record && !("expired" in record) ? record : undefined,
      resultExpiresAt: retainedUntil ? Date.parse(retainedUntil) : null,
    },
    Date.parse(now),
  )
}

/** Narrow the already authorized read. A clock change can never restore a
 * payload that storage omitted or a receipt that has already been spent. */
export function retainedOperationAt(
  cut: Pick<RuntimeRetainedOperation, "receipt" | "receiptExpiresAt" | "run" | "resultExpiresAt">,
  now: number,
) {
  return {
    receiptExpiresAt: cut.receiptExpiresAt,
    resultExpiresAt: cut.resultExpiresAt,
    receipt:
      cut.receipt.state === "accepted" &&
      cut.receiptExpiresAt !== null &&
      now >= cut.receiptExpiresAt
        ? spentReceipt(cut.receipt)
        : cut.receipt,
    run: cut.resultExpiresAt !== null && now < cut.resultExpiresAt ? cut.run : undefined,
  }
}
