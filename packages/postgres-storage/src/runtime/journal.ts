import type {
  RuntimeJournalRecord,
  RuntimeRunRecord,
  RuntimeTransaction,
} from "@b4run/sdk/agent-protocol"
import {
  journalHistory,
  materializeRuntimeJournalAppend,
  prepareRuntimeJournalAppend,
  type RuntimeJournalStoredOwner,
  replayPage,
  retainReplay,
} from "@b4run/sdk/internal/runtime-identity"
import { type Access, diagnostic } from "./transaction.js"

// Read no caller accessor and bind no arbitrary value into the native driver.
function ownerIdentity(input: unknown): string | null {
  const descriptor =
    input && typeof input === "object"
      ? Object.getOwnPropertyDescriptor(input, "ownerRunId")
      : undefined
  if (
    !descriptor ||
    !("value" in descriptor) ||
    (descriptor.value !== null && (typeof descriptor.value !== "string" || !descriptor.value))
  )
    throw new Error("Invalid runtime journal owner")
  return descriptor.value as string | null
}
function watermark(value: unknown): number {
  if (typeof value !== "string" || !/^(0|[1-9][0-9]*)$/.test(value))
    throw diagnostic("capacity", "Invalid runtime journal sequence")
  const integer = BigInt(value)
  if (integer.toString() !== value || integer > BigInt(Number.MAX_SAFE_INTEGER))
    throw diagnostic("capacity", "Invalid runtime journal sequence")
  return Number(integer)
}
export function makeJournal(access: Access, onAppend: () => void): RuntimeTransaction["journal"] {
  const { scope } = access
  return {
    async append(input) {
      access.check()
      const ownerRunId = ownerIdentity(input)
      await access.reference("runs", ownerRunId)
      let owner: RuntimeJournalStoredOwner | null = null
      if (ownerRunId !== null) {
        const result = await access.query<{ payload: string; turn_id: string | null }>(
          "SELECT payload,turn_id FROM runs WHERE id=? AND thread_id=? AND generation=?",
          [ownerRunId, scope.threadId, scope.generation],
        )
        const native = result.rows[0]
        if (!native || typeof native.turn_id !== "string")
          throw new Error("Runtime journal owner requires a current Run and native turn")
        owner = {
          runId: ownerRunId,
          threadId: scope.threadId,
          generation: scope.generation,
          turnId: native.turn_id,
          record: JSON.parse(native.payload) as RuntimeRunRecord,
        }
      }
      const prepared = prepareRuntimeJournalAppend(input, {
        threadId: scope.threadId,
        generation: scope.generation,
        owner,
      })
      const current = await access.query<{ through_seq: string }>(
        "SELECT through_seq::text AS through_seq FROM scopes WHERE thread_id=? AND generation=?",
        [scope.threadId, scope.generation],
      )
      if (watermark(current.rows[0]?.through_seq) === Number.MAX_SAFE_INTEGER)
        throw diagnostic("capacity", "Runtime journal sequence exhausted")
      try {
        // The native increment serializes awaited concurrent appends. Do not
        // compare against the earlier read: another append may have advanced it.
        const result = await access.query<{ through_seq: string }>(
          "UPDATE scopes SET through_seq=through_seq+1 WHERE thread_id=? AND generation=? AND through_seq>=0 AND through_seq<9007199254740991 RETURNING through_seq::text AS through_seq",
          [scope.threadId, scope.generation],
        )
        const seq = watermark(result.rows[0]?.through_seq)
        const { record, namespaceJson, recordJson } = materializeRuntimeJournalAppend(
          prepared,
          seq,
          Date.parse(access.now()),
        )
        await access.query(
          "INSERT INTO journal(thread_id,generation,id,seq,owner_run_id,namespace,payload) VALUES (?,?,?,?,?,?,?)",
          [
            scope.threadId,
            scope.generation,
            record.eventId,
            seq,
            record.ownerRunId,
            namespaceJson,
            recordJson,
          ],
        )
        await access.query(
          "INSERT INTO projections AS current_projection(thread_id,generation,through_seq,revision,payload) VALUES (?,?,?,COALESCE((SELECT revision FROM threads WHERE thread_id=? AND generation=?),0),?) ON CONFLICT(thread_id,generation) DO UPDATE SET through_seq=excluded.through_seq,revision=excluded.revision WHERE current_projection.through_seq<=excluded.through_seq",
          [
            scope.threadId,
            scope.generation,
            seq,
            scope.threadId,
            scope.generation,
            JSON.stringify({ throughSeq: seq }),
          ],
        )
        onAppend()
        return record
      } catch (error) {
        access.failJournal(error)
        throw error
      }
    },
    async readHistory(afterSeq, limit = Number.MAX_SAFE_INTEGER) {
      access.check()
      validateRange(afterSeq, limit)
      const rows = (
        await access.query<{ payload: string }>(
          "SELECT payload FROM journal WHERE thread_id=? AND generation=? AND seq>? ORDER BY seq LIMIT ?",
          [scope.threadId, scope.generation, afterSeq, limit],
        )
      ).rows
      return rows.map((row) => journalHistory(String(row.payload)))
    },
    async read(afterSeq, limit = Number.MAX_SAFE_INTEGER) {
      access.check()
      validateRange(afterSeq, limit)
      const result = await access.query<{ payload: string }>(
        "SELECT payload FROM journal WHERE thread_id=? AND generation=? AND seq>? AND seq>COALESCE((SELECT (payload::json->>'compactedThroughSeq')::bigint FROM projections WHERE thread_id=? AND generation=?),0) ORDER BY seq LIMIT ?",
        [scope.threadId, scope.generation, afterSeq, scope.threadId, scope.generation, limit],
      )
      return replayPage(
        result.rows.map((row) => JSON.parse(row.payload) as RuntimeJournalRecord),
        access.now(),
      )
    },
  }
}

