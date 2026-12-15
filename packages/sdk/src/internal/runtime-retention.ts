import type { RuntimeJournalRecord } from "../agent-protocol/storage.js"

export const REPLAY_WINDOW_MS = 86_400_000
export const REPLAY_BYTES = 64 * 1024 * 1024

interface Projection {
  missingThroughSeq?: number
  throughSeq: number
  rawBytes: number
  oldestAt: number | null
  compactedThroughSeq: number
}
interface JournalDriver {
  page(after: number, limit?: number): Promise<readonly string[]>
  project(batch: readonly { seq: number; history: string | undefined }[]): Promise<void>
}

const encoder = new TextEncoder()
function arrival(row: RuntimeJournalRecord) {
  // Older journals predate storage timestamps.
  const at = row.recordedAt ?? row.event.params.timestamp
  if (!Number.isFinite(at)) throw new Error("Invalid runtime journal timestamp")
  return at
}

/** Policy checks can outlast the raw window inside a single transaction.
 * Expose only a contiguous suffix. History reducers use their own reader. */
export function replayPage(rows: RuntimeJournalRecord[], now: string) {
  const cutoff = Date.parse(now) - REPLAY_WINDOW_MS
  if (!Number.isFinite(cutoff)) throw new Error("Invalid retention clock")
  for (let i = rows.length - 1; i >= 0; i--) {
    if (arrival(rows[i]!) <= cutoff) return rows.slice(i + 1)
  }
  return rows
}

// Keep sparse reducer inputs, preserving original sequence boundaries for
// frozen history cursors, rollback and partially streamed messages.
function historyFact(row: RuntimeJournalRecord) {
  const { event, seq, eventId, namespace, ownerRunId } = row
  let data: unknown
  switch (event.method) {
    case "messages":
    case "tools":
      data = event.params.data
      break
    case "checkpoints": {
      const { id, parentId, step, source } = event.params.data
      data = { id, parentId, step, source }
      break
    }
    case "values": {
      const messages = (event.params.data as { messages?: unknown } | null)?.messages
      if (namespace.length || !Array.isArray(messages)) return
      data = { messages }
      break
    }
    case "custom": {
      const { name, payload } = event.params.data
      if (!name || !["b4.history", "b4.activity", "b4.input", "b4.run", "b4.agui"].includes(name))
        return
      data = { name, payload }
      break
    }
    default:
      return
  }
  return JSON.stringify({
    seq,
    eventId,
    namespace,
    ownerRunId,
    method: event.method,
    timestamp: event.params.timestamp,
    node: event.method === "messages" ? event.params.node : undefined,
    b4: event.b4,
    data,
  })
}

export function journalHistory(payload: string): RuntimeJournalRecord {
  const row = JSON.parse(payload)
  if (row.event) return row
  const { seq, eventId, namespace, ownerRunId, method, timestamp, node, b4, data } = row
  return {
    seq,
    eventId,
    namespace,
    ownerRunId,
    event: {
      type: "event",
      seq,
      eventId,
      b4,
      method,
      params: { namespace, timestamp, ...(node !== undefined ? { node } : {}), data },
    },
  }
}

/** Compute the new cut under the native scope lock. Only advance after the
 * recovery replacement succeeds. A writer failure aborts the entire cut. */
export async function compactReplay(
  driver: JournalDriver,
  current: Projection,
  now: number,
): Promise<Projection> {
  if (!Number.isFinite(now)) throw new Error("Invalid retention clock")
  const next = { ...current }
  if (
    next.rawBytes <= REPLAY_BYTES &&
    (next.oldestAt === null || next.oldestAt > now - REPLAY_WINDOW_MS)
  )
    return next
  while (next.compactedThroughSeq < next.throughSeq) {
    // A single append at the byte limit usually displaces only one record.
    const small =
      next.compactedThroughSeq === current.compactedThroughSeq && next.rawBytes > REPLAY_BYTES
    const rows = await driver.page(next.compactedThroughSeq, small ? 2 : undefined)
    if (!rows.length) throw new Error("Missing runtime journal prefix")
    const batch = []
    for (const payload of rows) {
      const row = JSON.parse(payload) as RuntimeJournalRecord
      if (row.seq !== next.compactedThroughSeq + 1)
        throw new Error("Discontinuous runtime journal prefix")
      next.oldestAt = arrival(row)
      if (next.rawBytes <= REPLAY_BYTES && next.oldestAt > now - REPLAY_WINDOW_MS) break
      batch.push({ seq: row.seq, history: historyFact(row) })
      next.rawBytes -= encoder.encode(payload).length
      next.compactedThroughSeq = row.seq
      if (next.rawBytes < 0) throw new Error("Invalid runtime replay accounting")
    }
    if (batch.length) await driver.project(batch)
    if (batch.length < rows.length) return next
  }
  if (next.rawBytes !== 0) throw new Error("Invalid runtime replay accounting")
  next.oldestAt = null
  return next
}

/** The native through_seq advances at append. The payload independently
 * tracks the last accounted row, including upgrades from a placeholder cut. */
export async function retainReplay(
  driver: JournalDriver,
  head: number,
  payload: string,
  now: number,
) {
  const previous = JSON.parse(payload) as Partial<Projection>
  const state: Projection = {
    ...(previous.missingThroughSeq ? { missingThroughSeq: previous.missingThroughSeq } : {}),
    throughSeq: previous.rawBytes === undefined ? 0 : (previous.throughSeq ?? 0),
    rawBytes: previous.rawBytes ?? 0,
    oldestAt: previous.oldestAt ?? null,
    compactedThroughSeq: previous.compactedThroughSeq ?? 0,
  }
  if (
    state.throughSeq === head &&
    state.rawBytes <= REPLAY_BYTES &&
    (state.oldestAt === null || state.oldestAt > now - REPLAY_WINDOW_MS)
  )
    return
  while (state.throughSeq < head) {
    const rows = await driver.page(state.throughSeq)
    if (!rows.length) {
      if (!state.throughSeq && previous.rawBytes === undefined) {
        state.compactedThroughSeq = state.missingThroughSeq = state.throughSeq = head
        break
      }
      throw new Error("Missing runtime journal tail")
    }
    for (const raw of rows) {
      const row = JSON.parse(raw) as RuntimeJournalRecord
      if (!state.throughSeq && previous.rawBytes === undefined && row.seq > 1) {
        // Legacy installations can start partway through a generation. Account
        // the surviving tail, but never claim to have materialized missing history.
        state.throughSeq = state.missingThroughSeq = state.compactedThroughSeq = row.seq - 1
      }
      if (row.seq !== state.throughSeq + 1 || row.seq > head)
        throw new Error("Discontinuous runtime journal tail")
      state.rawBytes += encoder.encode(raw).length
      state.oldestAt ??= arrival(row)
      state.throughSeq = row.seq
    }
  }
  return JSON.stringify(await compactReplay(driver, state, now))
}
