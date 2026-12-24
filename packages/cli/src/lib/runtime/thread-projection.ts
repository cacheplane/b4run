import type {
  Activity,
  B4Message,
  B4ThreadHistoryQuery,
  HistoryCoverage,
  PendingInput,
  RecoveryV1,
  RuntimeCheckpointRecord,
  RuntimeSnapshot,
  RuntimeThreadRecord,
  RuntimeTransaction,
  Thread,
  ThreadState,
  TurnSummary,
} from "@b4run/sdk/agent-protocol"
import { ProtocolError } from "../dev/protocol/errors.js"
import { parsePublicMessages } from "../dev/protocol/messages.js"
import { canonicalProtocolId } from "../dev/protocol/metadata.js"
import { stripReservedThreadMetadata } from "../dev/thread-metadata.js"
import { activities } from "./activity-projection.js"
import { oldestReplaySeq } from "./journal-history.js"
import { hash } from "./operation-ledger.js"
import { checkProtocolOutput, defaultProtocolLimits } from "./protocol-limits.js"
import type { ProtocolThreadOptions } from "./thread-resources.js"

type Cut = RuntimeSnapshot & { readonly thread: RuntimeThreadRecord }
const encoder = new TextEncoder()

function invalidCut(): never {
  throw new ProtocolError("storage_unavailable")
}

/** Only public fields survive projection. Native checkpoint payloads, owner
 * credentials, receipt rows, and provider handles are never traversed. */
function publicValues(state: Pick<Thread, "values" | "messages">) {
  const values = { ...state.values }
  if (state.messages !== undefined) delete values.messages
  return values
}

function summaries(snapshot: Cut): Pick<RecoveryV1, "run" | "turn"> {
  const id = snapshot.thread.currentRunId
  if (!id) return { run: null, turn: null }
  const active = snapshot.runs.find((r) => r.run.run_id === id)
  if (active?.deleted) return { run: null, turn: null }
  if (!active?.run.agent_id) invalidCut()
  const { run, metadata, ownershipLoss } = active
  const { turnId, phase, reason, continuation, previousRunId } = metadata
  const state: TurnSummary["state"] = ownershipLoss
    ? "error"
    : phase !== "settled"
      ? "running"
      : continuation === "waiting"
        ? "waiting"
        : run.status === "success"
          ? "completed"
          : run.status === "timeout"
            ? "timeout"
            : run.status === "error"
              ? "error"
              : "stopped"
  return {
    run: {
      runId: id,
      turnId,
      agentId: active.run.agent_id,
      status: run.status,
      phase,
      continuation,
      effectsUncertain: metadata.effectsUncertain || !!ownershipLoss,
      ...(previousRunId ? { previousRunId } : {}),
      ...(reason ? { reason } : {}),
    },
    turn: {
      turnId,
      currentRunId: id,
      state,
      continuation,
      ...(reason ? { reason } : {}),
    },
  }
}

function pendingInputs(snapshot: Cut): PendingInput[] {
  return snapshot.pending
    .filter((p) => p.disposition === "pending")
    .map(({ input }) => {
      const metadata = input.data.b4
      if (
        input.runId !== snapshot.thread.currentRunId ||
        metadata.pausedGeneration !== snapshot.thread.pausedGeneration
      )
        invalidCut()
      const expired =
        metadata.status === "expired" ||
        (metadata.expiresAt !== undefined && Date.parse(metadata.expiresAt) <= Date.now())
      if (expired)
        return {
          ...input,
          data: {
            ...input.data,
            b4: { ...metadata, status: "expired" as const },
          },
        }
      return input
    })
}

export { activities } from "./activity-projection.js"

function revision(cut: Cut) {
  return hash([cut.scope.generation, cut.revision, cut.thread.headCheckpointId, cut.throughSeq])
}

interface Selection {
  readonly revision: string
  readonly head: string
  readonly throughSeq: number
  readonly offset: number
}

function changed(): never {
  throw new ProtocolError("history_changed")
}

export function ancestry(cut: Cut, head: string) {
  const all = new Map(cut.checkpoints.map((cp) => [cp.state.checkpoint.checkpoint_id, cp]))
  const chain: RuntimeCheckpointRecord[] = []
  const seen = new Set<string>()
  for (let id: string | null = head; id !== null; ) {
    const current = all.get(id)
    if (!current || current.masked || seen.has(id) || current.namespace.length) changed()
    chain.push(current)
    seen.add(id)
    id = current.parentCheckpointId
  }
  return chain
}

