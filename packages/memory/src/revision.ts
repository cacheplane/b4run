import { createHash } from "node:crypto"
import { MemoryMutationError } from "./approval.js"
import type { MemoryRecord } from "./types.js"

export function digest(...fields: unknown[]) {
  return createHash("sha256").update(JSON.stringify(fields)).digest("base64url")
}

export function revision(current: { record: MemoryRecord; generation: string }, policy: string) {
  const { namespace, id } = current.record
  return `"${digest(namespace, id, current.generation, policy)}"`
}

export function checkMatch(
  current: { record: MemoryRecord; generation: string } | null,
  namespace: string,
  policy: string,
  ifMatch?: string,
) {
  if (
    ifMatch !== undefined &&
    (!current ||
      current.record.namespace !== namespace ||
      (ifMatch !== "*" && revision(current, policy) !== ifMatch))
  ) {
    throw new MemoryMutationError(412, "precondition_failed", "Memory revision no longer matches")
  }
}
