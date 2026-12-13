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
  const { subscription, controller, bytes } = options
  const { signal } = controller
  let first = subscription.baseline && encode(subscription.baseline, bytes)
  let cancelled = false
  let timer: ReturnType<typeof setTimeout> | undefined
  function armDeadline() {
    timer = setTimeout(
      () => controller.abort(new ProtocolError("capacity_exceeded")),
      options.stallMs,
    )
  }
  const stream = new ReadableStream<Uint8Array>(
    {
      start(output) {
        const stop = () => {
          clearTimeout(timer)
          if (cancelled) return
          if (signal.reason instanceof ProtocolError) {
            try {
              output.enqueue(encode(protocolAspError(signal.reason, null), bytes))
            } catch {
              // Even a control message may exceed the peer's output budget.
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
          const heartbeat = Date.now() + options.heartbeatMs
          while (!frame && !signal.aborted) {
            const event = await subscription.next()
            if (signal.aborted) return
            if (event) frame = encode(event, bytes)
            else if (Date.now() >= heartbeat) frame = new TextEncoder().encode(": ping\n\n")
            else await delay(Math.min(200, heartbeat - Date.now()), signal)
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
      cancel() {
        cancelled = true
        controller.abort()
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