function validateRange(afterSeq: number, limit: number) {
  if (!Number.isSafeInteger(afterSeq) || afterSeq < 0) throw new Error("Invalid journal watermark")
  if (!Number.isSafeInteger(limit) || limit <= 0) throw new Error("Invalid journal page size")
}
export async function retainJournal(access: Access, now: string) {
  access.check()
  const { threadId, generation } = access.scope
  const projection = (
    await access.query<{ through_seq: string; payload: string }>(
      "SELECT s.through_seq,p.payload FROM scopes s LEFT JOIN projections p USING(thread_id,generation) WHERE s.thread_id=? AND s.generation=? AND s.through_seq>0",
      [threadId, generation],
    )
  ).rows[0]
  if (!projection) return
  const head = Number(projection.through_seq)
  const next = await retainReplay(
    {
      async page(after, limit = 256) {
        access.check()
        const rows = (
          await access.query<{ payload: string }>(
            "SELECT payload FROM journal WHERE thread_id=? AND generation=? AND seq>? ORDER BY seq LIMIT ?",
            [threadId, generation, after, limit],
          )
        ).rows
        return rows.map((row) => String(row.payload))
      },
      async project(batch) {
        // Keep the lease validation and driver round trips per page, not per event.
        const keep = batch.filter((row) => row.history !== undefined)
        const drop = batch.filter((row) => row.history === undefined)
        if (keep.length) {
          const updated = await access.query(
            "UPDATE journal AS j SET payload=p.payload FROM (SELECT unnest(?::bigint[]) AS seq, unnest(?::text[]) AS payload) p WHERE j.thread_id=? AND j.generation=? AND j.seq=p.seq RETURNING j.seq",
            [keep.map((row) => row.seq), keep.map((row) => row.history), threadId, generation],
          )
          if (updated.rows.length !== keep.length) throw new Error("Journal projection changed")
        }
        if (drop.length) {
          const deleted = await access.query(
            "DELETE FROM journal WHERE thread_id=? AND generation=? AND seq=ANY(?::bigint[]) RETURNING seq",
            [threadId, generation, drop.map((row) => row.seq)],
          )
          if (deleted.rows.length !== drop.length) throw new Error("Journal projection changed")
        }
      },
    },
    head,
    String(projection.payload ?? "{}"),
    Date.parse(now),
  )
  if (next === undefined) return
  access.check()
  if (projection.payload === null) {
    await access.query(
      "INSERT INTO projections(thread_id,generation,through_seq,revision,payload) VALUES (?,?,?,COALESCE((SELECT revision FROM threads WHERE thread_id=? AND generation=?),0),?)",
      [threadId, generation, head, threadId, generation, next],
    )
    return
  }
  if (
    (
      await access.query(
        "UPDATE projections SET payload=? WHERE thread_id=? AND generation=? AND through_seq=? RETURNING thread_id",
        [next, threadId, generation, head],
      )
    ).rows.length !== 1
  )
    throw new Error("Journal watermark changed")
}
