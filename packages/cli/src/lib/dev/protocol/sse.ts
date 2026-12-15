import type { AspErrorResponse, AspEvent } from "@b4run/sdk/agent-protocol"
import { ProtocolError, protocolAspError } from "./errors.js"
import type { openSubscription } from "./subscriptions.js"

function encode(message: AspEvent | AspErrorResponse, bytes: number): Uint8Array {
  const id = message.type === "event" && message.eventId ? `id: ${message.eventId}\n` : ""
  const frame = new TextEncoder().encode(
    `${id}event: message\ndata: ${JSON.stringify(message)}\n\n`,
  )
  if (frame.byteLength > bytes) throw new ProtocolError("capacity_exceeded")
  return frame
}

function delay(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    function done() {
      clearTimeout(timer)
      signal.removeEventListener("abort", done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal.addEventListener("abort", done, { once: true })
    if (signal.aborted) done()
  })
}

/** Zero read-ahead: each requested chunk is at most one bounded event. A
 * downstream stall cannot grow a subscriber queue or block a producer. */
export function subscriptionResponse(options: {
  subscription: Awaited<ReturnType<typeof openSubscription>>
  controller: AbortController
  bytes: number
  heartbeatMs: number
  stallMs: number
}): Response {
  const {
    subscription: { baseline, next },
    controller,
    bytes,
    stallMs,
    heartbeatMs,
  } = options
  const { signal } = controller
  // Flush response headers on idle joins, even with no values subscription.
  let first = baseline
    ? encode(baseline, bytes)
    : bytes >= 8
      ? new TextEncoder().encode(": ping\n\n")
      : undefined
  let cancelled = false
  let reading: Promise<AspEvent | undefined> | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  function armDeadline() {
    timer = setTimeout(() => controller.abort(new ProtocolError("capacity_exceeded")), stallMs)
  }
  const stream = new ReadableStream<Uint8Array>(
    {
      start(output) {
        const stop = () => {
          clearTimeout(timer)
          first = undefined
          if (cancelled) return
          if (signal.reason instanceof ProtocolError) {
            try {
              output.enqueue(encode(protocolAspError(signal.reason, null), bytes))
            } catch {
              // A clean EOF would conceal the loss of a required event.
              output.error(signal.reason)
              return
            }
          }
          output.close()
        }
        if (signal.aborted) return stop()
        signal.addEventListener("abort", stop, { once: true })
        armDeadline()
      },
      async pull(output) {
        clearTimeout(timer)
        try {
          let frame = first
          first = undefined
          const heartbeat = Date.now() + heartbeatMs
          while (!frame && !signal.aborted) {
            reading = next()
            const event = await reading
            reading = undefined
            if (signal.aborted) return
            if (event) frame = encode(event, bytes)
            else if (Date.now() >= heartbeat) {
              if (bytes < 8) throw new ProtocolError("capacity_exceeded")
              frame = new TextEncoder().encode(": ping\n\n")
            } else await delay(Math.min(200, heartbeat - Date.now()), signal)
          }
          if (!frame || signal.aborted) return
          output.enqueue(frame)
          armDeadline()
        } catch (error) {
          if (!signal.aborted)
            controller.abort(
              error instanceof ProtocolError ? error : new ProtocolError("storage_unavailable"),
            )
        }
      },
      async cancel() {
        cancelled = true
        controller.abort()
        // Closing the stream does not itself await an outstanding pull.
        if (reading) await Promise.allSettled([reading])
      },
    },
    { highWaterMark: 0 },
  )
  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store, no-transform",
      "x-accel-buffering": "no",
    },
  })
}
