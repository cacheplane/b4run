import type {
  AspCommandResponse,
  AspEvent,
  AspSubscribeParams,
  B4Command,
  B4EventStreamRequest,
  B4SnapshotEvent,
} from "@b4run/sdk/agent-protocol"
import { oldestReplaySeq } from "../../runtime/journal-history.js"
import { createProtocolThreadReader } from "../../runtime/thread-resources.js"
import { requestPrincipal, setRequestPrincipal } from "../auth.js"
import { ProtocolError } from "./errors.js"
import { bindProtocolBody } from "./http.js"
import { bindRequestGeneration } from "./request-generation.js"
import { withRun } from "./run-access.js"
import type { ProtocolServices } from "./services.js"
import { matchesStream, openSubscription } from "./subscriptions.js"

type Command = Extract<B4Command, { method: `subscription.${string}` }>
type Descriptor = {
  generation: string
  filter: B4EventStreamRequest
  boundary: number
  issuedAt: number
}
const replayWindow = 86_400_000
const maxFilters = 64
// Keep all the IDs on a socket restorable in one bounded reconnect command.
const maxDescriptorBytes = 768 * 1024

function unknownSubscription(): never {
  throw new ProtocolError("no_such_subscription")
}

// Derive a distinct encryption key per deployment, principal, thread and UTC
// day. The installation key stays with the backend. Re-deriving a prior day's
// key on any replica keeps descriptors valid across rotation and restarts.
function descriptors(service: ProtocolServices, request: Request, threadId: string) {
  const root = service.historyKey
  if (!root) throw new ProtocolError("not_supported")
  const subject = requestPrincipal(request)?.id ?? null
  const key = async (epoch: number) => {
    const domain = JSON.stringify(["b4s1", service.deploymentId, subject, threadId, epoch])
    const material = await crypto.subtle.sign("HMAC", root, new TextEncoder().encode(domain))
    return crypto.subtle.importKey("raw", material, "AES-GCM", false, ["encrypt", "decrypt"])
  }
  return {
    async issue(data: Descriptor) {
      const epoch = Math.floor(data.issuedAt / replayWindow)
      const iv = crypto.getRandomValues(new Uint8Array(12))
      const ciphertext = await crypto.subtle.encrypt(
        { name: "AES-GCM", iv },
        await key(epoch),
        new TextEncoder().encode(JSON.stringify(data)),
      )
      const body = Buffer.concat([iv, new Uint8Array(ciphertext)]).toString("base64url")
      return `b4s1.${epoch}.${body}`
    },
    async restore(id: string): Promise<Descriptor> {
      const match = /^b4s1\.(0|[1-9][0-9]{0,9})\.([A-Za-z0-9_-]+)$/.exec(id)
      if (!match?.[2]) unknownSubscription()
      const bytes = Buffer.from(match[2], "base64url")
      if (bytes.length <= 28 || bytes.toString("base64url") !== match[2]) unknownSubscription()
      try {
        const payload = await crypto.subtle.decrypt(
          { name: "AES-GCM", iv: bytes.subarray(0, 12) },
          await key(Number(match[1])),
          bytes.subarray(12),
        )
        return JSON.parse(new TextDecoder().decode(payload)) as Descriptor
      } catch {
        unknownSubscription()
      }
    },
  }
}

// ASP's subscribe params are extensible. Only the defined filter fields can
// affect the observer. In particular a caller cannot inject an SSE since.
function filterOf({ channels, namespaces, depth }: AspSubscribeParams): B4EventStreamRequest {
  return {
    channels,
    ...(namespaces ? { namespaces } : {}),
    ...(depth === undefined ? {} : { depth }),
  }
}

function fits(filters: Map<string, Descriptor>, id: string) {
  let bytes = id.length
  for (const current of filters.keys()) bytes += current.length
  if (filters.size >= maxFilters || bytes > maxDescriptorBytes)
    throw new ProtocolError("capacity_exceeded")
}

/** A single ordered Thread cursor serves the union of filters. Overlapping
 * subscriptions never duplicate events or advance past each other's frames. */
