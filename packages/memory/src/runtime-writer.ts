import { randomUUID } from "node:crypto"
import {
  MemoryMutationError,
  requireTransaction,
  uniqueActive,
  writePolicyFor,
} from "./approval.js"
import { DEFAULT_RECEIPT_MS, replay } from "./review-receipts.js"
import { digest } from "./revision.js"
import type { MemoryRecord, MemoryStore } from "./types.js"

type Remember = NonNullable<MemoryStore["remember"]>
type Outcome = Awaited<ReturnType<Remember>>
type Prompt = { previous: MemoryRecord; token: string }
type Pending = { prompts: Prompt[] }
type Step = Outcome | MemoryMutationError | { embed: true } | Prompt

/** Implement the structural writer port without importing a database into core.
 * Each pass is a short transaction. Provider and permission calls run between
 * passes. A parked tool replays its original prompt sequence to consume native
 * interrupt answers in order, then checks the protected proposal again. */
export function createMemoryWriter(store: MemoryStore): Remember {
  return async (input, options) => {
    const transact = requireTransaction(store)
    const record = structuredClone(input)
    const { namespace, id, status, updatedAt } = record
    const semantic = writePolicyFor(record.kind).mode === "reconcile"
    const keys = [...options.identityKeys]
    const nowMs = Date.parse(updatedAt)
    if (!Number.isFinite(nowMs) || status === "superseded")
      throw new MemoryMutationError(422, "invalid_argument", "Invalid memory write")
    const operationId = options.operationId ?? randomUUID()
    // Re-entry after a scope change must collide with the original operation.
    const receiptKey = digest("remember", operationId)
    // Generated IDs and times can differ when a parked tool is re-entered.
    const fingerprint = digest(
      namespace,
      keys,
      record.kind,
      record.data,
      record.content,
      record.tags,
      record.confidence,
      record.source,
      status,
      Boolean(options.authorize),
    )
    const receipt = (outcome: Outcome | Pending) => ({
      fingerprint,
      expiresAt: nowMs + DEFAULT_RECEIPT_MS,
      snapshot: JSON.stringify(outcome),
    })
    let embedded = !options.embed
    let embedding: { embedding: Float32Array; embeddingModel: string } | undefined
    let candidateVersion: string | null | undefined
    const answers: string[] = []
    let denial: Outcome | undefined
    for (;;) {
      const step: Step = await transact<Step>({
        namespace,
        id,
        nowMs,
        receiptKey,
        identity: { keys, proposal: record },
        resume: true,
        decide(current, matches, saved, normalized, locked) {
          if (!locked)
            throw new MemoryMutationError(
              503,
              "storage_unavailable",
              "Transactional writer support is required",
            )
          const prior = saved ? replay<Outcome | Pending>(saved, fingerprint, nowMs) : undefined
          if (prior && !("prompts" in prior)) return { result: prior }
          if (denial) return { result: denial, receipt: receipt(denial) }
          const prompts = prior?.prompts ?? []
          const existing = current?.record
          const pending =
            existing?.status === "candidate" && existing.namespace === namespace
              ? (current?.generation ?? null)
              : null
          if (candidateVersion !== undefined && pending !== candidateVersion)
            throw new MemoryMutationError(
              409,
              "item_changed",
              "Pending candidate changed during write",
            )
          candidateVersion = pending
          if (!normalized)
            throw new MemoryMutationError(
              503,
              "storage_unavailable",
              "Missing transactional memory proposal",
            )
          const active = semantic ? uniqueActive(matches) : undefined
          const same = active && JSON.stringify(active.data) === JSON.stringify(normalized.data)
          if (status === "candidate" && same) {
            const result: Outcome = { action: "already_active", id: active.id }
            return { result, receipt: receipt(result) }
          }
          if (!embedded) return { result: { embed: true } }
          const outstanding = prompts[answers.length]
          if (outstanding) return { result: outstanding }
          if (prompts.length && (!active || same))
            throw new MemoryMutationError(
              409,
              "item_changed",
              "The proposed supersession no longer applies",
            )
          if (options.authorize && active && !same && status === "active") {
            const generation = locked.get(active.id)?.generation
            if (!generation)
              throw new MemoryMutationError(503, "storage_unavailable", "Missing active generation")
            const token = digest(fingerprint, active.id, generation, current?.generation)
            if (answers.at(-1) !== token) {
              if (prompts.length >= 8)
                throw new MemoryMutationError(
                  409,
                  "item_changed",
                  "Memory kept changing during approval",
                )
              const prompt = { previous: active, token }
              return { result: prompt, receipt: receipt({ prompts: [...prompts, prompt] }) }
            }
          }
          if (same) {
            const result: Outcome = { action: "updated", id: active.id }
            const updated = {
              ...active,
              updatedAt,
              content: record.content,
              confidence: record.confidence,
              tags: record.tags,
            }
            return {
              result,
              writes: [{ record: updated, ...(embedding ? { embedding } : {}) }],
              receipt: receipt(result),
            }
          }
          const edit =
            semantic &&
            pending &&
            status === "candidate" &&
            existing?.kind === record.kind &&
            JSON.stringify(existing.data) === JSON.stringify(normalized.data)
          const selected = existing && !edit ? randomUUID() : id
          const predecessor = status === "active" ? active : undefined
          const next: MemoryRecord = {
            ...record,
            id: selected,
            ...(edit && existing ? { createdAt: existing.createdAt } : {}),
            ...(predecessor ? { supersedes: [predecessor.id] } : {}),
          }
          const result: Outcome = predecessor
            ? { action: "superseded", id: selected, previousId: predecessor.id }
            : { action: status === "candidate" ? "candidate" : "stored", id: selected }
          return {
            result,
            writes: [{ record: next, ...(embedding ? { embedding } : {}) }],
            transitions: predecessor ? [{ ...predecessor, status: "superseded" }] : [],
            receipt: receipt(result),
          }
        },
      })
      if (step instanceof MemoryMutationError) throw step
      if ("embed" in step) {
        embedding = await options.embed?.()
        embedded = true
        continue
      }
      if ("token" in step) {
        const gate = await options.authorize?.(step.previous, step.token)
        if (!gate?.allowed) {
          denial = {
            action: "denied",
            id: step.previous.id,
            content: step.previous.content,
            reason: gate?.reason ?? "approval unavailable",
          }
          continue
        }
        answers.push(step.token)
        continue
      }
      return step
    }
  }
}
