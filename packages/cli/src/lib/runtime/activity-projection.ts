import type {
  Activity,
  B4Message,
  RuntimeCheckpointRecord,
  RuntimeJournalRecord,
  RuntimeSnapshot,
  RuntimeTransaction,
} from "@b4run/sdk/agent-protocol"
import { ProtocolError } from "../dev/protocol/errors.js"
import { fromAspMessageRole } from "../dev/protocol/messages.js"
import { historyPage } from "./journal-history.js"

type Block = { type: string; [key: string]: unknown }
type MessageDraft = {
  readonly id: string
  readonly role: B4Message["role"]
  readonly after: string | undefined
  readonly blocks: Map<number, Block>
  readonly namespace: readonly string[]
  readonly runId: string
}

function updateBlock(block: Block, delta: Block): Block {
  if (delta.type === "text-delta") return { ...block, text: String(block.text ?? "") + delta.text }
  if (delta.type === "reasoning-delta")
    return { ...block, reasoning: String(block.reasoning ?? "") + delta.reasoning }
  if (delta.type === "data-delta") return { ...block, data: String(block.data ?? "") + delta.data }
  if (delta.type === "tool-call-delta")
    return { ...block, args: String(block.args ?? "") + delta.args }
  if (delta.type === "block-delta" && delta.fields && typeof delta.fields === "object")
    return { ...block, ...delta.fields }
  return block
}

function plainText(content: B4Message["content"]): string | undefined {
  if (typeof content === "string") return content
  if (content.every((block) => block.type === "text" && typeof block.text === "string"))
    return content.map((block) => block.text).join("")
  return undefined
}

function unavailable(): never {
  throw new ProtocolError("storage_unavailable")
}

/** Reduce only durable facts at the selected watermark. Keep partial output
 * outside the checkpoint so reconnecting does not mutate graph state. */
