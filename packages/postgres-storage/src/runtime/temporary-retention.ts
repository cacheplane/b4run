import {
  expiredRunMarker,
  RECEIPT_WINDOW_MS,
  REPLAY_WINDOW_MS,
  retainedReceipt,
} from "@b4run/sdk/internal/runtime-identity"
import type { SqlClient } from "../sql.js"
import { withoutWebhook } from "./inbox.js"
import { runtimeFields } from "./runtime-fields.js"

type Table = (value: string) => string
export const unresolvedTemporary = (name: Table) => `EXISTS (SELECT 1 FROM ${name("maintenance")} m
  WHERE m.thread_id=r.thread_id AND m.generation=r.generation AND m.status<>'complete')`

/** Claimed rows belong only to finalized generations. Multiple replicas can
 * drain disjoint batches without racing a concurrent explicit Run deletion. */
export async function expireTemporary(client: SqlClient, name: Table, now: string) {
  const time = Date.parse(now)
  const settledBy = new Date(time - RECEIPT_WINDOW_MS).toISOString()
  const gaps = await client.query(
    `WITH gaps AS (
       SELECT s.thread_id,s.generation,j.cursor
       FROM ${name("retained_subjects")} s CROSS JOIN LATERAL (
         SELECT MAX(seq) AS cursor FROM ${name("journal")} j
         WHERE j.thread_id=s.thread_id AND j.generation=s.generation
           AND COALESCE(${runtimeFields("j.payload")}->>'recordedAt',${runtimeFields("j.payload")}#>>'{event,params,timestamp}')::numeric<=$1
       ) j WHERE j.cursor IS NOT NULL LIMIT 32 FOR UPDATE OF s SKIP LOCKED
     ), marked AS (
       UPDATE ${name("retained_subjects")} s SET
         payload=jsonb_set(s.payload::jsonb,'{protectedMetadata,compactedThroughSeq}',to_jsonb(g.cursor))::text
       FROM gaps g WHERE s.thread_id=g.thread_id AND s.generation=g.generation
       RETURNING s.thread_id,s.generation,g.cursor
     ), removed AS (DELETE FROM ${name("journal")} j USING marked m
       WHERE j.thread_id=m.thread_id AND j.generation=m.generation AND j.seq<=m.cursor) SELECT generation FROM marked`,
    [time - REPLAY_WINDOW_MS],
  )
  const receipts = await client.query<{
    id: string
    payload: string
    run: string | null
    retained_at: string
  }>(
    `SELECT r.id,r.payload,u.payload AS run,s.retained_at FROM ${name("receipts")} r
     JOIN ${name("retained_subjects")} s USING(thread_id,generation)
     LEFT JOIN ${name("retained_runs")} u ON u.id=r.owner_run_id AND u.thread_id=r.thread_id AND u.generation=r.generation
     WHERE r.status='accepted' AND NOT ${unresolvedTemporary(name)}
       AND COALESCE(${runtimeFields("u.payload")}#>>'{metadata,settledAt}',s.retained_at)<=$1
       AND COALESCE(${runtimeFields("u.payload")}#>>'{metadata,webhook,state}','')<>'pending'
       AND NOT (r.payload::json#>>'{operation,method}'='input.inject'
         AND r.payload::json#>>'{receipt,disposition}'='accepted')
     LIMIT 64 FOR UPDATE OF r SKIP LOCKED`,
    [settledBy],
  )
  for (const row of receipts.rows) {
    const receipt = JSON.parse(row.payload)
    const spent = retainedReceipt(
      receipt,
      row.run ? JSON.parse(row.run) : undefined,
      now,
      false,
      row.retained_at,
    )
    if (spent !== receipt)
      await client.query(`UPDATE ${name("receipts")} SET status='spent',payload=$1 WHERE id=$2`, [
        JSON.stringify(spent),
        row.id,
      ])
  }
  // Settlement can predate Thread cleanup, so expire the summary independently.
  const deliveries = await client.query<{ id: string; payload: string }>(
    `SELECT id,payload FROM ${name("retained_runs")}
     WHERE ${runtimeFields("payload")}#>>'{metadata,settledAt}'<=$1 AND ${runtimeFields("payload")}#>>'{metadata,webhook,state}' IN ('delivered','failed')
     LIMIT 64 FOR UPDATE SKIP LOCKED`,
    [settledBy],
  )
  for (const row of deliveries.rows) {
    await client.query(`UPDATE ${name("retained_runs")} SET payload=$1 WHERE id=$2`, [
      withoutWebhook(row.payload),
      row.id,
    ])
  }
  const runs = await client.query<{ id: string; payload: string }>(
    `SELECT id,payload FROM ${name("retained_runs")} WHERE retained_until<=$1 AND ${runtimeFields("payload")}->>'expired' IS NULL
     LIMIT 64 FOR UPDATE SKIP LOCKED`,
    [now],
  )
  for (const row of runs.rows) {
    const marker = expiredRunMarker(JSON.parse(row.payload))
    await client.query(`UPDATE ${name("retained_runs")} SET payload=$1 WHERE id=$2`, [
      JSON.stringify(marker),
      row.id,
    ])
  }
  return (
    deliveries.rows.length === 64 ||
    gaps.rows.length === 32 ||
    runs.rows.length === 64 ||
    receipts.rows.length === 64
  )
}
