import type { AgentLimitsV1 } from "@b4run/sdk/agent-protocol"
import { defaultProtocolLimits } from "../../runtime/protocol-limits.js"
import type { RuntimeStorageHost } from "../../runtime/storage-host.js"
import type { ProtocolThreadOptions } from "../../runtime/thread-resources.js"
import { ProtocolError } from "./errors.js"
import { readProtocolBody, requireNoQuery } from "./http.js"
import { canonicalProtocolId } from "./metadata.js"
import { subscriptionResponse } from "./sse.js"
import { openSubscription, parseStreamRequest } from "./subscriptions.js"

export interface ProtocolStreamService extends ProtocolThreadOptions {
  readonly shutdown?: AbortSignal
  readonly viewer?: NonNullable<AgentLimitsV1["viewer"]>
  readonly apAttachMaxViewers?: number
  readonly apSseHeartbeatIntervalMs?: number
  readonly observerStallMs?: number
}

// This registry owns local observers and pending reads only. Event data and
// cursors are recovered from the installation, including on another replica.
interface Observers {
  closing: boolean
  readonly viewers: Map<string, number>
  readonly controllers: Set<AbortController>
  readonly reads: Set<Promise<unknown>>
}
const observers = new WeakMap<RuntimeStorageHost, Observers>()
function observersFor(storage: RuntimeStorageHost): Observers {
  let state = observers.get(storage)
  if (!state) {
    state = { closing: false, viewers: new Map(), controllers: new Set(), reads: new Set() }
    observers.set(storage, state)
  }
  return state
}

/** Abort prevents another pull, but cannot interrupt a transaction which has
 * already checked out a connection. Wait for those reads to release it. */
export async function drainProtocolStreams(storage: RuntimeStorageHost): Promise<void> {
  const state = observersFor(storage)
  state.closing = true
  for (const controller of state.controllers) controller.abort()
  await Promise.allSettled(state.reads)
}

/** One shared budget for SSE viewers and upgraded sockets. Call only after
 * the Thread has been authorized, so saturation cannot reveal its existence. */
export function reserveViewer(
  service: ProtocolStreamService,
  threadId: string,
  signal: AbortSignal,
) {
  signal.throwIfAborted()
  const state = observersFor(service.storage)
  if (state.closing) throw new ProtocolError("storage_unavailable")
  const viewer = service.protocolLimits?.viewer ?? service.viewer ?? defaultProtocolLimits.viewer
  const active = state.viewers
  const count = active.get(threadId) ?? 0
  if (count >= (service.apAttachMaxViewers ?? 16) || viewer.events < 1 || viewer.bytes < 1)
    throw new ProtocolError("capacity_exceeded")
  active.set(threadId, count + 1)
  signal.addEventListener(
    "abort",
    () => {
      const remaining = (active.get(threadId) ?? 1) - 1
      if (remaining) active.set(threadId, remaining)
      else active.delete(threadId)
    },
    { once: true },
  )
}

export async function handleStreamRoutes(
  request: Request,
  url: URL,
  service: ProtocolStreamService,
): Promise<Response | undefined> {
  const match = /^\/threads\/([^/]+)\/stream$/.exec(url.pathname)
  if (!match || request.method !== "POST") return
  requireNoQuery(url)
  const threadId = canonicalProtocolId(match[1])
  const filter = parseStreamRequest(await readProtocolBody(request))
  const controller = new AbortController()
  const { signal } = controller
  const stop = () => controller.abort()
  const state = observersFor(service.storage)
  if (state.closing || request.signal.aborted || service.shutdown?.aborted)
    throw new ProtocolError("storage_unavailable")
  state.controllers.add(controller)
  // Register before calling into middleware or storage, even if that call
  // synchronously initiates shutdown. Reads settle independently of the viewer.
  async function track<T>(operation: () => Promise<T>): Promise<T> {
    signal.throwIfAborted()
    const read = Promise.resolve().then(() => {
      signal.throwIfAborted()
      return operation()
    })
    state.reads.add(read)
    try {
      return await read
    } finally {
      state.reads.delete(read)
    }
  }
  request.signal.addEventListener("abort", stop, { once: true })
  service.shutdown?.addEventListener("abort", stop, { once: true })
  signal.addEventListener(
    "abort",
    () => {
      state.controllers.delete(controller)
      request.signal.removeEventListener("abort", stop)
      service.shutdown?.removeEventListener("abort", stop)
    },
    { once: true },
  )
  try {
    const bytes = (service.protocolLimits?.viewer ?? service.viewer ?? defaultProtocolLimits.viewer)
      .bytes
    const subscription = await track(() =>
      openSubscription(service, request, threadId, filter, signal, () =>
        reserveViewer(service, threadId, signal),
      ),
    )
    signal.throwIfAborted()
    return subscriptionResponse({
      controller,
      subscription: { ...subscription, next: () => track(subscription.next) },
      bytes,
      heartbeatMs: service.apSseHeartbeatIntervalMs ?? 15_000,
      stallMs: service.observerStallMs ?? 30_000,
    })
  } catch (error) {
    controller.abort()
    throw error
  }
}
