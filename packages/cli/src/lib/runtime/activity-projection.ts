import type {
  Activity,
  B4Message,
  RuntimeJournalRecord,
  RuntimeTransaction,
} from "@b4run/sdk/agent-protocol"
import { ProtocolError } from "../dev/protocol/errors.js"
import { fromAspMessageRole } from "../dev/protocol/messages.js"

type Block = { type: string; [key: string]: unknown }
type MessageDraft = {
  readonly id: string
  readonly role: B4Message["role"]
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

function unavailable(): never {
  throw new ProtocolError("storage_unavailable")
}

/** Reduce only durable facts at the selected watermark. Keep partial output
 * outside the checkpoint so reconnecting does not mutate graph state. */
export async function activities(
  tx: RuntimeTransaction,
  throughSeq: number,
  recoveredMessages?: B4Message[],
): Promise<Activity[]> {
  const latest = new Map<string, Activity>()
  const messages = new Map<string, MessageDraft>()
  const writing = new Map<string, MessageDraft>()
  const removed = new Set<string>()
  function apply(record: RuntimeJournalRecord) {
    const { event, namespace, ownerRunId: runId, seq: sourceSeq } = record
    if (event.method === "custom" && event.params.data.name === "b4.history") {
      const payload = event.params.data.payload as { removedRunIds?: unknown }
      if (Array.isArray(payload?.removedRunIds))
        for (const id of payload.removedRunIds) removed.add(id)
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
  let seq = 0
  while (seq < throughSeq) {
    const records = await tx.journal.read(seq, Math.min(64, throughSeq - seq))
    if (!records.length) throw new ProtocolError("history_expired")
    for (const record of records) {
      if (record.seq !== ++seq) throw new ProtocolError("history_expired")
      if (record.seq > throughSeq) break
      apply(record)
    }
  }
  if (recoveredMessages)
    for (const draft of messages.values()) {
      if (draft.namespace.length || removed.has(draft.runId)) continue
      const content = [...draft.blocks.entries()]
        .sort(([a], [b]) => a - b)
        .map(([, block]) => block)
      recoveredMessages.push({ id: draft.id, role: draft.role, content })
    }
  return [...latest.values()]
    .filter((item) => !item.runId || !removed.has(item.runId))
    .sort((a, b) => a.sourceSeq - b.sourceSeq)
}
