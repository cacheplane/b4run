import {
  MemoryMutationError,
  planApproval,
  requireCandidate,
  requireRecord,
  requireTransaction,
  uniqueActive,
  writePolicyFor,
} from "./approval.js"
import { DEFAULT_RECEIPT_MS, replay } from "./review-receipts.js"
import { checkMatch, digest, revision } from "./revision.js"
import type { MemoryRecord, MemoryStore } from "./types.js"

function address(record: MemoryRecord) {
  return { namespace: ["b4", "memory", record.namespace], key: record.id }
}

function item(record: MemoryRecord) {
  return {
    ...address(record),
    value: record,
    created_at: record.createdAt,
    updated_at: record.updatedAt,
  }
}

interface Approval {
  readonly item: ReturnType<typeof item>
  readonly action: "activated" | "deduped" | "superseded"
  readonly superseded: readonly ReturnType<typeof item>[]
  readonly removed: readonly ReturnType<typeof address>[]
  readonly replayed: boolean
}

interface ReviewRequest {
  readonly namespace: string
  readonly key: string
  readonly ifRevision: string
  readonly now: string
  readonly receipt?: {
    readonly securityDomain: string
    readonly reviewer: string
    readonly idempotencyKey: string
  }
}

interface Proposal {
  readonly action: "candidate" | "already_active"
  readonly record: MemoryRecord
}

/** Trusted domain port. Callers must authorize each operation (including retries)
 * and supply server-resolved policy, time and reviewer scope. */
export function memoryCoordinator(
  store: MemoryStore,
  options: {
    readonly identityKeys: readonly string[]
    readonly policyVersion: string
    readonly receiptRetentionMs?: number
  },
) {
  const transact = requireTransaction(store)
  const keys = [...options.identityKeys]
  const policy = digest(options.policyVersion, keys)
  const retention = options.receiptRetentionMs ?? DEFAULT_RECEIPT_MS
  if (!Number.isSafeInteger(retention) || retention <= 0)
    throw new RangeError("Invalid receipt retention")
  return {
    get(namespace: string, id: string) {
      return transact({
        namespace,
        id,
        decide(current) {
          if (!current || current.record.namespace !== namespace)
            throw new MemoryMutationError(404, "not_found", "memory not found")
          return { result: { item: item(current.record), etag: revision(current, policy) } }
        },
      })
    },
    delete(namespace: string, id: string, ifMatch?: string) {
      return transact<void>({
        namespace,
        id,
        decide(current) {
          checkMatch(current, namespace, policy, ifMatch)
          requireRecord(current?.record, namespace)
          return { result: undefined, remove: id }
        },
      })
    },
    async approve(request: ReviewRequest) {
      const { namespace, key: id, ifRevision, now, receipt } = request
      const nowMs = Date.parse(now)
      if (
        !ifRevision ||
        !Number.isFinite(nowMs) ||
        (receipt && (!receipt.idempotencyKey || !receipt.securityDomain || !receipt.reviewer))
      )
        throw new MemoryMutationError(422, "invalid_argument", "Invalid review request")
      const fingerprint = digest(namespace, id, ifRevision, policy)
      const outcome = await transact<Approval | MemoryMutationError>({
        namespace,
        id,
        nowMs,
        identity: { keys },
        ...(receipt
          ? {
              receiptKey: digest(
                "approve",
                receipt.securityDomain,
                receipt.reviewer,
                receipt.idempotencyKey,
              ),
            }
          : {}),
        decide(current, matches, saved) {
          if (saved) {
            const replayed = replay<Approval>(saved, fingerprint, nowMs)
            return {
              result:
                replayed instanceof MemoryMutationError
                  ? replayed
                  : { ...replayed, replayed: true },
            }
          }
          const candidate = requireRecord(current?.record, namespace)
          requireCandidate(candidate)
          if (!current || revision(current, policy) !== ifRevision)
            throw new MemoryMutationError(409, "item_changed", "Memory changed since review")
          const changes = planApproval(candidate, matches, keys, now)
          const { action, approved, superseded } = changes.result
          const result: Approval = {
            item: item(approved),
            action,
            superseded: superseded.map(item),
            removed: action === "deduped" ? [address(candidate)] : [],
            replayed: false,
          }
          return {
            ...changes,
            result,
            ...(receipt
              ? {
                  receipt: {
                    fingerprint,
                    expiresAt: nowMs + retention,
                    snapshot: JSON.stringify(result),
                  },
                }
              : {}),
          }
        },
      })
      if (outcome instanceof MemoryMutationError) throw outcome
      return outcome
    },
    /** Admit one logical candidate write. Never replace a historical, active or
     * unrelated record occupying a data-derived base ID. */
    async propose(input: MemoryRecord, operationId: string, ifMatch?: string) {
      requireCandidate(input)
      const { id, namespace } = input
      const nowMs = Date.parse(input.updatedAt)
      if (!operationId || !Number.isFinite(nowMs))
        throw new MemoryMutationError(422, "invalid_argument", "Invalid proposal")
      const { createdAt: _created, updatedAt: _updated, ...logical } = input
      const fingerprint = digest(logical, policy, ifMatch)
      const outcome = await transact<Proposal | MemoryMutationError>({
        nowMs,
        namespace,
        id,
        identity: { keys, proposal: input },
        receiptKey: digest("candidate", namespace, operationId),
        decide(current, matches, saved, normalized, locked) {
          if (saved) return { result: replay<Proposal>(saved, fingerprint, nowMs) }
          if (!normalized) throw new Error("Missing proposal")
          checkMatch(current, namespace, policy, ifMatch)
          const existing = current?.record
          const same =
            existing &&
            existing.namespace === namespace &&
            existing.kind === input.kind &&
            JSON.stringify(existing.data) === JSON.stringify(normalized.data)
          const semantic = writePolicyFor(input.kind).mode === "reconcile"
          const active = semantic ? uniqueActive(matches) : undefined
          const already = active && JSON.stringify(active.data) === JSON.stringify(normalized.data)
          const edit =
            same &&
            existing?.status === "candidate" &&
            (semantic || (ifMatch !== undefined && ifMatch !== "*"))
          if (ifMatch !== undefined && !edit)
            throw new MemoryMutationError(
              412,
              "precondition_failed",
              "Only the inspected candidate may be edited",
            )
          if (ifMatch !== undefined && already)
            throw new MemoryMutationError(409, "not_candidate", "Matching memory is already active")
          const record = already
            ? active
            : existing && !edit
              ? { ...input, id: globalThis.crypto.randomUUID() }
              : input
          const action = already ? "already_active" : "candidate"
          // Transactional writes preserve the locked vector only when the
          // edited text is unchanged. Legacy candidate inserts cannot do this.
          const conditionalEdit = edit && ifMatch !== undefined
          if (conditionalEdit && !locked?.has(id)) throw new Error("Missing locked candidate")
          return {
            result: { record, action },
            ...(already ? {} : conditionalEdit ? { writes: [{ record }] } : { candidate: record }),
            receipt: {
              fingerprint,
              expiresAt: nowMs + retention,
              snapshot: JSON.stringify({ record, action }),
            },
          }
        },
      })
      if (outcome instanceof MemoryMutationError) throw outcome
      return outcome
    },
  }
}
