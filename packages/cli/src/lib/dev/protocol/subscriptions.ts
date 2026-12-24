import type {
  AspEvent,
  B4EventStreamRequest,
  B4SnapshotEvent,
  RuntimeJournalRecord,
  RuntimeSnapshot,
  RuntimeTransaction,
} from "@b4run/sdk/agent-protocol"
import { oldestReplaySeq } from "../../runtime/journal-history.js"
import { checkProtocolOutput } from "../../runtime/protocol-limits.js"
import {
  createProtocolThreadReader,
  type ProtocolThreadOptions,
} from "../../runtime/thread-resources.js"
import { ProtocolError } from "./errors.js"
import { canonicalProtocolId, invalid, protocolRecord } from "./metadata.js"
import { parseProtocolRequest } from "./validate.js"

export function parseStreamRequest(value: unknown): B4EventStreamRequest {
  const body = protocolRecord(value)
  // Both transports use exactly the same Channel, prefix and depth grammar.
  const filter = parseProtocolRequest("command", {
    id: 0,
    method: "subscription.subscribe",
    params: body,
  })
  if (filter.method !== "subscription.subscribe") invalid()
  if ("since" in body && (!Number.isSafeInteger(body.since) || Number(body.since) < 0)) invalid()
  if ("b4" in body) {
    const extension = protocolRecord(body.b4)
    if (
      extension.v !== 1 ||
      Object.keys(extension).some((key) => !["v", "generation"].includes(key))
    )
      invalid()
    canonicalProtocolId(extension.generation)
  }
  return filter.params as B4EventStreamRequest
}

export function matchesStream(filter: B4EventStreamRequest, event: AspEvent): boolean {
  const ns = event.params.namespace
  if (
    !(filter.namespaces ?? [[]]).some(
      (prefix) =>
        prefix.length <= ns.length &&
        (filter.depth === undefined || ns.length - prefix.length <= filter.depth) &&
        prefix.every((part, index) => ns[index] === part),
    )
  )
    return false
  return filter.channels.some(
    (channel) =>
      channel === event.method ||
      (channel === "input" &&
        (event.method === "input.requested" || event.method === "input.answered")) ||
      (event.method === "custom" &&
        event.params.data.name !== undefined &&
        channel === `custom:${event.params.data.name}`),
  )
}

function resync(snapshot: RuntimeSnapshot, oldestSeq: number): never {
  throw new ProtocolError("resync_required", {
    replay: { generation: snapshot.scope.generation, oldestSeq, latestSeq: snapshot.throughSeq },
  })
}

function checkRecord(row: RuntimeJournalRecord, generation: string) {
  if (
    row.eventId !== `b4e1.${generation}.${row.seq}` ||
    row.event.seq !== row.seq ||
    row.event.eventId !== row.eventId ||
    (row.event.b4 as { generation?: unknown } | undefined)?.generation !== generation
  )
    throw new ProtocolError("storage_unavailable")
}

// Each fact may itself be large. Read one at a time and cap work done
// under the Thread lock. A fresh snapshot can always hydrate the live head.
const maxHydrationLookback = 64

/** Full values facts are replacements. Never mix a later Thread projection
 * into a historical join. Without a retained baseline the peer must resync. */
async function hydration(
  tx: RuntimeTransaction,
  snapshot: RuntimeSnapshot,
  throughSeq: number,
  oldestSeq: number,
  filter: B4EventStreamRequest,
  signal: AbortSignal,
): Promise<B4SnapshotEvent | undefined> {
  const generation = snapshot.scope.generation
  const event: B4SnapshotEvent = {
    type: "event",
    method: "values",
    params: { namespace: [], timestamp: Date.now(), data: {} },
    b4: { v: 1, generation, delivery: "snapshot", throughSeq },
  }
  if (!matchesStream(filter, event)) return
  const current = snapshot.thread?.thread
  if (throughSeq === snapshot.throughSeq && current) {
    return {
      ...event,
      params: {
        ...event.params,
        data: {
          ...current.values,
          ...(current.messages ? { messages: current.messages } : {}),
        },
      },
    }
  }
  if (!throughSeq && oldestSeq <= 1) return event
  const floor = Math.max(1, oldestSeq, throughSeq - maxHydrationLookback + 1)
  for (let seq = throughSeq; seq >= floor; seq--) {
    signal.throwIfAborted()
    const [record] = await tx.journal.read(seq - 1, 1)
    if (!record || record.seq !== seq) resync(snapshot, oldestSeq)
    checkRecord(record, generation)
    if (record.namespace.length) continue
    const fact = record.event
    if (fact.method === "values") return { ...event, params: fact.params }
    if (
      fact.method === "updates" ||
      fact.method === "messages" ||
      (fact.method === "custom" &&
        ["b4.history", "b4.activity"].includes(fact.params.data.name ?? ""))
    )
      break
  }
  resync(snapshot, oldestSeq)
}