export async function activities(
  tx: RuntimeTransaction,
  cut: Pick<RuntimeSnapshot, "throughSeq" | "compactedThroughSeq" | "checkpoints">,
  chain: readonly RuntimeCheckpointRecord[],
  options: {
    runId?: string | null
    recover?: (message: B4Message, after: string | undefined) => void
    frozen?: boolean
  } = {},
): Promise<Activity[]> {
  const { throughSeq, checkpoints: all } = cut
  // Walk only the selected lineage. A single Run can commit many checkpoints.
  // An ancestor of an abandoned branch must stop at its own checkpoint and
  // values pair, before later facts change a draft or settle an open tool.
  const selected = new Set(chain.map((cp) => cp.state.checkpoint.checkpoint_id))
  const heads = new Map<string, string>()
  for (const cp of chain) {
    if (cp.ownerRunId && !heads.has(cp.ownerRunId))
      heads.set(cp.ownerRunId, cp.state.checkpoint.checkpoint_id)
  }
  const stopAt = new Map<string, string>()
  for (const cp of all) {
    if (!cp.ownerRunId || cp.namespace.length || cp.masked || !cp.parentCheckpointId) continue
    if (cp.parentCheckpointId === heads.get(cp.ownerRunId))
      stopAt.set(cp.ownerRunId, cp.parentCheckpointId)
  }
  const cutoffs = new Map<string, number>()
  let includeValues = false
  const latest = new Map<string, Activity>()
  const messages = new Map<string, MessageDraft>()
  const writing = new Map<string, MessageDraft>()
  const removed = new Set<string>()
  const lastMessage = new Map<string, string>()
  const checkpointIds = new Set<string>()
  const answers = new Map<string, B4Message[]>()
  function apply(record: RuntimeJournalRecord) {
    const { event, namespace, ownerRunId: runId, seq: sourceSeq } = record
    if (runId && !heads.has(runId) && runId !== options.runId) return
    if (runId && sourceSeq > (cutoffs.get(runId) ?? throughSeq)) return
    if (event.method === "checkpoints" && !namespace.length) {
      const id = event.params.data.id
      includeValues = selected.has(id)
      if (runId && stopAt.get(runId) === id) cutoffs.set(runId, sourceSeq + 1)
      return
    }
    if (event.method === "custom" && event.params.data.name === "b4.history") {
      const payload = event.params.data.payload as { removedRunIds?: unknown }
      if (Array.isArray(payload?.removedRunIds))
        for (const id of payload.removedRunIds) removed.add(id)
      return
    }
    if (event.method === "values" && !namespace.length && includeValues) {
      const data = event.params.data as { messages?: readonly B4Message[] } | null
      if (Array.isArray(data?.messages)) {
        const tail = data.messages.at(-1)?.id
        if (runId && tail) lastMessage.set(runId, tail)
        for (const message of data.messages) {
          if (!message.id || checkpointIds.has(message.id)) continue
          checkpointIds.add(message.id)
          if (!runId || message.role !== "assistant") continue
          const turn = answers.get(runId) ?? []
          turn.push(message)
          answers.set(runId, turn)
        }
      }
      return
    }
    if (!runId) return
    const turnId = (event.b4 as { turnId?: string })?.turnId
    if (!turnId) unavailable()
    const base = { namespace, runId, turnId, sourceSeq, effectsUncertain: false }
    const key = (type: string, id: string) => JSON.stringify([runId, namespace, type, id])
    if (event.method === "tools") {
      const data = event.params.data
      const id = data.toolCallId
      const address = key("tool", id)
      const previous = latest.get(address)?.payload as Record<string, unknown> | undefined
      const closed = data.event === "tool-finished" || data.event === "tool-error"
      latest.set(address, {
        ...base,
        id,
        type: "tool",
        state: closed ? (data.event === "tool-error" ? "failed" : "completed") : "open",
        effectsUncertain: !closed || data.event === "tool-error",
        payload: {
          ...previous,
          v: 1,
          kind: "server",
          toolCallId: id,
          status: closed ? (data.event === "tool-error" ? "failed" : "completed") : "running",
          ...(data.event === "tool-started"
            ? {
                label: data.toolName.slice(0, 120),
                startedAt: event.params.timestamp,
                input: data.input,
              }
            : {}),
          ...(data.event === "tool-finished"
            ? { output: data.output, settledAt: event.params.timestamp }
            : {}),
          ...(data.event === "tool-output-delta"
            ? { output: String(previous?.output ?? "") + data.delta }
            : {}),
          ...(data.event === "tool-error"
            ? { error: { message: data.message }, settledAt: event.params.timestamp }
            : {}),
        },
      })
    }
    if (event.method === "messages") {
      const data = event.params.data
      const target = JSON.stringify([runId, namespace])
      if (data.event === "message-start") {
        const draft = {
          id: data.id,
          // Capture the anchor at message start. A later checkpoint or turn
          // must not move an interrupted draft to the end of the conversation.
          after: lastMessage.get(runId),
          role: fromAspMessageRole(data.role),
          blocks: new Map<number, Block>(),
          namespace,
          runId,
        }
        writing.set(target, draft)
        messages.set(key("message", data.id), draft)
      }
      const draft = writing.get(target)
      if (!draft) return
      if (data.event === "content-block-start" || data.event === "content-block-finish") {
        draft.blocks.set(data.index, data.content)
      } else if (data.event === "content-block-delta") {
        const block = draft.blocks.get(data.index)
        if (block) draft.blocks.set(data.index, updateBlock(block, data.delta))
      }
      const state =
        data.event === "message-finish" ? "completed" : data.event === "error" ? "failed" : "open"
      latest.set(key("message", draft.id), {
        ...base,
        id: draft.id,
        type: "message",
        state,
        payload: { messageId: draft.id },
      })
      if (state !== "open") writing.delete(target)
    }
    if (event.method !== "custom") return
    const { name, payload } = event.params.data
    if (name === "b4.activity") {
      const item = payload as Activity
      if (
        !item ||
        typeof item.id !== "string" ||
        item.runId !== runId ||
        item.turnId !== turnId ||
        item.sourceSeq !== sourceSeq
      )
        unavailable()
      latest.set(
        key(item.type, item.id),
        item.type === "message" ? { ...item, payload: { messageId: item.id } } : item,
      )
    }
    if (name === "b4.input") {
      const input = payload as { inputId: string; disposition: string }
      latest.set(key("input", input.inputId), {
        ...base,
        type: "input",
        id: input.inputId,
        state:
          input.disposition === "applied"
            ? "completed"
            : input.disposition === "accepted"
              ? "open"
              : "cancelled",
        payload,
      })
    }
    if (name === "b4.run") {
      const run = payload as {
        phase: string
        reason?: string
        effectsUncertain: boolean
        status: string
      }
      if (run.phase !== "settled") return
      for (const [address, item] of latest) {
        if (item.runId !== runId || item.state !== "open") continue
        if (run.reason === "permission" && item.type === "tool") continue
        latest.set(address, {
          ...item,
          sourceSeq,
          state: "interrupted",
          effectsUncertain: item.effectsUncertain || run.effectsUncertain,
        })
      }
      latest.set(key("outcome", runId), {
        ...base,
        id: runId,
        type: "outcome",
        state:
          run.status === "success"
            ? "completed"
            : run.status === "error"
              ? "failed"
              : "interrupted",
        effectsUncertain: run.effectsUncertain,
        payload: { v: 1, status: run.status, reason: run.reason },
      })
    }
  }
  async function scan(visit: (record: RuntimeJournalRecord) => void) {
    let seq = 0
    while (seq < throughSeq) {
      const records = await historyPage(tx, cut, seq, 64)
      if (!records.length) break
      for (const record of records) {
        visit(record)
        seq = record.seq
      }
    }
  }
  // A frozen cursor can predate the next checkpoint of the same active Run.
  // Only a child already committed at the cursor's watermark closes a branch.
  if (options.frozen && stopAt.size) {
    const closed = new Set<string>()
    await scan(({ ownerRunId, namespace, event }) => {
      if (
        ownerRunId &&
        !namespace.length &&
        event.method === "checkpoints" &&
        stopAt.has(ownerRunId) &&
        stopAt.get(ownerRunId) === event.params.data.parentId
      )
        closed.add(ownerRunId)
    })
    for (const owner of stopAt.keys()) if (!closed.has(owner)) stopAt.delete(owner)
  }
  await scan(apply)
  for (const runId of stopAt.keys())
    if (!cutoffs.has(runId)) throw new ProtocolError("history_expired")
  // LangChain's stream identity is the model invocation ID. Its checkpoint
  // can carry a different provider ID. Match only new answers of that Run,
  // one-to-one in emission order. Keep the activity ID stable across recovery.
  const draftIds = new Set([...messages.values()].map((message) => message.id))
  for (const [address, draft] of messages) {
    if (draft.namespace.length || removed.has(draft.runId)) continue
    const content = [...draft.blocks.entries()].sort(([a], [b]) => a - b).map(([, block]) => block)
    if (checkpointIds.has(draft.id)) continue
    const activity = latest.get(address)
    if (activity?.state === "completed" && draft.role === "assistant") {
      const text = plainText(content)
      const match = text
        ? answers
            .get(draft.runId)
            ?.find(
              (message) =>
                message.id && !draftIds.has(message.id) && plainText(message.content) === text,
            )
        : undefined
      if (match?.id) {
        draftIds.add(match.id)
        latest.set(address, { ...activity, payload: { messageId: match.id } })
        continue
      }
    }
    options.recover?.({ id: draft.id, role: draft.role, content }, draft.after)
  }
  return [...latest.values()]
    .filter((item) => !item.runId || !removed.has(item.runId))
    .sort((a, b) => a.sourceSeq - b.sourceSeq)
}
