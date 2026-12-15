import type {
  AspAgentStatus,
  AspAgentTreeNode,
  AspCheckpointSummary,
  AspCommandResponse,
  B4Command,
  RuntimeCheckpointRecord,
  RuntimeNamespaceRecord,
  RuntimeRunRecord,
  RuntimeSnapshot,
  RuntimeTransaction,
} from "@b4run/sdk/agent-protocol"
import { historyPage } from "../../runtime/journal-history.js"
import { checkProtocolOutput } from "../../runtime/protocol-limits.js"
import {
  createProtocolThreadReader,
  type ProtocolThreadOptions,
} from "../../runtime/thread-resources.js"
import { ProtocolError } from "./errors.js"

type ReadCommand = Extract<
  B4Command,
  { method: "state.get" | "state.listCheckpoints" | "agent.getTree" }
>

function same(left: readonly string[], right: readonly string[]) {
  return left.length === right.length && left.every((part, index) => part === right[index])
}

function status(row: RuntimeRunRecord): AspAgentStatus {
  if (row.metadata.phase === "accepted") return "started"
  if (row.metadata.phase === "running") return "running"
  if (row.run.status === "success") return "completed"
  if (row.run.status === "interrupted") return "interrupted"
  return "failed"
}

function tree(
  row: RuntimeRunRecord,
  bindings: readonly RuntimeNamespaceRecord[],
): AspAgentTreeNode {
  type Node = AspAgentTreeNode & { children: AspAgentTreeNode[] }
  if (!row.run.agent_id) throw new ProtocolError("storage_unavailable")
  const root: Node = {
    namespace: [],
    graphName: row.run.agent_id,
    status: status(row),
    children: [],
  }
  const nodes = new Map<string, Node>([["[]", root]])
  const selected = bindings
    .filter((entry) => entry.runId === row.run.run_id)
    .sort((a, b) => a.namespace.length - b.namespace.length)
  for (const entry of selected) {
    const parent = nodes.get(JSON.stringify(entry.namespace.slice(0, -1)))
    if (!parent) throw new ProtocolError("storage_unavailable")
    // A closed namespace alone does not attest successful completion.
    if (entry.status === "closed") throw new ProtocolError("not_supported")
    const node: Node = {
      namespace: entry.namespace,
      graphName: entry.agentId,
      status: entry.status === "running" ? "running" : "interrupted",
      children: [],
    }
    parent.children.push(node)
    nodes.set(JSON.stringify(node.namespace), node)
  }
  return root
}

/** Checkpoint IDs and order come from visible ancestry. Times and steps must
 * come from committed checkpoint facts, never inferred from UUIDs or wall time. */
async function summaries(
  tx: RuntimeTransaction,
  cut: RuntimeSnapshot,
  selected: readonly RuntimeCheckpointRecord[],
  signal: AbortSignal,
) {
  const wanted = new Map(selected.map((entry) => [entry.state.checkpoint.checkpoint_id, entry]))
  const facts = new Map<string, AspCheckpointSummary>()
  let cursor = 0
  while (facts.size < wanted.size) {
    signal.throwIfAborted()
    const page = await historyPage(tx, cut, cursor, 16)
    if (!page.length) throw new ProtocolError("history_expired")
    for (const { event, seq } of page) {
      cursor = seq
      if (event.method !== "checkpoints") continue
      const {
        namespace,
        timestamp,
        data: { id, step },
      } = event.params
      const checkpoint = wanted.get(id)
      if (checkpoint && same(checkpoint.namespace, namespace))
        facts.set(id, { id, step, timestamp: new Date(timestamp).toISOString() })
    }
  }
  return selected.map((row) => {
    const summary = facts.get(row.state.checkpoint.checkpoint_id)
    if (!summary) throw new ProtocolError("history_expired")
    return summary
  })
}

export async function readCommand(
  service: ProtocolThreadOptions,
  request: Request,
  threadId: string,
  command: ReadCommand,
): Promise<AspCommandResponse> {
  const read = createProtocolThreadReader(service)
  const operation = command.method
  return read(request, threadId, operation, async (tx, cut) => {
    const success = (result: AspCommandResponse["result"]): AspCommandResponse => ({
      type: "success",
      id: command.id,
      result,
      meta: { appliedThroughSeq: cut.throughSeq },
    })
    const bindings = await tx.nativeNamespaces.list()
    const runId = cut.thread.currentRunId
    if (command.method === "agent.getTree") {
      const selected = command.params.runId ?? runId
      const row = cut.runs.find((entry) => entry.run.run_id === selected)
      if (!row) throw new ProtocolError("not_found", { resource: "run" })
      return success({ tree: tree(row, bindings) })
    }
    const checkpoints = new Map(
      cut.checkpoints
        .filter((row) => !row.masked)
        .map((row) => [row.state.checkpoint.checkpoint_id, row]),
    )
    const namespace = command.params.namespace ?? []
    const binding = bindings.find(
      (entry) => entry.runId === runId && same(entry.namespace, namespace),
    )
    if (namespace.length && !binding)
      throw new ProtocolError("not_found", { resource: "namespace" })
    const head = binding ? binding.checkpointId : cut.thread.headCheckpointId
    const checkpoint = head && checkpoints.get(head)
    if (head && (!checkpoint || !same(checkpoint.namespace, namespace)))
      throw new ProtocolError("history_changed")
    if (command.method === "state.get") {
      if (binding && !checkpoint) throw new ProtocolError("not_found", { resource: "checkpoint" })
      const source = binding && checkpoint ? checkpoint.state : cut.thread.thread
      const state = { ...source.values, ...(source.messages ? { messages: source.messages } : {}) }
      const keys = command.params.keys && new Set(command.params.keys)
      const values = keys
        ? Object.fromEntries(Object.entries(state).filter(([key]) => keys.has(key)))
        : state
      const result = { values, ...(head ? { checkpoint: { id: head } } : {}) }
      checkProtocolOutput(result, service.protocolLimits?.snapshotBytes)
      return success(result)
    }
    const { limit = 10, before } = command.params
    const selected: RuntimeCheckpointRecord[] = []
    let cursor = head,
      found = before === undefined
    const seen = new Set<string>()
    while (cursor && (!found || selected.length < limit)) {
      const row = checkpoints.get(cursor)
      if (!row || seen.has(cursor) || !same(row.namespace, namespace))
        throw new ProtocolError("history_changed")
      seen.add(cursor)
      if (found) selected.push(row)
      else if (before === cursor) found = true
      cursor = row.parentCheckpointId
    }
    if (!found) throw new ProtocolError("not_found", { resource: "checkpoint" })
    return success({ checkpoints: await summaries(tx, cut, selected, request.signal) })
  })
}
