import { randomUUID } from "node:crypto"
import { isDeepStrictEqual } from "node:util"
import { MemoryMutationError, requireTransaction } from "./approval.js"
import { digest } from "./revision.js"
import type { MemoryRecord, MemoryStore } from "./types.js"

function changed(): never {
  throw new MemoryMutationError(409, "item_changed", "Memory batch changed during distillation")
}

/** Capture source generations before inference. The returned function commits
 * the entire result only if the exact input set is still current. */
export async function prepareMemoryBatch(store: MemoryStore, records: readonly MemoryRecord[]) {
  const transact = requireTransaction(store)
  const sources = structuredClone(records)
  const first = sources[0]
  if (!first) throw new MemoryMutationError(422, "invalid_argument", "Empty memory batch")
  const { namespace, id } = first
  const ids = sources.map((r) => r.id)
  // Competing inferences on the same inputs must not both publish. A new
  // pass can run again after a reviewer deletes every reflection watermark.
  const receiptKey = digest("derive", namespace, ids)
  const { versions, baseline } = await transact({
    receiptKey,
    namespace,
    id,
    relatedIds: ids,
    decide(_current, _matches, saved, _proposal, locked) {
      return {
        result: {
          baseline: saved?.snapshot,
          versions: sources.map((source) => {
            const row = locked.get(source.id)
            if (
              source.namespace !== namespace ||
              source.status !== "active" ||
              !row ||
              !isDeepStrictEqual(row.record, source)
            )
              changed()
            return [source.id, row.generation] as const
          }),
        },
      }
    },
  })
  return async (outputs: readonly MemoryRecord[], sourceExpiresAt?: string) => {
    const results = structuredClone(outputs)
    const consolidate = sourceExpiresAt !== undefined
    if (
      !results.length ||
      (consolidate && results.length !== 1) ||
      results.some(
        (r) => r.namespace !== namespace || r.kind !== (consolidate ? "episodic" : "reflection"),
      )
    )
      throw new MemoryMutationError(422, "invalid_argument", "Invalid distillation output")
    const revision = randomUUID()
    await transact<void>({
      namespace,
      id,
      relatedIds: [...ids, ...results.map((r) => r.id)],
      receiptKey,
      decide(_current, _matches, saved, _proposal, locked) {
        if (
          saved?.snapshot !== baseline ||
          versions.some(([key, generation]) => locked.get(key)?.generation !== generation) ||
          results.some((r) => locked.has(r.id))
        )
          changed()
        return {
          result: undefined,
          writes: results.map((record) => ({
            record: consolidate ? { ...record, supersedes: ids } : record,
          })),
          transitions:
            sourceExpiresAt !== undefined
              ? sources.map((source) => ({
                  ...source,
                  status: "superseded" as const,
                  expiresAt: sourceExpiresAt,
                }))
              : [],
          receipt: { fingerprint: receiptKey, expiresAt: null, snapshot: revision },
        }
      },
    })
  }
}