function anchor(cut: Cut, selection: Selection, chain: readonly RuntimeCheckpointRecord[]) {
  return hash([
    cut.scope.threadId,
    cut.scope.generation,
    selection.revision,
    selection.throughSeq,
    chain.map((cp) => cp.state.checkpoint.checkpoint_id),
  ])
}

function signedBytes(cut: Cut, value: string) {
  return encoder.encode(JSON.stringify(["b4h1", cut.scope.threadId, cut.scope.generation, value]))
}
async function coverage(
  cut: Cut,
  selection: Selection,
  identity: string,
  key: CryptoKey | undefined,
  complete: boolean,
): Promise<HistoryCoverage> {
  if (complete) return { anchor: identity, complete, nextBefore: null }
  if (!key) throw new ProtocolError("not_supported")
  const value = [
    selection.head,
    selection.revision,
    selection.throughSeq,
    selection.offset,
    identity,
  ].join(".")
  const signature = await crypto.subtle.sign("HMAC", key, signedBytes(cut, value))
  const mac = Array.from(new Uint8Array(signature), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("")
  return { anchor: identity, complete, nextBefore: `b4h1.${value}.${mac}` }
}

async function cursorSelection(cut: Cut, cursor: string, key?: CryptoKey) {
  const fields = cursor.split(".")
  const [, head, rev, through, position, identity, mac] = fields
  if (
    !key ||
    fields.length !== 7 ||
    !head ||
    !rev ||
    !through ||
    !position ||
    !identity ||
    !mac ||
    !/^[a-f0-9]{64}$/.test(mac)
  )
    changed()
  const bytes = Uint8Array.from(mac.match(/../g) ?? [], (hex) => Number.parseInt(hex, 16))
  if (
    !(await crypto.subtle.verify(
      "HMAC",
      key,
      bytes,
      signedBytes(cut, fields.slice(1, 6).join(".")),
    ))
  )
    changed()
  const selection = {
    head,
    revision: rev,
    throughSeq: Number(through),
    offset: Number(position),
  }
  if (
    selection.throughSeq > cut.throughSeq ||
    anchor(cut, selection, ancestry(cut, head)) !== identity
  )
    changed()
  return selection
}

/** Check only facts appended by this mutation. Existing replay can have
 * been written under a different deployment limit. */
export async function checkJournalOutputs(
  tx: RuntimeTransaction,
  firstSeq: number,
  throughSeq: number,
  eventBytes: number | undefined,
) {
  if (eventBytes === undefined) return
  let cursor = firstSeq - 1
  while (cursor < throughSeq) {
    const page = await tx.journal.read(cursor, Math.min(16, throughSeq - cursor))
    if (!page.length) throw new ProtocolError("storage_unavailable")
    for (const record of page) {
      if (record.seq !== cursor + 1) throw new ProtocolError("storage_unavailable")
      checkProtocolOutput(record.event, eventBytes)
      cursor = record.seq
    }
  }
}

/** Validate the fully stamped wire records under the same writer lock as
 * admission. No work or receipt survives an unrepresentable initial cut. */
export async function checkAdmissionOutputs(
  tx: RuntimeTransaction,
  options: Pick<ProtocolThreadOptions, "historyKey" | "protocolLimits">,
  firstSeq: number,
) {
  const { eventBytes, snapshotBytes } = options.protocolLimits ?? defaultProtocolLimits
  if (eventBytes === undefined && snapshotBytes === undefined) return
  const cut = await tx.snapshot()
  if (!cut.thread) throw new ProtocolError("storage_unavailable")
  await checkJournalOutputs(tx, firstSeq, cut.throughSeq, eventBytes)
  if (snapshotBytes !== undefined) await projectThread(tx, { ...cut, thread: cut.thread }, options)
}

function messagePositions(messages: readonly { readonly id?: string }[]) {
  const positions = new Map<string, number>()
  messages.forEach(({ id }, index) => {
    if (id !== undefined) positions.set(id, index + 1)
  })
  return positions
}

/** Reconstruct once per native invocation. Do not write drafts into the
 * checkpoint or turn stopped tool calls into new executable messages. */
export async function stoppedResponses(tx: RuntimeTransaction) {
  const responses = new Map<string, string>()
  const stopped = new Set(
    (await tx.runs.list())
      .filter((row) => !row.deleted && row.metadata.reason === "user_stop")
      .map((row) => row.run.run_id),
  )
  if (!stopped.size) return responses
  const cut = await tx.snapshot()
  const thread = cut.thread
  if (!thread?.headCheckpointId || !thread.thread.messages) return responses
  const messages = parsePublicMessages(thread.thread.messages)
  const chain = ancestry({ ...cut, thread }, thread.headCheckpointId)
  await activities(tx, cut, chain, {
    positions: messagePositions(messages),
    stoppedResponse(runId, after, text) {
      const anchor = messages[after - 1]
      if (stopped.has(runId) && anchor?.id && (anchor.role === "user" || anchor.role === "tool"))
        responses.set(anchor.id, text)
    },
  })
  return responses
}

export async function projectThread(
  tx: RuntimeTransaction,
  cut: Cut,
  options: Pick<ProtocolThreadOptions, "historyKey" | "protocolLimits">,
  collection = false,
): Promise<Thread> {
  const { thread: row, throughSeq, scope } = cut
  const { thread_id, created_at, updated_at, status, values, messages } = row.thread
  const metadata = stripReservedThreadMetadata(row.thread.metadata) ?? {}
  const owner = await tx.executionOwner()
  const maintenance = cut.maintenance.find(
    (job) => (job.kind === "rollback" || job.kind === "delete_thread") && job.status !== "complete",
  )
  const result: Thread = {
    thread_id,
    created_at,
    updated_at,
    status: owner || maintenance ? "busy" : status,
    metadata,
    ...(values ? { values: publicValues(row.thread) } : {}),
    ...(messages ? { messages: parsePublicMessages(messages) } : {}),
  }
  // Collection samples never disclose grants or permission prompts.
  if (collection) return result
  const rev = revision(cut)
  const head = row.headCheckpointId
  const selection = { revision: rev, head: head ?? "", throughSeq, offset: 0 }
  const chain = head ? ancestry(cut, head) : []
  const first = chain[0]
  const committed = result.messages ?? []
  const positions = messagePositions(committed)
  const drafts = new Map<number, B4Message[]>()
  const allActivity = [
    ...chain
      .slice()
      .reverse()
      .flatMap((cp) => cp.projection?.activity ?? []),
    ...(await activities(tx, cut, chain, {
      runId: row.currentRunId,
      positions,
      recover(message, after) {
        if (message.id !== undefined && positions.has(message.id)) return
        const key = after && after <= committed.length ? after : committed.length
        const group = drafts.get(key) ?? []
        group.push(message)
        drafts.set(key, group)
      },
    })),
  ]
  let remaining = 1048576 - 2
  let count = 0
  const activity: Activity[] = []
  // Old closed items remain in the signed history. Never evict open work.
  for (const item of allActivity.reverse()) {
    if (item.state !== "open") {
      const size = encoder.encode(JSON.stringify(item)).byteLength + 1
      if (count === 256 || size > remaining) {
        if (!first) throw new ProtocolError("capacity_exceeded")
        continue
      }
      remaining -= size
      count++
    }
    activity.push(item)
  }
  activity.reverse()
  const history = await coverage(
    cut,
    selection,
    anchor(cut, selection, chain),
    options.historyKey,
    activity.length === allActivity.length,
  )

  const pending = pendingInputs(cut)
  if (pending.length > (options.protocolLimits ?? defaultProtocolLimits).pendingPrompts)
    throw new ProtocolError("capacity_exceeded")
  const current = summaries(cut)
  if (current.run?.continuation === "waiting" && pending.length === 0) invalidCut()
  const b4: RecoveryV1 = {
    v: 1,
    generation: scope.generation,
    throughSeq,
    revision: rev,
    eventId: throughSeq === 0 ? null : `b4e1.${scope.generation}.${throughSeq}`,
    ...(first
      ? {
          checkpoint: {
            checkpoint_id: first.state.checkpoint.checkpoint_id,
            namespace: first.namespace,
            ...(first.parentCheckpointId ? { parent_checkpoint_id: first.parentCheckpointId } : {}),
          },
        }
      : {}),
    history,
    ...current,
    pending,
    activity,
    maintenance: maintenance
      ? {
          operationId: maintenance.jobId,
          type: maintenance.kind === "rollback" ? "rollback" : "delete",
          state: owner ? "draining" : maintenance.status === "running" ? "cleaning" : "requested",
          ...(maintenance.runId ? { targetRunId: maintenance.runId } : {}),
        }
      : null,
    // Host retention overrides take precedence over the v1 defaults.
    retention: {
      replaySeconds: 86400,
      replayBytes: 67108864,
      receiptSecondsAfterSettlement: 604800,
      ...cut.recovery?.retention,
      oldestSeq: await oldestReplaySeq(tx, cut),
      latestSeq: throughSeq,
    },
  }
  const snapshot = {
    ...result,
    metadata: { ...metadata, b4 },
    ...(drafts.size
      ? {
          messages: [
            ...(drafts.get(0) ?? []),
            ...committed.flatMap((message, index) => [message, ...(drafts.get(index + 1) ?? [])]),
          ],
        }
      : {}),
  }
  checkProtocolOutput(snapshot, options.protocolLimits?.snapshotBytes)
  return snapshot
}

export async function projectThreadHistory(
  tx: RuntimeTransaction,
  cut: Cut,
  query: B4ThreadHistoryQuery,
  options: ProtocolThreadOptions,
): Promise<readonly ThreadState[]> {
  const { before, limit = 10 } = query
  let selected: Selection
  if (before?.startsWith("b4h1.")) {
    selected = await cursorSelection(cut, before, options.historyKey)
  } else {
    const head = before === undefined ? cut.thread.headCheckpointId : canonicalProtocolId(before)
    if (!head) return []
    if (
      before !== undefined &&
      !cut.checkpoints.some(
        (cp) => cp.state.checkpoint.checkpoint_id === head && !cp.namespace.length,
      )
    )
      throw new ProtocolError("not_found", { resource: "checkpoint" })
    selected = {
      head,
      revision: revision(cut),
      throughSeq: cut.throughSeq,
      offset: 0,
    }
  }
  const chain = ancestry(cut, selected.head)
  const identity = anchor(cut, selected, chain)
  const activity = await activities(tx, { ...cut, throughSeq: selected.throughSeq }, chain, {
    frozen: selected.throughSeq < cut.throughSeq,
  })
  const owners = new Set<string>()
  const states = chain.flatMap((cp) => {
    const attach = cp.ownerRunId && !owners.has(cp.ownerRunId)
    if (cp.ownerRunId) owners.add(cp.ownerRunId)
    const entries = attach
      ? activity.filter((item) => item.runId === cp.ownerRunId)
      : (cp.projection?.activity ?? [])
    let current: Activity[] = []
    const fragments: Activity[][] = [current]
    let bytes = 2
    for (const item of entries) {
      const size = encoder.encode(JSON.stringify(item)).byteLength + 1
      if (size + 2 > 1048576) throw new ProtocolError("capacity_exceeded")
      if (bytes + size > 1048576 || current.length === 256) {
        current = []
        fragments.push(current)
        bytes = 2
      }
      current.push(item)
      bytes += size
    }
    return fragments.map((items, fragmentIndex) => ({
      cp,
      items,
      fragmentIndex,
    }))
  })
  const page = states.slice(selected.offset, selected.offset + Math.max(0, limit))
  if (!page.length) return []
  const offset = selected.offset + page.length
  const history = await coverage(
    cut,
    { ...selected, offset },
    identity,
    options.historyKey,
    offset === states.length,
  )
  const snapshots = page.map(({ cp, items, fragmentIndex }) => ({
    checkpoint: { checkpoint_id: cp.state.checkpoint.checkpoint_id },
    values: publicValues(cp.state),
    ...(cp.state.messages ? { messages: parsePublicMessages(cp.state.messages) } : {}),
    metadata: {
      b4: {
        v: 1,
        generation: cut.scope.generation,
        revision: selected.revision,
        namespace: cp.namespace,
        lineage: {
          checkpointId: cp.state.checkpoint.checkpoint_id,
          namespace: cp.namespace,
          fragmentIndex,
          ...(cp.parentCheckpointId ? { parentCheckpointId: cp.parentCheckpointId } : {}),
          ...(cp.projection?.sourceThreadId
            ? { sourceThreadId: cp.projection.sourceThreadId }
            : {}),
          ...(cp.projection?.sourceCheckpointId
            ? { sourceCheckpointId: cp.projection.sourceCheckpointId }
            : {}),
          ...(cp.projection?.originRunId
            ? { originRunId: cp.projection.originRunId }
            : cp.ownerRunId
              ? { originRunId: cp.ownerRunId }
              : {}),
        },
        throughSeq: selected.throughSeq,
        history,
        activity: items,
      },
    },
  }))
  for (const snapshot of snapshots)
    checkProtocolOutput(snapshot, options.protocolLimits?.snapshotBytes)
  return snapshots
}
