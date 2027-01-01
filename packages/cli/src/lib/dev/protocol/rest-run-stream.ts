import type {
  AspMessagesData,
  RuntimeJournalRecord,
  RuntimeRunRecord,
  RunWaitResponse,
} from "@b4run/sdk/agent-protocol"
import { parseAccept } from "hono/utils/accept"
import type { AdmissionResult } from "../../runtime/admission.js"
import { historyPage } from "../../runtime/journal-history.js"
import { defaultProtocolLimits, type ProtocolLimits } from "../../runtime/protocol-limits.js"
import { runtimeStorageRegistration } from "../../runtime/storage-host.js"
import { ProtocolError, protocolRestError } from "./errors.js"
import { fromAspMessageRole, toPublicMessage } from "./messages.js"
import { frameEncoder } from "./rest-frame.js"
import type { ProtocolRunService } from "./routes-runs.js"
import { publicRun, withRun } from "./run-access.js"

const encoder = new TextEncoder()

const sse = "text/event-stream; charset=utf-8"
const json = "application/json; charset=utf-8"

// Specific exclusions override wildcards. Equal preferences keep the first
// client choice, with SSE first for an omitted header or a shared wildcard.
function observerMedia(accept: string) {
  const ranges = parseAccept(accept.toLowerCase())
  function preference(type: string, family: string) {
    let best = { specificity: -1, quality: 0, index: Infinity }
    for (const [index, range] of ranges.entries()) {
      const specificity =
        range.type === type ? 2 : range.type === family ? 1 : range.type === "*/*" ? 0 : -1
      if (specificity < 0) continue
      const { q, charset, ...unsupported } = range.params
      if (Object.keys(unsupported).length || (charset && charset !== "utf-8")) continue
      const rank = 2 * specificity + (charset ? 1 : 0)
      if (rank > best.specificity) best = { specificity: rank, quality: range.q, index }
    }
    return best
  }
  const events = preference("text/event-stream", "text/*")
  const array = preference("application/json", "application/*")
  if (!events.quality && !array.quality) return undefined
  if (events.quality !== array.quality) return events.quality > array.quality ? sse : json
  if (events.specificity !== array.specificity)
    return events.specificity > array.specificity ? sse : json
  return events.index <= array.index ? sse : json
}

function nextPoll(signal: AbortSignal, interval = 100) {
  signal.throwIfAborted()
  return new Promise<void>((resolve) => {
    const timer = setTimeout(finish, interval)
    function finish() {
      clearTimeout(timer)
      signal.removeEventListener("abort", finish)
      resolve()
    }
    signal.addEventListener("abort", finish, { once: true })
  })
}

function result(row: RuntimeRunRecord): RunWaitResponse {
  if (!row.result) throw new ProtocolError("result_expired")
  return { ...row.result, run: publicRun(row) }
}

export async function waitForRun(service: ProtocolRunService, request: Request, runId: string) {
  const signal = service.shutdown
    ? AbortSignal.any([request.signal, service.shutdown])
    : request.signal
  while (true) {
    if (service.shutdown?.aborted) throw new ProtocolError("storage_unavailable")
    request.signal.throwIfAborted()
    const settled = await withRun(service, request, runId, "run.wait", async ({ row, live }) => {
      if (row.metadata.phase !== "settled") return
      // The terminal fact can commit before this invocation releases its
      // execution fence. Wait for its required writes, never a successor.
      if (live?.thread.currentRunId === runId && !row.unwoundAt && (await live.tx.executionOwner()))
        return
      return result(row)
    })
    if (settled) return settled
    if (!signal.aborted) await nextPoll(signal)
  }
}

interface OpenMessage {
  id: string
  role: string
  content: Record<string, unknown>[]
  size: number
}

/** Accumulate pinned ASP block events by namespace and node. Every public
 * replacement carries the complete current message and its stable ID. */
function messageProjection(
  frame: ReturnType<typeof frameEncoder>,
  viewer: ProtocolLimits["viewer"],
) {
  const open = new Map<string, OpenMessage>()
  let bytes = 0
  return (key: string, data: AspMessagesData, eventId: string) => {
    if (data.event === "message-start") {
      if (open.has(key) || open.size >= viewer.events) throw new ProtocolError("capacity_exceeded")
      open.set(key, { id: data.id, role: fromAspMessageRole(data.role), content: [], size: 0 })
    }
    const message = open.get(key)
    if (!message) throw new ProtocolError("resync_required")
    if (data.event === "error" || data.event === "message-finish") {
      bytes -= message.size
      open.delete(key)
      return
    }
    if (data.event === "content-block-start" || data.event === "content-block-finish") {
      if (data.index > message.content.length) throw new ProtocolError("resync_required")
      message.content[data.index] = { ...data.content }
    } else if (data.event === "content-block-delta") {
      const block = message.content[data.index]
      if (!block) throw new ProtocolError("resync_required")
      const delta = data.delta
      switch (delta.type) {
        case "text-delta":
          block.text = (block.text ?? "") + delta.text
          break
        case "reasoning-delta":
          block.reasoning = (block.reasoning ?? "") + delta.reasoning
          break
        case "tool-call-delta":
          block.args = (block.args ?? "") + delta.args
          break
        case "data-delta":
          block.base64 = (block.base64 ?? "") + delta.data
          break
        case "block-delta":
          message.content[data.index] = { ...block, ...delta.fields }
          break
      }
    }
    const { id, role, content } = message
    const next = frame("messages", { id, role, content }, eventId)
    bytes += next.length - message.size
    message.size = next.length
    if (bytes > viewer.bytes) throw new ProtocolError("capacity_exceeded")
    return next
  }
}

