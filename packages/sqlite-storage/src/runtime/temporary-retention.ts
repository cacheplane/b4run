import type { DatabaseSync } from "node:sqlite"
import {
  expiredRunMarker,
  RECEIPT_WINDOW_MS,
  REPLAY_WINDOW_MS,
  retainedReceipt,
} from "@b4run/sdk/internal/runtime-identity"

import { withoutWebhook } from "./inbox.js"

export const unresolvedTemporary = `EXISTS (SELECT 1 FROM maintenance m
  WHERE m.thread_id=r.thread_id AND m.generation=r.generation AND m.status<>'complete')`

/** Only finalized generations participate. Save the gap and discard the raw
 * prefix in the same write as the independent receipt and result changes. */
export function expireTemporary(db: DatabaseSync, now: string) {
  const time = Date.parse(now)
  const settledBy = new Date(time - RECEIPT_WINDOW_MS).toISOString()
  db.exec("BEGIN IMMEDIATE")
  try {
    const gaps = db
      .prepare(
        `SELECT j.thread_id,j.generation,MAX(j.seq) AS cursor FROM journal j
       JOIN retained_subjects s USING(thread_id,generation)
       WHERE COALESCE(json_extract(j.payload,'$.recordedAt'),json_extract(j.payload,'$.event.params.timestamp'))<=?
       GROUP BY j.thread_id,j.generation LIMIT 32`,
      )
      .all(time - REPLAY_WINDOW_MS)
    for (const gap of gaps) {
      db.prepare(
        "UPDATE retained_subjects SET payload=json_set(payload,'$.protectedMetadata.compactedThroughSeq',?) WHERE thread_id=? AND generation=?",
      ).run(Number(gap.cursor), String(gap.thread_id), String(gap.generation))
      db.prepare("DELETE FROM journal WHERE thread_id=? AND generation=? AND seq<=?").run(
        String(gap.thread_id),
        String(gap.generation),
        Number(gap.cursor),
      )
    }

    const receipts = db
      .prepare(
        `SELECT r.id,r.payload,u.payload AS run,s.retained_at FROM receipts r
       JOIN retained_subjects s USING(thread_id,generation)
       LEFT JOIN retained_runs u ON u.id=r.owner_run_id AND u.thread_id=r.thread_id AND u.generation=r.generation
       WHERE r.status='accepted' AND NOT ${unresolvedTemporary}
         AND COALESCE(json_extract(u.payload,'$.metadata.settledAt'),s.retained_at)<=?
         AND COALESCE(json_extract(u.payload,'$.metadata.webhook.state'),'')<>'pending'
         AND NOT (json_extract(r.payload,'$.operation.method')='input.inject'
           AND json_extract(r.payload,'$.receipt.disposition')='accepted')
       LIMIT 64`,
      )
      .all(settledBy)
    for (const row of receipts) {
      const receipt = JSON.parse(String(row.payload))
      const spent = retainedReceipt(
        receipt,
        row.run ? JSON.parse(String(row.run)) : undefined,
        now,
        false,
        String(row.retained_at),
      )
      if (spent !== receipt)
        db.prepare("UPDATE receipts SET status='spent',payload=? WHERE id=?").run(
          JSON.stringify(spent),
          String(row.id),
        )
    }
    // Settlement can predate Thread cleanup, so expire the summary independently.
    const deliveries = db
      .prepare(
        `UPDATE retained_runs SET payload=${withoutWebhook} WHERE id IN (
         SELECT id FROM retained_runs WHERE json_extract(payload,'$.metadata.settledAt')<=?
           AND json_extract(payload,'$.metadata.webhook.state') IN ('delivered','failed') LIMIT 64
       )`,
      )
      .run(settledBy)
    const runs = db
      .prepare(
        "SELECT id,payload FROM retained_runs WHERE retained_until<=? AND json_extract(payload,'$.expired') IS NULL LIMIT 64",
      )
      .all(now)
    for (const row of runs) {
      const marker = expiredRunMarker(JSON.parse(String(row.payload)))
      db.prepare("UPDATE retained_runs SET payload=? WHERE id=?").run(
        JSON.stringify(marker),
        String(row.id),
      )
    }
    db.exec("COMMIT")
    return (
      deliveries.changes === 64 ||
      gaps.length === 32 ||
      runs.length === 64 ||
      receipts.length === 64
    )
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK")
    throw error
  }
}
