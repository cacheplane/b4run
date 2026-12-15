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
  const { db, scope } = access
  return {
    async append(input) {
      access.check()
      const ownerRunId = ownerIdentity(input)
      access.reference("runs", ownerRunId)
      let owner: RuntimeJournalStoredOwner | null = null
      if (ownerRunId !== null) {
        const native = db
          .prepare("SELECT payload,turn_id FROM runs WHERE id=? AND thread_id=? AND generation=?")
          .get(ownerRunId, scope.threadId, scope.generation)
        if (!native || typeof native.turn_id !== "string")
          throw new Error("Runtime journal owner requires a current Run and native turn")
        owner = {
          runId: ownerRunId,
          threadId: scope.threadId,
          generation: scope.generation,
          turnId: native.turn_id,
          record: JSON.parse(String(native.payload)) as RuntimeRunRecord,
        }
      }
      const prepared = prepareRuntimeJournalAppend(input, {
        threadId: scope.threadId,
        generation: scope.generation,
        owner,
      })
      const current = db
        .prepare(
          "SELECT CAST(through_seq AS TEXT) AS through_seq,typeof(through_seq) AS native_type FROM scopes WHERE thread_id=? AND generation=?",
        )
        .get(scope.threadId, scope.generation)
      if (current?.native_type !== "integer")
        throw diagnostic("capacity", "Invalid runtime journal sequence")
      const throughSeq = watermark(current.through_seq)
      if (throughSeq === Number.MAX_SAFE_INTEGER)
        throw diagnostic("capacity", "Runtime journal sequence exhausted")
      try {
        const { record, namespaceJson, recordJson } = materializeRuntimeJournalAppend(
          prepared,
          throughSeq + 1,
          Date.parse(access.now()),
        )
        db.prepare("INSERT INTO journal VALUES (?,?,?,?,?,?,?)").run(
          scope.threadId,
          scope.generation,
          record.eventId,
          record.seq,
          record.ownerRunId,
          namespaceJson,
          recordJson,
        )
        db.prepare("UPDATE scopes SET through_seq=? WHERE thread_id=? AND generation=?").run(
          record.seq,
          scope.threadId,
          scope.generation,
        )
        db.prepare(
          "INSERT INTO projections VALUES (?,?,?,COALESCE((SELECT revision FROM threads WHERE thread_id=? AND generation=?),0),?) ON CONFLICT(thread_id,generation) DO UPDATE SET through_seq=excluded.through_seq,revision=excluded.revision",
        ).run(
          scope.threadId,
          scope.generation,
          record.seq,
          scope.threadId,
          scope.generation,
          JSON.stringify({ throughSeq: record.seq }),
        )
        onAppend()
        return record
      } catch (error) {
        // A caught append failure must never allow partial facts to commit.
        access.failJournal(error)
        throw error
      }
    },
    async readHistory(afterSeq, limit = Number.MAX_SAFE_INTEGER) {
      access.check()
      validateRange(afterSeq, limit)
      const rows = db
        .prepare(
          "SELECT payload FROM journal WHERE thread_id=? AND generation=? AND seq>? ORDER BY seq LIMIT ?",
        )
        .all(scope.threadId, scope.generation, afterSeq, limit)
      return rows.map((row) => journalHistory(String(row.payload)))
    },
    async read(afterSeq, limit = Number.MAX_SAFE_INTEGER) {
      access.check()
      validateRange(afterSeq, limit)
      const records = db
        .prepare(
          "SELECT payload FROM journal WHERE thread_id=? AND generation=? AND seq>? AND seq>COALESCE((SELECT json_extract(payload,'$.compactedThroughSeq') FROM projections WHERE thread_id=? AND generation=?),0) ORDER BY seq LIMIT ?",
        )
        .all(scope.threadId, scope.generation, afterSeq, scope.threadId, scope.generation, limit)
        .map((row) => JSON.parse(String(row.payload)) as RuntimeJournalRecord)
      return replayPage(records, access.now())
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
  const projection = access.db
    .prepare(
      "SELECT s.through_seq,p.payload FROM scopes s LEFT JOIN projections p USING(thread_id,generation) WHERE s.thread_id=? AND s.generation=? AND s.through_seq>0",
    )
    .get(threadId, generation)
  if (!projection) return
  const head = Number(projection.through_seq)
  const next = await retainReplay(
    {
      async page(after, limit = 32) {
        access.check()
        const rows = access.db
          .prepare(
            "SELECT payload FROM journal WHERE thread_id=? AND generation=? AND seq>? ORDER BY seq LIMIT ?",
          )
          .all(threadId, generation, after, limit)
        return rows.map((row) => String(row.payload))
      },
      async project(batch) {
        for (const { seq, history } of batch) {
          access.check()
          const changed =
            history === undefined
              ? access.db
                  .prepare("DELETE FROM journal WHERE thread_id=? AND generation=? AND seq=?")
                  .run(threadId, generation, seq).changes
              : access.db
                  .prepare(
                    "UPDATE journal SET payload=? WHERE thread_id=? AND generation=? AND seq=?",
                  )
                  .run(history, threadId, generation, seq).changes
          if (changed !== 1) throw new Error("Journal projection changed")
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
    access.db
      .prepare(
        "INSERT INTO projections(thread_id,generation,through_seq,revision,payload) VALUES (?,?,?,COALESCE((SELECT revision FROM threads WHERE thread_id=? AND generation=?),0),?)",
      )
      .run(threadId, generation, head, threadId, generation, next)
    return
  }
  if (
    access.db
      .prepare(
        "UPDATE projections SET payload=? WHERE thread_id=? AND generation=? AND through_seq=?",
      )
      .run(next, threadId, generation, head).changes !== 1
  )
    throw new Error("Journal watermark changed")
}
