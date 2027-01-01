import { RunAgentInputSchema } from "@ag-ui/core/schemas"
import type { B4AgentStreamChunk } from "@b4run/ag-ui"
import { eventsFromState, nativeThreadUUID } from "@b4run/ag-ui/view"
import { CLIENT_TOOL_PREFIX } from "@b4run/core"
import type { RecoveryV1, RuntimeJournalRecord, RuntimeRunRecord } from "@b4run/sdk/agent-protocol"
import { checkpointRoutes } from "../../runtime/checkpoint-route-provenance.js"
import { historyPage } from "../../runtime/journal-history.js"
import { checkProtocolOutput } from "../../runtime/protocol-limits.js"
import { runtimeStorageRegistration } from "../../runtime/storage-host.js"
import { projectThread } from "../../runtime/thread-projection.js"
import { createProtocolThreadReader } from "../../runtime/thread-resources.js"
import { readParkedRoute } from "../parked-route.js"
import { makeProtocolThreadGate } from "../thread-gate.js"
import { loadThreadStateForTurns } from "../thread-turns.js"
import { authorizeProtocolAgent } from "./catalog.js"
import { ProtocolError } from "./errors.js"
import { requireEmptyBody, requireNoQuery } from "./http.js"
import {
  nativeAddress,
  nativeChunks,
  nativeEnd,
  nativeEvents,
  throwIfRejected,
} from "./native-post.js"
import type { ProtocolBoot } from "./routes.js"
import type { ProtocolServices } from "./services.js"

function snapshotResponse(options: ProtocolBoot, snapshot: unknown) {
  // The native projection can add a replay log to the standard snapshot.
  checkProtocolOutput(snapshot, options.protocolLimits.snapshotBytes)
  return Response.json(snapshot, { headers: { "cache-control": "no-store" } })
}

/** The checkpoint holds a client tool under its reserved `client_` name, which
 * no server tool can take. The live stream gave the client its own name. */
function clientFacingEvent<E extends { readonly type: string }>(event: E): E {
  const { toolCallName: name } = event as { readonly toolCallName?: unknown }
  return typeof name === "string" && name.startsWith(CLIENT_TOOL_PREFIX)
    ? { ...event, toolCallName: name.slice(CLIENT_TOOL_PREFIX.length) }
    : event
}

/** The original native ID is a selector only. Both the thread policy and
 * the persisted Agent's middleware must authorize the caller before replay. */
export async function readNativeSnapshot(
  options: ProtocolBoot,
  request: Request,
  url: URL,
  services?: ProtocolServices,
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
  if (services) return protocolSnapshot(options, services, request, id, alias)
  const stores = options.nativeStores?.(request)
  const threads = stores?.threadsStore ?? options.threadsStore
  const thread = await threads?.getThread(id)
  const saver = stores?.checkpointer ?? options.resolved?.checkpointer
  if (!thread || !saver) throw new ProtocolError("not_found")
  const gate = makeProtocolThreadGate(options.policy, request, {
    deploymentId: options.registry.appRoot,
  })
  const decision = await gate({
    action: "read",
    operation: "thread.get",
    threadId: id,
    thread,
  })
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
  const { events: stored, warnings } = eventsFromState(state)
  const events = stored.map(clientFacingEvent)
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
  if (
    !(
      await gate({
        action: "read",
        operation: "thread.get",
        threadId: id,
        thread: current,
      })
    ).ok
  )
    throw new ProtocolError("not_found")
  return snapshotResponse(options, {
    thread_id: alias,
    created_at: thread.created_at,
    updated_at: thread.updated_at,
    status: thread.status,
    metadata: {},
    values: { agui: { events, warnings, truncated } },
  })
}

// Standard Runs have no native submission. Rebuild their visible stream
// exclusively from public ASP message and tool facts, in commit order.
function* standardChunks(
  entries: readonly RuntimeJournalRecord[],
  row: RuntimeRunRecord,
): Generator<B4AgentStreamChunk> {
  let messageId: string | undefined
  for (const { event, namespace } of entries) {
    if (namespace.length) continue
    if (event.method === "messages") {
      const data = event.params.data
      if (data.event === "message-start") messageId = data.role === "ai" ? data.id : undefined
      if (messageId && data.event === "content-block-delta" && data.delta.type === "text-delta")
        yield { type: "token", data: data.delta.text, messageId }
      if (messageId && data.event === "message-finish") {
        yield { type: "message_end", data: { messageId } }
        messageId = undefined
      }
    } else if (event.method === "tools") {
      const data = event.params.data
      if (data.event === "tool-started")
        yield {
          type: "tool_call",
          data: { id: data.toolCallId, name: data.toolName, input: data.input },
        }
      else if (data.event === "tool-finished")
        yield {
          type: "tool_result",
          data: {
            id: data.toolCallId,
            name: data.toolName,
            output: data.output,
          },
        }
      else if (data.event === "tool-error") {
        const step = {
          v: 1,
          kind: "server",
          status: "failed",
          error: { message: data.message },
        } as const
        const name = typeof data.toolName === "string" ? data.toolName : data.toolCallId
        yield {
          type: "tool_result",
          data: { id: data.toolCallId, name, output: data.message, step },
        }
        yield { type: "step", data: { ...step, toolCallId: data.toolCallId } }
      }
    }
  }
  if (!entries.some((e) => e.event.method === "messages") && row.result?.messages) {
    for (const message of row.result.messages) {
      if (
        message.role === "assistant" &&
        typeof message.content === "string" &&
        message.content &&
        message.id
      ) {
        yield { type: "token", data: message.content, messageId: message.id }
        yield { type: "message_end", data: { messageId: message.id } }
      }
    }
  }
}

