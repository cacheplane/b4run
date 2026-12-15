import type { RuntimeInboxRecord } from "@b4run/sdk/agent-protocol"
import { RECEIPT_WINDOW_MS } from "@b4run/sdk/internal/runtime-identity"
import type { Access, RecordSpec } from "./transaction.js"
export const inboxSpec: RecordSpec<RuntimeInboxRecord> = {
  table: "inbox",
  fields(row, access) {
    access.reference("runs", row.runId)
    return { id: row.entryId, ownerRunId: row.runId, namespace: row.namespace, status: row.status }
  },
}

/** The quota covers accepted deliveries across all live generations. */
export async function reserveWebhook(
  access: Access,
  record: RuntimeInboxRecord,
  maxPending: number,
) {
  access.check()
  if (
    record.kind !== "webhook" ||
    record.status !== "accepted" ||
    !Number.isSafeInteger(maxPending) ||
    maxPending < 1
  )
    return false
  const { threadId, generation } = access.scope
  access.reference("runs", record.runId)
  access.reference("inbox", record.entryId)
  return (
    access.db
      .prepare(
        `INSERT INTO inbox(id,thread_id,generation,owner_run_id,namespace,status,payload)
     SELECT ?,?,?,?,?,'accepted',?
     WHERE (SELECT count(*) FROM inbox WHERE status='accepted' AND json_extract(payload,'$.kind')='webhook') < ?`,
      )
      .run(
        record.entryId,
        threadId,
        generation,
        record.runId,
        JSON.stringify(record.namespace),
        JSON.stringify(record),
        maxPending,
      ).changes === 1
  )
}

export const withoutWebhook =
  "json_remove(payload,'$.metadata.webhook','$.result.run.metadata.b4.webhook')"

export function expireWebhooks(access: Access, now: string) {
  access.check()
  const { threadId, generation } = access.scope
  const cutoff = new Date(Date.parse(now) - RECEIPT_WINDOW_MS).toISOString()
  const due = access.db
    .prepare(
      `DELETE FROM inbox WHERE id IN (
       SELECT i.id FROM inbox i JOIN runs r
       ON r.thread_id=i.thread_id AND r.generation=i.generation AND r.id=i.owner_run_id
       WHERE i.thread_id=? AND i.generation=? AND i.status<>'accepted'
         AND json_extract(i.payload,'$.kind')='webhook' AND json_extract(r.payload,'$.metadata.settledAt')<=?
       LIMIT 64
     ) RETURNING owner_run_id`,
    )
    .all(threadId, generation, cutoff)
  for (const row of due) {
    access.db
      .prepare(
        `UPDATE runs SET payload=${withoutWebhook} WHERE thread_id=? AND generation=? AND id=?`,
      )
      .run(threadId, generation, String(row.owner_run_id))
  }
}