function project(
  record: RuntimeJournalRecord,
  modes: ReadonlySet<string>,
  messages: ReturnType<typeof messageProjection>,
  frame: ReturnType<typeof frameEncoder>,
) {
  const { event, eventId, namespace } = record
  if (event.method === "messages" && modes.has("messages"))
    return messages(JSON.stringify([namespace, event.params.node]), event.params.data, eventId)
  if (event.method === "values" && modes.has("values"))
    return frame("values", event.params.data, eventId)
  if (event.method === "updates" && modes.has("updates")) {
    const { node, values } = event.params.data
    return frame("updates", { namespace, node, values }, eventId)
  }
  if (event.method === "tools" && modes.has("custom")) {
    const tool = event.params.data
    if (
      (tool.event === "tool-finished" || tool.event === "tool-error") &&
      typeof tool.toolName === "string"
    )
      return frame(
        "custom",
        {
          namespace,
          name: "tool_result",
          payload: {
            id: tool.toolCallId,
            name: tool.toolName,
            ...(tool.event === "tool-error"
              ? { output: tool.message, status: "error" }
              : { output: tool.output }),
          },
        },
        eventId,
      )
  }
  if (event.method !== "custom") return
  const { name, payload } = event.params.data
  if (name === "b4.activity" && modes.has("messages")) {
    if (
      payload &&
      typeof payload === "object" &&
      "type" in payload &&
      payload.type === "message" &&
      "payload" in payload
    )
      return frame("messages", toPublicMessage(payload.payload), eventId)
  }
  if (modes.has("custom") && !name?.startsWith("b4."))
    return frame("custom", { namespace, name, payload }, eventId)
}

/** GET captures H and the Run in one authorized cut. POST tails from the
 * owning admission instead. The journal, never a process-local subscriber
 * map, bridges the gap between that first cut and subsequent reads. */