// Plain graph inputs are arbitrary JSON. Only project valid AG-UI messages.
function userMessages(input: unknown, runId: string) {
  const messages = (input as { messages?: unknown } | null)?.messages
  if (!Array.isArray(messages)) return []
  return messages.flatMap((message, index) => {
    if (message?.role !== "user") return []
    const parsed = RunAgentInputSchema.shape.messages.safeParse([
      {
        role: "user",
        id: message.id ?? runId + "-user-" + index,
        content: message.content,
      },
    ])
    return parsed.success ? parsed.data : []
  })
}

// The named Agent, which can be a filled-in address, or every registered one.
function snapshotAgents(registry: ProtocolBoot["registry"], encodedAgent: string | null) {
  if (!encodedAgent) return registry.entries
  let agentId: string
  try {
    agentId = decodeURIComponent(encodedAgent)
  } catch {
    return []
  }
  const route = encodeURIComponent(agentId) === encodedAgent && registry.lookup(agentId)
  return route ? [route] : []
}

// Non-UUID selectors are resolved only within this principal and deployment.
// The header is optional for single-Agent names. Ambiguity never chooses the
// first matching Agent. All resource and contributor checks run under the lock.
async function protocolSnapshot(
  options: ProtocolBoot,
  services: ProtocolServices,
  request: Request,
  id: string,
  selector: string,
) {
  const encodedAgent = request.headers.get("B4-Native-Agent-Id")
  const candidates = new Map<string, string | undefined>()
  for (const route of snapshotAgents(options.registry, encodedAgent)) {
    const address = await nativeAddress(services, request, route.assistantId, id)
    if (address.alias) {
      const record = await runtimeStorageRegistration(services.storage).readThread(address.threadId)
      if (record?.protectedMetadata.nativeAlias !== address.alias) continue
    }
    candidates.set(address.threadId, address.alias)
    if (!address.alias) break
  }
  if (candidates.size !== 1) throw new ProtocolError("not_found")
  const [threadId, alias] = Array.from(candidates)[0]!
  return createProtocolThreadReader(services)(request, threadId, "thread.get", async (tx, cut) => {
    if (alias && cut.thread.protectedMetadata.nativeAlias !== alias)
      throw new ProtocolError("not_found")
    const thread = await projectThread(tx, cut, services)
    const events: unknown[] = []
    const start = Math.max(0, cut.throughSeq - 4096)
    let after = start
    const entries: RuntimeJournalRecord[] = []
    while (after < cut.throughSeq) {
      request.signal.throwIfAborted()
      const page = await historyPage(tx, cut, after, 64)
      if (!page.length) break
      entries.push(...page)
      after = page.at(-1)!.seq
    }
    const runs = new Map(cut.runs.filter((r) => !r.deleted).map((r) => [r.run.run_id, r]))
    const groups = new Map<string, RuntimeJournalRecord[]>()
    for (const entry of entries) {
      if (!entry.ownerRunId) continue
      const group = groups.get(entry.ownerRunId) ?? []
      group.push(entry)
      groups.set(entry.ownerRunId, group)
    }
    const recovery = thread.metadata.b4 as RecoveryV1
    for (const [runId, group] of groups) {
      const row = runId && runs.get(runId)
      if (!row || !runId) continue
      const wireId =
        row.metadata.submissionKind === "agui" ? (row.metadata.submissionId ?? runId) : runId
      const messages = userMessages(row.run.input, wireId)
      const resume = row.metadata.previousRunId
        ? cut.pending
            .filter(
              (p) => p.ownerRunId === row.metadata.previousRunId && p.disposition === "answered",
            )
            .map((p) => ({
              interruptId: p.input.data.interruptId,
              ...(p.decision === "deny"
                ? { status: "cancelled" }
                : { status: "resolved", payload: p.decision }),
            }))
        : []
      const standard = row.metadata.submissionKind !== "agui"
      const chunks = standard ? standardChunks(group, row) : nativeChunks(group, runId)
      const settled = row.metadata.phase === "settled"
      const source = async function* () {
        for (const chunk of chunks) {
          throwIfRejected(chunk)
          yield chunk
        }
        if (settled) yield* nativeEnd(row, cut.pending)
      }
      for await (const event of nativeEvents(source(), id, wireId, runId)) {
        if (event.type === "RUN_STARTED") {
          events.push({
            ...event,
            input: {
              threadId: id,
              runId: wireId,
              messages: row.metadata.previousRunId ? [] : messages,
              context: [],
              state: {},
              tools: [],
              forwardedProps: {},
              ...(resume.length ? { resume } : {}),
            },
          })
          if (standard) {
            if (runId === cut.thread.currentRunId && thread.values)
              events.push({
                type: "STATE_SNAPSHOT",
                snapshot: thread.values,
              })
            for (const item of recovery.activity) {
              if (item.runId === runId && item.type !== "message" && item.type !== "outcome")
                events.push({
                  type: "ACTIVITY_SNAPSHOT",
                  messageId: "b4:" + item.type + ":" + item.id,
                  activityType: "b4." + item.type,
                  content: item,
                  replace: true,
                })
            }
          }
        } else if (event.type === "RUN_FINISHED" || event.type === "RUN_ERROR") {
          if (settled) events.push(event)
        } else events.push(event)
      }
    }
    return snapshotResponse(options, {
      ...thread,
      thread_id: selector,
      values: {
        ...thread.values,
        agui: {
          events,
          truncated: start > 0,
          warnings: [],
          canonicalThreadId: threadId,
        },
      },
    })
  })
}
