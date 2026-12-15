import type { RuntimeInboxRecord } from "@b4run/sdk/agent-protocol"
import { runtimeFields } from "./runtime-fields.js"
import type { Access, RecordSpec } from "./transaction.js"
export const inboxSpec: RecordSpec<RuntimeInboxRecord> = {
  table: "inbox",
  async fields(row, access) {
    await access.reference("runs", row.runId)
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
  await access.reference("runs", record.runId)
  await access.reference("inbox", record.entryId)
  // Serialize admissions across Thread locks on this schema/prefix's own marker.
  // A separate statement takes a fresh READ COMMITTED snapshot after the wait.
  await access.query("SELECT singleton FROM runtime_installation WHERE singleton=1 FOR UPDATE")
  const inserted = await access.query(
    `INSERT INTO inbox(id,thread_id,generation,owner_run_id,namespace,status,payload)
     SELECT ?,?,?,?,?,'accepted',?
     WHERE (SELECT count(*) FROM inbox WHERE status='accepted' AND ${runtimeFields("payload")}->>'kind'='webhook') < ?
     RETURNING id`,
    [
      record.entryId,
      threadId,
      generation,
      record.runId,
      JSON.stringify(record.namespace),
      JSON.stringify(record),
      maxPending,
    ],
  )
  return inserted.rows.length === 1
}

// Rewrite only the two trusted copies of the summary in the original record.
export function withoutWebhook(payload: string) {
  const record = JSON.parse(payload)
  delete record.metadata.webhook
  delete record.result?.run?.metadata?.b4?.webhook
  return JSON.stringify(record)
}

export async function expireWebhook(
  access: Access,
  row: { id: string; payload: string; runId: string },
) {
  const { threadId, generation } = access.scope
  await access.query("UPDATE runs SET payload=? WHERE thread_id=? AND generation=? AND id=?", [
    withoutWebhook(row.payload),
    threadId,
    generation,
    row.runId,
  ])
  await access.query("DELETE FROM inbox WHERE thread_id=? AND generation=? AND id=?", [
    threadId,
    generation,
    row.id,
  ])
}
