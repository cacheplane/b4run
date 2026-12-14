import { isRecord, settledStatus } from "./attach-state.js"
import { createSseFrameParser, type SseFrame } from "./sse-frames.js"
import { renderFrame } from "./tail-render.js"

export interface ConsumeAttachStreamResult {
  readonly outcome: "done" | "detached" | "truncated"
  readonly reason?: string
  readonly retryMs?: number
}

export interface ConsumeAttachStreamOptions {
  readonly body: ReadableStream<Uint8Array>
  readonly write: (text: string) => void
  readonly json?: boolean
  readonly generation: string
  readonly throughSeq: number
  readonly runId: string
}

/** The connection outlives a Run. Stop this observer at the exact selected
 * segment's durable outcome. Filtered sequence gaps and repeated delivery are
 * legal. EOF, an ASP error or a generation change cannot imply success. */
export async function consumeAttachStream(
  options: ConsumeAttachStreamOptions,
): Promise<ConsumeAttachStreamResult> {
  const { body, write, generation, runId, json = false } = options
  const reader = body.getReader()
  const decoder = new TextDecoder("utf-8", { fatal: true })
  const parser = createSseFrameParser()
  let through = options.throughSeq
  let textOpen = false
  const endText = () => {
    if (textOpen) write("\n")
    textOpen = false
  }
  const line = (text: string) => {
    endText()
    write(`${text}\n`)
  }
  let retryMs: number | undefined
  let outcome: ConsumeAttachStreamResult | undefined
  function handle(frame: SseFrame) {
    if (frame.retry !== undefined) retryMs = frame.retry
    if (outcome || (frame.data === undefined && !frame.malformed)) return
    const event = frame.data
    if (isRecord(event) && event.type === "error") {
      const diagnostic =
        isRecord(event.meta) && isRecord(event.meta.b4) ? event.meta.b4.code : undefined
      outcome = {
        outcome: "detached",
        reason: typeof diagnostic === "string" ? diagnostic : "stream_error",
      }
      return
    }
    if (
      frame.event !== "message" ||
      !isRecord(event) ||
      event.type !== "event" ||
      typeof event.method !== "string" ||
      !isRecord(event.params) ||
      !isRecord(event.b4) ||
      event.b4.generation !== generation ||
      event.b4.v !== 1 ||
      typeof event.seq !== "number" ||
      !Number.isSafeInteger(event.seq) ||
      event.seq <= 0 ||
      event.eventId !== `b4e1.${generation}.${event.seq}` ||
      frame.id !== event.eventId
    ) {
      outcome = { outcome: "detached", reason: "resync_required" }
      return
    }
    if (event.seq <= through) return
    through = event.seq
    if (event.b4.runId !== runId) return
    const data = event.params.data
    const terminal =
      event.method === "custom" &&
      isRecord(data) &&
      data.name === "b4.run" &&
      isRecord(data.payload) &&
      data.payload.phase === "settled"
        ? data.payload
        : undefined
    if (terminal && (terminal.runId !== runId || !settledStatus(terminal.status))) {
      outcome = { outcome: "detached", reason: "resync_required" }
      return
    }
    if (json) line(JSON.stringify(frame))
    else {
      const token =
        event.method === "messages" &&
        isRecord(data) &&
        isRecord(data.delta) &&
        data.delta.type === "text-delta"
      for (const text of renderFrame(event.method, data)) {
        if (token) {
          write(text)
          textOpen = true
        } else line(text)
      }
    }
    if (terminal) outcome = { outcome: "done" }
  }
  try {
    while (!outcome) {
      const { done, value } = await reader.read()
      if (done) break
      for (const frame of parser.push(decoder.decode(value, { stream: true }))) handle(frame)
    }
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
    endText()
  }
  const result = outcome ?? { outcome: "truncated" as const }
  return retryMs === undefined ? result : { ...result, retryMs }
}