/** A durable cursor, not a registration in a local publisher. Every pull
 * independently authorizes the contributing routes and reads the next committed
 * fact. Advancing over filtered facts preserves global coordinates. */
export async function openSubscription(
  options: ProtocolThreadOptions,
  request: Request,
  threadId: string,
  filter: B4EventStreamRequest,
  signal: AbortSignal,
  reserveViewer?: () => void,
) {
  // Negotiate per connection, including reconnects. Unsupported or absent
  // preferences retain the discovery baseline for old clients.
  const grammar = request.headers.get("B4-Stream-CDDL")
  const answered = grammar === "0.0.21" || grammar === "0.0.22"
  const read = createProtocolThreadReader(options)
  const initial = await read(request, threadId, "thread.stream", async (tx, snapshot) => {
    signal.throwIfAborted()
    // Authorize the Thread before exposing its capacity. Reserve before replay work.
    reserveViewer?.()
    const generation = snapshot.scope.generation
    const cursor = filter.since ?? snapshot.throughSeq
    const oldestSeq = await oldestReplaySeq(tx, snapshot)
    // A snapshot at the compacted boundary still covers every earlier fact.
    // Verify the next raw fact and any requested values baseline separately.
    const oldestCursor = snapshot.compactedThroughSeq ?? (oldestSeq > 1 ? oldestSeq : 0)
    if (
      (filter.b4 && filter.b4.generation !== generation) ||
      cursor > snapshot.throughSeq ||
      cursor < oldestCursor
    )
      resync(snapshot, oldestSeq)
    if (cursor > 0 && cursor !== snapshot.compactedThroughSeq) {
      const [row] = await tx.journal.read(cursor - 1, 1)
      if (!row || row.seq !== cursor) resync(snapshot, oldestSeq)
      checkRecord(row, generation)
    }
    if (cursor < snapshot.throughSeq && (await tx.journal.read(cursor, 1))[0]?.seq !== cursor + 1)
      resync(snapshot, oldestSeq)
    const baseline = await hydration(tx, snapshot, cursor, oldestSeq, filter, signal)
    if (baseline) checkProtocolOutput(baseline, options.protocolLimits?.snapshotBytes)
    return { generation, cursor, baseline }
  })
  const { generation } = initial
  let cursor = initial.cursor
  return {
    baseline: initial.baseline,
    boundary: initial.cursor,
    async next(
      current = request,
      matches?: (event: AspEvent) => boolean,
    ): Promise<AspEvent | undefined> {
      for (;;) {
        // A ready SQLite journal can keep resolving pulls in microtasks until the
        // entire backlog drains. Let Stop and disconnect I/O run between reads,
        // outside the transaction, including when a filter skips a whole page.
        signal.throwIfAborted()
        await new Promise<void>((resolve) => {
          if (typeof setImmediate === "function") setImmediate(resolve)
          else setTimeout(resolve, 0)
        })
        signal.throwIfAborted()
        const page = await read(current, threadId, "thread.stream", async (tx, snapshot) => {
          if (snapshot.scope.generation !== generation || cursor > snapshot.throughSeq)
            resync(snapshot, await oldestReplaySeq(tx, snapshot))
          // Bound transaction duration even when a filter excludes a long history.
          // Read one fact at a time to avoid buffering unbounded model outputs.
          for (let i = 0; i < 32 && cursor < snapshot.throughSeq; i++) {
            signal.throwIfAborted()
            const [row] = await tx.journal.read(cursor, 1)
            if (!row || row.seq !== cursor + 1)
              resync(snapshot, await oldestReplaySeq(tx, snapshot))
            checkRecord(row, generation)
            cursor = row.seq
            if (!answered && row.event.method === "input.answered") continue
            if (matches ? matches(row.event) : matchesStream(filter, row.event)) {
              checkProtocolOutput(row.event, options.protocolLimits?.eventBytes)
              return { event: row.event }
            }
          }
          return { more: cursor < snapshot.throughSeq }
        })
        if ("event" in page) return page.event
        // Give a bidirectional socket a chance to process queued commands and
        // refresh credentials between pages of non-matching events.
        if (!page.more || matches) return
      }
    },
  }
}
