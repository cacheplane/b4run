import type { ResolvedStateField } from "@b4run/core"
import type {
  Activity,
  AspCheckpointSource,
  B4Message,
  B4ThreadPatch,
  RuntimeCheckpointRecord,
  RuntimeRetainedSubject,
  RuntimeSnapshot,
  RuntimeThreadRecord,
  RuntimeTransaction,
  ThreadState,
} from "@b4run/sdk/agent-protocol"
import { ProtocolError } from "../dev/protocol/errors.js"
import { mergePublicMessages, parsePublicMessages } from "../dev/protocol/messages.js"
import { invalid } from "../dev/protocol/metadata.js"
import { canonical, hash } from "./operation-ledger.js"

export async function authorizeInheritedAgents(
  row: RuntimeRetainedSubject,
  authorize: (agentId: string) => Promise<void>,
): Promise<void> {
  const agents = row.protectedMetadata.inheritedAgents
  if (agents === undefined) return
  if (!Array.isArray(agents) || agents.some((agent) => typeof agent !== "string" || !agent))
    throw new ProtocolError("storage_unavailable")
  for (const agent of agents) await authorize(agent)
}

export function checkpointAgentId(
  cut: RuntimeSnapshot,
  checkpointId: string,
  namespace: readonly string[],
): string {
  const checkpoint = cut.checkpoints.find(
    (cp) =>
      cp.state.checkpoint.checkpoint_id === checkpointId &&
      !cp.masked &&
      canonical(cp.namespace) === canonical(namespace),
  )
  if (!checkpoint) throw new ProtocolError("not_found", { resource: "checkpoint" })
  if (namespace.length) throw new ProtocolError("not_supported", { feature: "fork" })
  const id =
    checkpoint.projection?.agentId ??
    cut.runs.find((run) => run.run.run_id === checkpoint.ownerRunId)?.run.agent_id
  if (!id) throw new ProtocolError("not_supported")
  return id
}

/** Fresh, non-executing revisions hydrate from declared public state, never
 * serialized task stacks, pending writes or credentials from another owner. */
export function publicRevision(
  id: string,
  parentCheckpointId: string | null,
  state: Pick<ThreadState, "values" | "messages">,
  projection: NonNullable<RuntimeCheckpointRecord["projection"]>,
): RuntimeCheckpointRecord {
  return {
    state: { ...state, checkpoint: { checkpoint_id: id } },
    namespace: [],
    ownerRunId: null,
    parentCheckpointId,
    payload: {
      kind: "langgraph",
      v: 1,
      checkpoint: null,
      metadata: null,
      writes: [],
      publicRevision: true,
      safeHead: true,
    },
    masked: false,
    lineage: [],
    projection,
  }
}

export function isPublicRevision(cp: RuntimeCheckpointRecord): boolean {
  return (
    cp.ownerRunId === null &&
    !cp.masked &&
    !cp.namespace.length &&
    !!cp.projection?.agentId &&
    (cp.payload as { publicRevision?: unknown } | null)?.publicRevision === true
  )
}

/** An interrupted checkpoint can appear in committed history after its Run
 * settles. It may be read, but cannot serve as an execution head. Transfers
 * never carry native task ids, proposals, resume values or approval grants. */
export function hasProtectedTask(checkpoint: RuntimeCheckpointRecord): boolean {
  if (checkpoint.projection?.unresolvedTask) return true
  const payload = checkpoint.payload as { writes?: readonly { channel?: unknown }[] } | null
  return !!payload?.writes?.some((write) => write.channel === "__interrupt__")
}

/** Compute changed top-level channels from the committed public projections.
 * Never inspect native checkpoint payloads, task writes or private channels. */
export async function appendPublicCheckpoint(
  tx: RuntimeTransaction,
  checkpoint: Pick<
    RuntimeCheckpointRecord,
    "state" | "parentCheckpointId" | "namespace" | "ownerRunId"
  >,
  source: AspCheckpointSource,
  step: number,
) {
  const timestamp = Date.now()
  const { parentCheckpointId: parentId, namespace, ownerRunId, state } = checkpoint
  const parent = parentId ? await tx.checkpoints.get(parentId) : undefined
  const data = { ...state.values, ...(state.messages ? { messages: state.messages } : {}) }
  const previous: Record<string, unknown> =
    parent && canonical(parent.namespace) === canonical(namespace)
      ? {
          ...parent.state.values,
          ...(parent.state.messages ? { messages: parent.state.messages } : {}),
        }
      : {}
  const values = Object.fromEntries(
    Object.entries(data).filter(
      ([key, value]) =>
        !Object.hasOwn(previous, key) || canonical(previous[key]) !== canonical(value),
    ),
  )
  if (Object.keys(values).length)
    await tx.journal.append({
      ownerRunId,
      namespace,
      event: {
        type: "event",
        method: "updates",
        params: { namespace, timestamp, data: { values } },
      },
    })
  const fact = await tx.journal.append({
    ownerRunId,
    namespace,
    event: {
      type: "event",
      method: "checkpoints",
      params: {
        namespace,
        timestamp,
        data: {
          id: state.checkpoint.checkpoint_id,
          step,
          source,
          ...(parentId ? { parentId } : {}),
        },
      },
    },
  })
  const committed = await tx.journal.append({
    ownerRunId,
    namespace,
    event: { type: "event", method: "values", params: { namespace, timestamp, data } },
  })
  return { checkpointSeq: fact.seq, throughSeq: committed.seq }
}

