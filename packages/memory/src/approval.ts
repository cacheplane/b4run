import type { MemoryKind, MemoryRecord, MemoryStore, MemoryTransaction } from "./types.js"

export type WritePolicy = { readonly mode: "reconcile" } | { readonly mode: "append" }

/** Per-kind write discipline. Semantic facts reconcile (identity match →
 *  update/supersede); episodic events append (a later episode never
 *  contradicts an earlier one); reflection insights append too — distillation
 *  ACCUMULATES insights, and a later insight never contradicts an earlier one
 *  (superseding stale insights is a future concern). Procedural alone is typed
 *  but not yet wired — throwing beats baking in accidental semantics.
 *  Mirrored inline in packages/core/src/capabilities/built-in/memory.ts
 *  remember (core can't import this package) — keep in sync. */
export function writePolicyFor(kind: MemoryKind): WritePolicy {
  switch (kind) {
    case "semantic":
      return { mode: "reconcile" }
    case "episodic":
    case "reflection":
      return { mode: "append" }
    default:
      throw new Error(
        `memory kind '${kind}' is not yet wired (semantic, episodic and reflection are)`,
      )
  }
}

export type WriteOp =
  | { op: "add" }
  | { op: "update"; targetId: string }
  | { op: "supersede"; targetId: string }
export function identityOf(data: Record<string, unknown>, keys: readonly string[]): string {
  return keys
    .map((k) => JSON.stringify(Object.hasOwn(data, k) ? (data[k] ?? null) : null))
    .join(" ")
}
/** Deterministic write classification (no LLM): ADD if no identity match; UPDATE if identity+data equal; SUPERSEDE if identity matches but data differs. */
export function classifyWrite(
  incoming: MemoryRecord,
  candidates: readonly MemoryRecord[],
  identityKeys: readonly string[],
): WriteOp {
  const incomingId = identityOf(incoming.data, identityKeys)
  const match = candidates.find((c) => identityOf(c.data, identityKeys) === incomingId)
  if (!match) return { op: "add" }
  const same = JSON.stringify(match.data) === JSON.stringify(incoming.data)
  return same ? { op: "update", targetId: match.id } : { op: "supersede", targetId: match.id }
}

export class MemoryMutationError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

export interface ApproveResult {
  readonly approved: MemoryRecord
  readonly action: "activated" | "superseded" | "deduped"
  readonly superseded: readonly MemoryRecord[]
  readonly identityKeys: readonly string[]
}

// Both databases receive managed addresses as UTF-8 TEXT. Reject inputs
// that would be replaced or truncated before comparing the exact address.
function checkAddress(value: string) {
  if (typeof value !== "string" || value.includes("\0") || /[\uD800-\uDFFF]/u.test(value))
    throw new MemoryMutationError(422, "invalid_argument", "Invalid memory address")
}
export function requireTransaction(store: MemoryStore) {
  if (!store.transact)
    throw new MemoryMutationError(503, "storage_unavailable", "Transactional memory is unavailable")
  const transact = store.transact.bind(store)
  return async <T>(request: MemoryTransaction<T>) => {
    checkAddress(request.id)
    for (const key of request.relatedIds ?? []) checkAddress(key)
    checkAddress(request.namespace)
    return transact(request)
  }
}

export function requireRecord(record: MemoryRecord | null | undefined, namespace: string) {
  if (!record || record.namespace !== namespace)
    throw new MemoryMutationError(404, "not_found", "memory not found")
  return record
}

export function uniqueActive(matches: readonly MemoryRecord[]) {
  if (matches.length > 1)
    throw new MemoryMutationError(
      409,
      "memory_invariant_conflict",
      "Multiple active memories share this identity",
    )
  return matches[0]
}

export function requireCandidate(record: MemoryRecord) {
  if (record.status !== "candidate")
    throw new MemoryMutationError(409, "not_candidate", "memory is not a candidate")
  writePolicyFor(record.kind)
}

/** Pure decision over the locked candidate and its complete active identity set. */
export function planApproval(
  candidate: MemoryRecord,
  matches: readonly MemoryRecord[],
  identityKeys: readonly string[],
  now: string,
) {
  requireCandidate(candidate)
  const previous =
    writePolicyFor(candidate.kind).mode === "reconcile" ? uniqueActive(matches) : undefined
  if (previous && classifyWrite(candidate, [previous], identityKeys).op === "update") {
    return {
      result: { approved: previous, action: "deduped", superseded: [], identityKeys },
      remove: candidate.id,
    } as const
  }
  const approved: MemoryRecord = {
    ...candidate,
    status: "active",
    updatedAt: now,
    ...(previous
      ? { supersedes: [...new Set([...(candidate.supersedes ?? []), previous.id])] }
      : {}),
  }
  const superseded: MemoryRecord[] = previous ? [{ ...previous, status: "superseded" }] : []
  const result: ApproveResult = {
    approved,
    action: previous ? "superseded" : "activated",
    superseded,
    identityKeys,
  }
  return { result, transitions: [...superseded, approved] }
}

/** A private snapshot used only between trusted inspection and mutation. */
export interface InspectedMemory {
  readonly record: MemoryRecord
  readonly generation: string
}

export async function inspectMemory(
  store: MemoryStore,
  id: string,
): Promise<InspectedMemory | null> {
  const transact = requireTransaction(store)
  checkAddress(id)
  const hint = await store.get(id)
  if (!hint) return null
  const namespace = hint.namespace
  return transact({
    namespace,
    id,
    decide(current) {
      return { result: current?.record.namespace === namespace ? current : null }
    },
  })
}

function revalidate(current: InspectedMemory | null, inspected: InspectedMemory, id: string) {
  const record = requireRecord(current?.record, inspected.record.namespace)
  if (
    id !== inspected.record.id ||
    record.id !== id ||
    current?.generation !== inspected.generation
  )
    throw new MemoryMutationError(409, "item_changed", "Memory changed since inspection")
  return record
}

export function deleteInspectedMemory(
  store: MemoryStore,
  inspected: InspectedMemory,
  options: { candidateOnly: boolean },
) {
  const { namespace, id } = inspected.record
  return requireTransaction(store)<void>({
    namespace,
    id,
    decide(current) {
      const record = revalidate(current, inspected, id)
      if (options.candidateOnly && record.status !== "candidate")
        throw new MemoryMutationError(409, "not_candidate", "memory is not a candidate")
      return { result: undefined, remove: id }
    },
  })
}

export async function approveWithReconcile(
  store: MemoryStore,
  id: string,
  opts: {
    readonly identityKeys: readonly string[]
    readonly now: string
    readonly inspected?: InspectedMemory
  },
): Promise<ApproveResult> {
  const inspected = opts.inspected ?? (await inspectMemory(store, id))
  if (!inspected) throw new MemoryMutationError(404, "not_found", "memory not found")
  return requireTransaction(store)<ApproveResult>({
    namespace: inspected.record.namespace,
    id,
    identity: { keys: opts.identityKeys },
    decide(current, matches) {
      return planApproval(revalidate(current, inspected, id), matches, opts.identityKeys, opts.now)
    },
  })
}
