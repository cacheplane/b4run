import type { AgentLimitsV1 } from "@b4run/sdk/agent-protocol"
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

// Only local viewer capacity lives here. All data and cursors come from the
// coordinated installation and can be recovered on a different replica.
const viewers = new WeakMap<RuntimeStorageHost, Map<string, number>>()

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
  if (request.signal.aborted || service.shutdown?.aborted)
    throw new ProtocolError("storage_unavailable")
  request.signal.addEventListener("abort", stop, { once: true })
  service.shutdown?.addEventListener("abort", stop, { once: true })
  const active = viewers.get(service.storage) ?? new Map<string, number>()
  viewers.set(service.storage, active)
  let reserved = false
  signal.addEventListener(
    "abort",
    () => {
      request.signal.removeEventListener("abort", stop)
      service.shutdown?.removeEventListener("abort", stop)
      if (!reserved) return
      const remaining = (active.get(threadId) ?? 1) - 1
      if (remaining) active.set(threadId, remaining)
      else active.delete(threadId)
    },
    { once: true },
  )
  try {
    const { bytes, events } = service.viewer ?? { bytes: 4 * 1024 * 1024, events: 1024 }
    const subscription = await openSubscription(service, request, threadId, filter, signal, () => {
      const count = active.get(threadId) ?? 0
      if (count >= (service.apAttachMaxViewers ?? 16) || events < 1 || bytes < 1)
        throw new ProtocolError("capacity_exceeded")
      active.set(threadId, count + 1)
      reserved = true
    })
    signal.throwIfAborted()
    return subscriptionResponse({
      controller,
      subscription,
      bytes,
      heartbeatMs: service.apSseHeartbeatIntervalMs ?? 15_000,
      stallMs: service.observerStallMs ?? 30_000,
    })
  } catch (error) {
    controller.abort()
    throw error
  }
}