export function socketSubscriptions(
  service: ProtocolServices,
  initial: Request,
  threadId: string,
  generation: string,
) {
  const read = createProtocolThreadReader(service)
  const codec = descriptors(service, initial, threadId)
  const filters = new Map<string, Descriptor>()
  let cursor: Awaited<ReturnType<typeof openSubscription>> | undefined
  let hydration: B4SnapshotEvent | undefined
  const matchingFilter = (event: AspEvent) => {
    for (const descriptor of filters.values()) {
      if (
        (event.seq === undefined || event.seq > descriptor.boundary) &&
        matchesStream(descriptor.filter, event)
      )
        return descriptor.filter
    }
    return undefined
  }
  const check = async (request: Request, operation: Command["method"] | "thread.stream") =>
    read(request, threadId, operation, async (tx, cut) => {
      if (cut.scope.generation !== generation) throw new ProtocolError("stale_generation")
      if (operation !== "subscription.reconnect") return
      return {
        v: 1,
        code: "resync_required",
        generation,
        oldestSeq: await oldestReplaySeq(tx, cut),
        latestSeq: cut.throughSeq,
      }
    })
  const join = (request: Request, filter: B4EventStreamRequest) =>
    openSubscription(
      service,
      request,
      threadId,
      { ...filter, b4: { v: 1, generation } },
      initial.signal,
    )
  return {
    check,
    get active() {
      return filters.size > 0
    },
    async next(request: Request, commandRequest: () => Promise<Request>) {
      const event = await cursor?.next(request, (fact) => !!matchingFilter(fact))
      if (!event) return
      // The Thread may have acquired new contributors since the initial
      // subscribe. Check this filter under the current command identity.
      const filter = matchingFilter(event)
      if (!filter) throw new ProtocolError("permission_denied")
      const current = await commandRequest()
      bindProtocolBody(current, { id: 0, method: "subscription.subscribe", params: filter })
      await check(current, "subscription.subscribe")
      return event
    },
    baseline() {
      const value = hydration
      hydration = undefined
      return value
    },
    async command(request: Request, command: Command): Promise<AspCommandResponse> {
      const { id, method, params } = command
      const bounds = await check(request, method)
      if (method === "subscription.unsubscribe") {
        if (!filters.delete(params.subscriptionId)) unknownSubscription()
        if (!filters.size) cursor = undefined
        return { type: "success", id, result: {} }
      }
      if (method === "subscription.subscribe") {
        const filter = filterOf(params)
        const live = await join(request, filter)
        const descriptor = { filter, generation, boundary: live.boundary, issuedAt: Date.now() }
        const subscriptionId = await codec.issue(descriptor)
        fits(filters, subscriptionId)
        filters.set(subscriptionId, descriptor)
        cursor ??= live
        hydration = live.baseline
        return { type: "success", id, result: { subscriptionId } }
      }
      // Reconnect is atomic: authorize all the requested filters and the
      // correlated Run before installing any of them on a fresh connection.
      if (filters.size) throw new ProtocolError("invalid_argument")
      const { runId, lastEventId, subscriptions = [] } = params
      const resync = (details = bounds): AspCommandResponse => ({
        type: "success",
        id,
        result: { restored: false },
        meta: { b4: details },
      })
      const restored = new Map<string, Descriptor>()
      let baseline: B4EventStreamRequest | undefined
      for (const subscriptionId of subscriptions) {
        if (restored.has(subscriptionId)) throw new ProtocolError("invalid_argument")
        fits(restored, subscriptionId)
        const descriptor = await codec.restore(subscriptionId)
        if (
          descriptor.generation !== generation ||
          Date.now() - descriptor.issuedAt >= replayWindow
        )
          return resync()
        // Middleware must see the decoded filter it is authorizing.
        request.signal.throwIfAborted()
        const restoredRequest = new Request(request)
        setRequestPrincipal(restoredRequest, requestPrincipal(request))
        bindRequestGeneration(restoredRequest, { threadId, generation })
        bindProtocolBody(restoredRequest, {
          id,
          method: "subscription.subscribe",
          params: descriptor.filter,
        })
        await check(restoredRequest, "subscription.subscribe")
        restored.set(subscriptionId, descriptor)
        const filter = descriptor.filter
        if (
          filter.channels.includes("values") &&
          (!filter.namespaces || filter.namespaces.some((ns) => ns.length === 0))
        )
          baseline = filter
      }
      await withRun(service, request, runId, "run.stream", ({ row, live }) => {
        if (!live || row.run.thread_id !== threadId || row.metadata.generation !== generation)
          throw new ProtocolError("not_found")
      })
      if (!restored.size) return resync()
      const since = lastEventId === undefined ? undefined : Number(lastEventId.split(".").at(-1))
      if (
        since !== undefined &&
        (!Number.isSafeInteger(since) || since < 1 || lastEventId !== `b4e1.${generation}.${since}`)
      )
        return resync()
      try {
        const live = await join(request, {
          ...(baseline ?? { channels: ["lifecycle"] }),
          // If the client lost the connection before seeing its first event,
          // start at the original join, never silently jump to today's head.
          since: since ?? Math.min(...Array.from(restored.values(), (entry) => entry.boundary)),
        })
        for (const [key, value] of restored) filters.set(key, value)
        cursor = live
        hydration = live.baseline
        return { type: "success", id, result: { restored: true } }
      } catch (error) {
        if (
          error instanceof ProtocolError &&
          error.code === "resync_required" &&
          error.options.replay
        )
          return resync({ ...bounds, ...error.options.replay, v: 1, code: "resync_required" })
        throw error
      }
    },
  }
}