export async function restRunStream(
  service: ProtocolRunService,
  request: Request,
  runId: string,
  creation?: AdmissionResult,
): Promise<Response> {
  const limits = service.protocolLimits ?? defaultProtocolLimits
  const accept = request.headers.get("accept") ?? "*/*"
  // Only GET negotiates. POST owns execution and always streams SSE.
  const media = creation ? sse : observerMedia(accept)
  const frame = frameEncoder(limits, media === json)
  // A page stays live across a yield. Never retain a second unbounded event
  // while the receiver is stalled, even when it advertises many event slots.
  const pageSize = 1
  // History is consumed privately, before we yield another frame. Amortize
  // discovery, authorization and the full snapshot over a bounded slice.
  const historySize = 32
  const cancelled = new AbortController()
  const signal = AbortSignal.any([
    request.signal,
    cancelled.signal,
    ...(service.shutdown ? [service.shutdown] : []),
  ])
  const owner = creation
    ? await service.execution.bindRestCreation(
        creation,
        AbortSignal.any([request.signal, cancelled.signal]),
      )
    : undefined
  // An HTTP disconnect can happen before the initial read or between pulls.
  // Ensure asynchronous control failure never becomes an unhandled rejection.
  void owner?.closed.catch(() => {})
  const failure = (error: unknown) => {
    const body = protocolRestError(error)
    return creation && body.code === "resync_required"
      ? { ...body, metadata: { b4: { ...creation.responseMeta.b4, runId } } }
      : body
  }
  const read = (after?: number, warmThrough?: number) =>
    withRun(service, request, runId, "run.stream", async ({ row, live }) => {
      if (!live) {
        if (after === undefined) return { row, events: [], through: 0, more: false }
        const temporary = runtimeStorageRegistration(service.storage).temporary
        if (!temporary?.readJournal || !row.run.thread_id)
          throw new ProtocolError("resync_required")
        const events = await temporary.readJournal({
          threadId: row.run.thread_id,
          generation: row.metadata.generation,
          runId,
          afterSeq: after,
          limit: pageSize,
        })
        if (events === null) throw new ProtocolError("resync_required")
        if (!events) throw new ProtocolError("not_found")
        return {
          row,
          events,
          through: events.at(-1)?.seq ?? after,
          more: events.length === pageSize,
        }
      }
      const snapshot = await live.tx.snapshot()
      const through = snapshot.throughSeq
      if (after === undefined) return { row, events: [], through, more: false }
      if (warmThrough !== undefined) {
        const events = await historyPage(
          live.tx,
          { ...snapshot, throughSeq: warmThrough },
          after,
          historySize,
        )
        return { row, events, through, more: false }
      }
      const events = await live.tx.journal.read(after, pageSize)
      if (
        (!events.length && after < through) ||
        events.some((entry, index) => entry.seq !== after + index + 1)
      )
        throw new ProtocolError("resync_required")
      return { row, events, through, more: false }
    })
  let first: Awaited<ReturnType<typeof read>>
  const start = creation?.streamStartSeq
  try {
    if (creation && !start) throw new ProtocolError("storage_unavailable")
    if (creation && !service.backgroundRuns) await service.wakeExecution?.(creation)
    first = await read(start === undefined ? undefined : start - 1)
  } catch (error) {
    if (creation && error instanceof ProtocolError && error.code === "resync_required") {
      owner?.dispose()
      return Response.json(failure(error), {
        status: error.status,
        headers: { "cache-control": "no-store" },
      })
    }
    cancelled.abort()
    throw error
  }
  // Perform normal authorization and resource lookup before returning 406.
  if (!media) return new Response(null, { status: 406, headers: { vary: "Accept" } })
  async function* frames(cut: typeof first) {
    const through = cut.through
    const initiallySettled = cut.row.metadata.phase === "settled"
    const run = publicRun(cut.row)
    const modes = new Set<string>(
      typeof run.stream_mode === "string" ? [run.stream_mode] : (run.stream_mode ?? ["values"]),
    )
    yield frame("metadata", { run })
    const messages = messageProjection(frame, limits.viewer)
    // A mid-message join needs the earlier blocks for the next complete
    // replacement. Reduce them privately without replaying any earlier frame.
    const warm = !creation && modes.has("messages") && !initiallySettled
    if (warm) {
      let cursor = 0
      while (cursor < through) {
        signal.throwIfAborted()
        const { events } = await read(cursor, through)
        const last = events.at(-1)
        if (!last) break
        for (const entry of events) {
          signal.throwIfAborted()
          if (entry.seq > through) break
          if (entry.ownerRunId === runId && entry.event.method === "messages")
            project(entry, modes, messages, frame)
        }
        cursor = last.seq
        // Synchronous storage can otherwise starve the execution lease,
        // heartbeats and Stop while a late subscriber catches up.
        if (cursor < through) await nextPoll(signal, 0)
      }
    }
    let after = start === undefined ? through : start - 1
    if (warm) cut = await read(after)
    let lastSent = Date.now()
    let backlog = 0
    const heartbeat = service.apSseHeartbeatIntervalMs ?? 15_000
    let valuesSeen = false
    while (!signal.aborted) {
      for (const entry of cut.events) {
        after = entry.seq
        if (entry.ownerRunId !== runId) continue
        const bytes = project(entry, modes, messages, frame)
        if (!bytes) continue
        if (entry.event.method === "values") valuesSeen = true
        yield bytes
        lastSent = Date.now()
      }
      if (!cut.more && after >= cut.through) {
        if (cut.row.metadata.phase === "settled") {
          const end = result(cut.row)
          // Non-streaming adapters may only commit their final state. A
          // settled GET still emits only metadata and end.
          if (!valuesSeen && modes.has("values") && end.values && (creation || !initiallySettled))
            yield frame("values", end.values)
          yield frame("end", end)
          return
        }
        if (Date.now() - lastSent >= heartbeat) {
          yield encoder.encode(media === json ? " " : ": ping\n\n")
          lastSent = Date.now()
        }
        backlog = 0
        await nextPoll(signal, Math.min(heartbeat, 100))
      } else if (!cut.events.length) throw new ProtocolError("resync_required")
      else if (++backlog >= 16) {
        await nextPoll(signal, 0)
        backlog = 0
      }
      signal.throwIfAborted()
      cut = await read(after)
    }
  }
  const iterator = frames(first)
  // Pull one frame at a time. Slow readers cannot accumulate a second
  // unbounded in-memory queue or block the execution owner.
  const body = new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        try {
          const next = await iterator.next()
          if (cancelled.signal.aborted) return
          if (next.done || signal.aborted) {
            owner?.dispose()
            controller.close()
          } else controller.enqueue(next.value)
        } catch (error) {
          if (signal.aborted) {
            owner?.dispose()
            if (!cancelled.signal.aborted) controller.close()
            return
          }
          if (error instanceof ProtocolError && error.code === "resync_required") owner?.dispose()
          else cancelled.abort()
          try {
            controller.enqueue(frame("error", failure(error)))
          } catch {
            // A very small buffer may not even fit the control error.
            controller.error(error)
            return
          }
          controller.close()
        }
      },
      async cancel() {
        cancelled.abort()
        await iterator.return(undefined)
        await owner?.closed
      },
    },
    { highWaterMark: 0 },
  )
  return new Response(body, {
    headers: {
      "content-type": media,
      ...(!creation ? { vary: "Accept" } : {}),
      "cache-control": "no-cache, no-transform",
      "x-accel-buffering": "no",
    },
  })
}
