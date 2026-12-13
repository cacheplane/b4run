import { eventsFromState, nativeThreadUUID } from "@b4run/ag-ui/view"
import { checkpointRoutes } from "../../runtime/checkpoint-route-provenance.js"
import { readParkedRoute } from "../parked-route.js"
import { makeProtocolThreadGate } from "../thread-gate.js"
import { loadThreadStateForTurns } from "../thread-turns.js"
import { authorizeProtocolAgent } from "./catalog.js"
import { ProtocolError } from "./errors.js"
import { requireEmptyBody, requireNoQuery } from "./http.js"
import type { ProtocolBoot } from "./routes.js"

/** The original native ID is a selector only. Both the thread policy and
 * the persisted Agent's middleware must authorize the caller before replay. */
export async function readNativeSnapshot(
  options: ProtocolBoot,
  request: Request,
  url: URL,
): Promise<Response> {
  const encoded = request.headers.get("B4-Native-Thread-Id")
  if (!encoded || encoded.length > 4096) throw new ProtocolError("invalid_request")
  let id: string
  try {
    id = decodeURIComponent(encoded)
  } catch {
    throw new ProtocolError("invalid_request")
  }
  let alias: string
  try {
    alias = await nativeThreadUUID(id)
  } catch {
    throw new ProtocolError("invalid_request")
  }
  if (url.pathname !== `/threads/${alias}`) throw new ProtocolError("not_found")
  requireNoQuery(url)
  await requireEmptyBody(request)
  const stores = options.nativeStores?.(request)
  const threads = stores?.threadsStore ?? options.threadsStore
  const thread = await threads?.getThread(id)
  const saver = stores?.checkpointer ?? options.resolved?.checkpointer
  if (!thread || !saver) throw new ProtocolError("not_found")
  const gate = makeProtocolThreadGate(options.policy, request, {
    deploymentId: options.registry.appRoot,
  })
  const decision = await gate({ action: "read", operation: "thread.get", threadId: id, thread })
  if (!decision.ok) throw new ProtocolError("not_found")
  const route = readParkedRoute(thread) ?? thread.metadata.route
  if (typeof route !== "string") throw new ProtocolError("not_found")
  await authorizeProtocolAgent({ ...options, request }, route)
  // A later allowed route can overwrite metadata.route. Only trust the
  // owner stamps attached by the saver to these exact root and child records.
  const contributors = new Set([route])
  if (typeof thread.metadata.route === "string") contributors.add(thread.metadata.route)
  let headId: string | undefined
  const { state, truncated } = await loadThreadStateForTurns(
    saver,
    id,
    thread.status,
    (tuple, isHead) => {
      if (isHead) headId = tuple.checkpoint.id
      request.signal.throwIfAborted()
      const owners = checkpointRoutes(tuple)
      if (!owners) throw new ProtocolError("not_found")
      for (const owner of owners) contributors.add(owner)
    },
  )
  if (headId !== state.root.at(-1)?.id) throw new ProtocolError("thread_busy")
  for (const owner of contributors) await authorizeProtocolAgent({ ...options, request }, owner)
  const { events, warnings } = eventsFromState(state)
  const current = await threads?.getThread(id)
  if (
    !current ||
    current.created_at !== thread.created_at ||
    current.updated_at !== thread.updated_at ||
    current.status !== thread.status ||
    current.metadata.route !== thread.metadata.route ||
    readParkedRoute(current) !== readParkedRoute(thread)
  )
    throw new ProtocolError("thread_busy")
  if (!(await gate({ action: "read", operation: "thread.get", threadId: id, thread: current })).ok)
    throw new ProtocolError("not_found")
  return Response.json(
    {
      thread_id: alias,
      created_at: thread.created_at,
      updated_at: thread.updated_at,
      status: thread.status,
      metadata: {},
      values: { agui: { events, warnings, truncated } },
    },
    { headers: { "cache-control": "no-store" } },
  )
}
