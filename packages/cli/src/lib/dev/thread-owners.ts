import type { Thread } from "@b4run/sqlite-storage"
import type { CheckpointTuple } from "@langchain/langgraph-checkpoint"

import { checkpointRoutes } from "../runtime/checkpoint-route-provenance.js"
import { readParkedRoute } from "./parked-route.js"
import {
  type AgentAuthorizationOptions,
  AgentCatalogError,
  authorizeProtocolAgent,
} from "./protocol/catalog.js"
import type { RuntimeRegistryEntry } from "./runtime-registry-core.js"

/**
 * May this request start a turn on a thread that already has history?
 *
 * For a host without a durable runtime. The durable one re-runs middleware for
 * every agent whose state a Run inherits; this is the same rule, read from the
 * owners the saver stamped on the head checkpoint plus the routes recorded on
 * the thread. Each address is its own owner, so a caller admitted to
 * `/support/globex#agent` must also be admitted to `/support/acme#agent` to
 * continue a thread acme wrote to.
 *
 * Call `bindNativeAuthorization` first: it limits each check to the one owner.
 */
export async function mayContinueThread(
  options: AgentAuthorizationOptions & {
    readonly route: RuntimeRegistryEntry
    readonly head: CheckpointTuple | undefined
    readonly thread: Thread | undefined
  },
): Promise<boolean> {
  const { head, route, thread } = options
  const stamped = checkpointRoutes(head)
  // History written before owners were stamped predates filled-in addresses, so
  // it cannot belong to this one.
  if (head && !stamped && route.params) return false
  const owners = new Set(stamped)
  for (const recorded of [readParkedRoute(thread), thread?.metadata.route])
    if (typeof recorded === "string") owners.add(recorded)
  owners.delete(route.assistantId)
  try {
    for (const owner of owners) await authorizeProtocolAgent(options, owner)
  } catch (error) {
    if (error instanceof AgentCatalogError) return false
    throw error
  }
  return true
}
