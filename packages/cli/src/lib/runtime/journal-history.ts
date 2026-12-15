import type {
  RuntimeJournalRecord,
  RuntimeSnapshot,
  RuntimeTransaction,
} from "@b4run/sdk/agent-protocol"
import { ProtocolError } from "../dev/protocol/errors.js"

type Watermark = Pick<RuntimeSnapshot, "throughSeq" | "compactedThroughSeq" | "missingThroughSeq">

/** Only history readers may substitute materialized records for replay.
 * Inside the compacted prefix, gaps represent discarded non-display facts.
 * Beyond it, every sequence through the requested cut must still exist. */
export async function historyPage(
  tx: RuntimeTransaction,
  { throughSeq, compactedThroughSeq = 0, missingThroughSeq = 0 }: Watermark,
  after: number,
  limit: number,
): Promise<readonly RuntimeJournalRecord[]> {
  if (after >= throughSeq) return []
  if (after < missingThroughSeq) throw new ProtocolError("history_expired")
  const size = Math.min(limit, throughSeq - after)
  const page =
    tx.journal.readHistory || after < compactedThroughSeq
      ? await tx.journal.readHistory?.(after, size)
      : await tx.journal.read(after, size)
  if (!page || (!page.length && throughSeq > compactedThroughSeq))
    throw new ProtocolError("history_expired")
  let cursor = after
  for (const { seq } of page) {
    if (
      !Number.isSafeInteger(seq) ||
      seq <= cursor ||
      seq - 1 > Math.max(cursor, compactedThroughSeq)
    )
      throw new ProtocolError("history_expired")
    cursor = seq
  }
  // Sparse pages may cross a signed cursor's frozen boundary.
  return cursor > throughSeq ? page.filter((record) => record.seq <= throughSeq) : page
}

/** Fully compacted Threads can still hydrate and tail from their current H. */
export async function oldestReplaySeq(tx: RuntimeTransaction, cut: Watermark) {
  if (cut.compactedThroughSeq === undefined)
    return (await tx.journal.read(0, 1))[0]?.seq ?? cut.throughSeq
  return cut.compactedThroughSeq < cut.throughSeq ? cut.compactedThroughSeq + 1 : cut.throughSeq
}