export async function appendState(
  tx: RuntimeTransaction,
  checkpoint: RuntimeCheckpointRecord,
  source: "fork" | "update",
  step: number,
) {
  const fact = await appendPublicCheckpoint(tx, checkpoint, source, step)
  const projection = checkpoint.projection
  // The destination journal allocates its own sequence. Preserve the origin
  // as lineage, while making every activity addressable at this commit.
  await tx.checkpoints.put(
    projection?.activity
      ? {
          ...checkpoint,
          projection: {
            ...projection,
            activity: projection.activity.map((item) => ({
              ...item,
              originSeq: item.originSeq ?? item.sourceSeq,
              sourceSeq: fact.checkpointSeq,
            })),
          },
        }
      : checkpoint,
  )
  return fact.throughSeq
}

function editMessages(current: readonly B4Message[], incoming: readonly B4Message[]) {
  const result = [...current]
  const byId = new Map(result.map((entry, i) => [entry.id, i]))
  let updates: readonly B4Message[]
  try {
    updates = mergePublicMessages([], incoming)
  } catch {
    invalid()
  }
  for (const message of updates) {
    const index = message.id === undefined ? undefined : byId.get(message.id)
    if (index === undefined) result.push(message)
    else result[index] = message
  }
  return result
}

export function requireSafeMessages(messages: readonly B4Message[]) {
  // An unmatched tool call would re-run a protected proposal on the next turn.
  const outstanding = new Set<string>()
  for (const message of messages) {
    if (message.role === "assistant" && Array.isArray(message.tool_calls)) {
      for (const call of message.tool_calls) {
        if (!call || typeof call.id !== "string") throw new ProtocolError("not_supported")
        outstanding.add(call.id)
      }
    }
    if (message.role === "tool" && typeof message.tool_call_id === "string")
      outstanding.delete(message.tool_call_id)
  }
  if (outstanding.size) throw new ProtocolError("not_supported")
}

export async function patchState(
  tx: RuntimeTransaction,
  cut: RuntimeSnapshot & { thread: RuntimeThreadRecord },
  body: B4ThreadPatch,
  agentId: string,
  fields: readonly ResolvedStateField[],
) {
  const row = cut.thread
  if (row.pausedGeneration) throw new ProtocolError("not_supported", { feature: "stateEdit" })
  const base = body.checkpoint?.checkpoint_id ?? row.headCheckpointId
  const parent = base
    ? cut.checkpoints.find(
        (cp) => cp.state.checkpoint.checkpoint_id === base && !cp.namespace.length && !cp.masked,
      )
    : undefined
  if (base && !parent) throw new ProtocolError("not_found", { resource: "checkpoint" })
  if (parent && hasProtectedTask(parent))
    throw new ProtocolError("not_supported", { feature: "stateEdit" })
  const state = parent?.state ?? row.thread
  const values: Record<string, unknown> = { ...state.values }
  const allowed = new Map(fields.map((field) => [field.name, field]))
  for (const [key, value] of Object.entries(body.values ?? {})) {
    const field = allowed.get(key)
    if (
      !field ||
      key.startsWith("_") ||
      ["b4", "prototype", "constructor", "messages"].includes(key)
    )
      invalid()
    const current = Object.hasOwn(values, key) ? values[key] : structuredClone(field.default)
    try {
      if (field.reducer === "append") {
        if (current != null && !Array.isArray(current)) invalid()
        values[key] = [...(current ?? []), ...(Array.isArray(value) ? value : [value])]
      } else {
        values[key] = field.reducer === "replace" ? value : field.reducer(current, value)
      }
    } catch {
      invalid()
    }
  }
  const messages = editMessages(parsePublicMessages(state.messages ?? []), body.messages ?? [])
  requireSafeMessages(messages)
  const id = crypto.randomUUID()
  const checkpoint = publicRevision(id, base, { values, messages }, { agentId })
  const through = await appendState(tx, checkpoint, "update", row.revision + 1)
  await tx.thread.put({
    ...row,
    headCheckpointId: id,
    ...(base !== row.headCheckpointId ? { currentRunId: null } : {}),
    revision: row.revision + 1,
    protectedMetadata: { ...row.protectedMetadata, stateHead: id },
    thread: {
      ...row.thread,
      updated_at: new Date().toISOString(),
      ...(base !== row.headCheckpointId ? { status: "idle" as const } : {}),
      values,
      messages,
      metadata: { ...row.thread.metadata, ...body.metadata },
    },
  })
  // State edits change the active lineage without deleting any historical Run.
  const revision = hash([tx.scope.generation, row.revision + 1, id, through + 1])
  await tx.journal.append({
    ownerRunId: null,
    namespace: [],
    event: {
      type: "event",
      method: "custom",
      params: {
        namespace: [],
        timestamp: Date.now(),
        data: {
          name: "b4.history",
          payload: { v: 1, reason: "state_edit", revision, removedRunIds: [] },
        },
      },
    },
  })
}

export function copiedActivity(
  items: readonly Activity[],
  originRunId: string | undefined,
): Activity[] {
  return items.map(({ runId, ...activity }) => ({
    ...activity,
    state: "historical",
    ...(originRunId || runId ? { originRunId: originRunId ?? runId } : {}),
  }))
}
