import type { B4Config } from "@b4run/core"
import type { AgentLimitsV1 } from "@b4run/sdk/agent-protocol"
import { ProtocolError } from "../dev/protocol/errors.js"

type Config = NonNullable<NonNullable<B4Config["server"]>["agentProtocol"]>["limits"]
export type ProtocolLimits = Pick<
  AgentLimitsV1,
  "requestBytes" | "pendingPrompts" | "snapshotBytes" | "eventBytes"
> &
  Required<Pick<AgentLimitsV1, "inbox" | "viewer">>

function group(value: unknown, name = "") {
  if (typeof value !== "object" || !value || Array.isArray(value))
    throw new Error("Invalid server.agentProtocol.limits" + name)
}

function positive(name: string, value: number) {
  if (!Number.isSafeInteger(value) || value < 1)
    throw new Error("Invalid server.agentProtocol.limits." + name)
  return value
}

/** Resolve once, before deferred storage startup. Do not retain mutable config
 * objects or expose any host-only options through Agent discovery. */
export function resolveProtocolLimits(config: Config = {}): ProtocolLimits {
  group(config)
  const {
    requestBytes = 1048576,
    pendingPrompts = 64,
    snapshotBytes,
    eventBytes,
    inbox = {},
    viewer = {},
  } = config
  // The Node WebSocket receiver stores maxPayload as a signed 32-bit integer.
  if (requestBytes > 0x7fffffff) throw new Error("Invalid server.agentProtocol.limits.requestBytes")
  group(inbox, ".inbox")
  group(viewer, ".viewer")
  const { entries = 128, bytes = 1048576, textBytes = 65536 } = inbox
  const { events = 1024, bytes: viewerBytes = 4194304 } = viewer
  return Object.freeze({
    requestBytes: positive("requestBytes", requestBytes),
    pendingPrompts: positive("pendingPrompts", pendingPrompts),
    ...(snapshotBytes !== undefined
      ? { snapshotBytes: positive("snapshotBytes", snapshotBytes) }
      : {}),
    ...(eventBytes !== undefined ? { eventBytes: positive("eventBytes", eventBytes) } : {}),
    inbox: Object.freeze({
      entries: positive("inbox.entries", entries),
      bytes: positive("inbox.bytes", bytes),
      textBytes: positive("inbox.textBytes", textBytes),
    }),
    viewer: Object.freeze({
      events: positive("viewer.events", events),
      bytes: positive("viewer.bytes", viewerBytes),
    }),
  })
}

export const defaultProtocolLimits = resolveProtocolLimits()

export function checkProtocolOutput(value: unknown, limit: number | undefined) {
  if (limit !== undefined && new TextEncoder().encode(JSON.stringify(value)).byteLength > limit)
    throw new ProtocolError("capacity_exceeded")
}
