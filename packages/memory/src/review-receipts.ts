import { MemoryMutationError } from "./approval.js"
import type { MemoryReceipt } from "./types.js"

export const DEFAULT_RECEIPT_MS = 7 * 24 * 60 * 60 * 1000

export function replay<T>(
  receipt: MemoryReceipt,
  fingerprint: string,
  now: number,
): T | MemoryMutationError {
  if (receipt.fingerprint !== fingerprint)
    throw new MemoryMutationError(409, "idempotency_conflict", "Key was used for another request")
  if (!receipt.snapshot || (receipt.expiresAt !== null && receipt.expiresAt <= now))
    // Return the error as a decision so the backend commits snapshot cleanup.
    return new MemoryMutationError(
      409,
      "receipt_expired",
      "Refetch the current item before reviewing again",
    )
  return JSON.parse(receipt.snapshot) as T
}
