import { sha256Hex } from "@b4run/sdk/pure"
import { MemoryMutationError } from "./approval.js"
import type { MemoryRecord } from "./types.js"

export function digest(...fields: unknown[]) {
  // Encode the digest bytes, preserving existing ETags and durable receipt keys.
  const hex = sha256Hex(JSON.stringify(fields))
  let binary = ""
  for (let i = 0; i < hex.length; i += 2)
    binary += String.fromCharCode(Number.parseInt(hex.slice(i, i + 2), 16))
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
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
