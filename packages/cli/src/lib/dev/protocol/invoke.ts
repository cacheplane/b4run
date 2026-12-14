import { agentBackendAdapter } from "@b4run/langchain/internal/runtime"
import { APPROVAL_GRANT_MINTER_KEY } from "@b4run/sdk"
import type { AspMessagesData, RunWaitResponse } from "@b4run/sdk/agent-protocol"
import {
  createRuntimeCheckpointSaver,
  runtimeNativePermissionBinding,
  runtimeNativeProtectedProposal,
} from "../../runtime/checkpoint-saver.js"
import {
  bindProtocolAgentExecution,
  getPreparedRouteModules,
  invokeProtocolCompiledAgent,
  materializeResolvedRouteGraph,
  protocolCompiledAgent,
  streamResolvedRoute,
} from "../../runtime/execute-route-core.js"
import type { ExecutionHostOptions } from "../../runtime/executor.js"
import { createActiveInputBoundary } from "../../runtime/inputs.js"
import {
  type PermissionProposal,
  type PermissionService,
  parkPermissions,
} from "../../runtime/permissions.js"
import { ProtocolError } from "./errors.js"
import { normalizeProtocolOutput } from "./input.js"
import { mergePublicMessages, parsePublicMessages, toPublicMessage } from "./messages.js"
import type { ProtocolBoot } from "./routes.js"
import type { ProtocolServices } from "./services.js"

export async function resolvedProtocolGraph(options: ProtocolBoot, agentId: string) {
  const route = options.registry.lookup(agentId)
  if (route?.mode !== "agent") throw new ProtocolError("not_supported")
  const prepared = await getPreparedRouteModules(
    {
      appRoot: options.appRoot,
      routeFile: route.routeFile,
      routeId: route.routeId,
    },
    options.boot?.bootFallbacks,
  )
  if (prepared.module.kind !== "agent") throw new ProtocolError("not_supported")
  return protocolCompiledAgent(prepared.module.entry)
}

type Invocation = Parameters<ExecutionHostOptions["invoke"]>[0]
type NativeGraph = {
  getState(config: unknown): Promise<{
    config: { configurable: { checkpoint_id: string } }
    tasks: readonly {
      id: string
      interrupts: readonly { id: string; value: Record<string, unknown> }[]
    }[]
  }>
}

// A stateful tool can return a LangGraph Command. Only its matching tool
// message is public. Private state updates must never enter the journal.
function publicToolOutput(output: unknown, id: string) {
  if (!output || typeof output !== "object") return output ?? null
  if ("update" in output) {
    const messages = (output.update as { messages?: unknown })?.messages
    if (!Array.isArray(messages)) return null
    const match = [...messages].reverse().find((m) => m?.tool_call_id === id)
    return match ? toPublicMessage(match).content : null
  }
  return "getType" in output ? toPublicMessage(output).content : output
}

export async function invokeProtocolRoute(
  options: ProtocolBoot,
  context: Invocation,
  permissions: PermissionService,
  stateFields: NonNullable<ProtocolServices["stateFields"]>,
): Promise<RunWaitResponse> {
  const { store, run: row, signal, stopSignal } = context
  const { run } = row
  const route = run.agent_id && options.registry.lookup(run.agent_id)
  if (!route) throw new ProtocolError("not_found")
  const threadId = await store.transaction(async (tx) => tx.scope.threadId),
    runId = run.run_id
  const invocationConfig = {
    ...(run.config?.tags ? { tags: run.config.tags } : {}),
    ...(run.config?.recursion_limit !== undefined
      ? { recursionLimit: run.config.recursion_limit }
      : {}),
  }
  const compiled =
    route.mode === "agent" && (await resolvedProtocolGraph(options, route.assistantId))
  if (compiled && row.metadata.previousRunId) throw new ProtocolError("not_supported")
  if (compiled && compiled.kind === "compiled") {
    const checkpointer = createRuntimeCheckpointSaver({
      store,
      runId,
      namespace: [],
      publicStateFields: compiled.outputChannels,
    })
    await invokeProtocolCompiledAgent(compiled, {
      store,
      runId,
      agentId: route.assistantId,
      checkpointer,
      signal,
      stopSignal,
      invocationConfig,
      input: run.input,
    })
    // Read only the committed, owner-bound public projection. Never send the
    // graph's internal channels or native serialization to the caller.
    return store.transaction(async (tx) => {
      const thread = await tx.thread.get()
      const head = thread?.headCheckpointId && (await tx.checkpoints.get(thread.headCheckpointId))
      if (
        !head ||
        head.ownerRunId !== runId ||
        head.masked ||
        head.projection?.agentId !== route.assistantId
      )
        throw new ProtocolError("storage_unavailable")
      return {
        values: head.state.values,
        ...(head.state.messages ? { messages: parsePublicMessages(head.state.messages) } : {}),
      }
    })
  }
  const boundary = createActiveInputBoundary({
    store,
    runId,
    namespace: [],
    namespaceGeneration: runId,
  })
  const fields = (await stateFields(route.assistantId)).map((field) => field.name)
  const checkpointer = createRuntimeCheckpointSaver({
    store,
    runId,
    namespace: [],
    commitInputs: boundary.commitInputs,
    activeInput: boundary.activeInput,
    publicStateFields: fields,
  })
  const prepared = {
    ...options.boot,
    appRoot: options.appRoot,
    ...route,
    sandboxThreadId: "protocol-" + row.metadata.generation,
    threadId,
    signal,
    stopSignal,
    checkpointer,
    activeInput: boundary.activeInput,
    ...(row.principal ? { principal: row.principal } : {}),
    ...(row.middlewareContext ? { middlewareContext: row.middlewareContext } : {}),
    ...(options.registry.manifest ? { routeManifest: options.registry.manifest } : {}),
    ...(options.threadsStore ? { threadsStore: options.threadsStore } : {}),
    ...(options.permissionsStore ? { permissionsStore: options.permissionsStore } : {}),
    ...(options.memoryStore ? { memoryStore: options.memoryStore } : {}),
    ...(options.sandboxManager ? { sandboxManager: options.sandboxManager } : {}),
  }
  let output: unknown
  if (route.mode !== "agent" || compiled) {
    for await (const chunk of streamResolvedRoute({
      ...prepared,
      invocationConfig,
      input: run.input,
    }))
      if (chunk.type === "done" && "output" in chunk) output = chunk.output
      else if (chunk.type === "error") throw new Error("Protocol route failed")
    return normalizeProtocolOutput(output)
  }
  const entry = await materializeResolvedRouteGraph(prepared)
  const continuation = row.metadata.previousRunId
    ? await permissions.prepareNativeContinuation(store, checkpointer, runId)
    : undefined
  const minter = permissions.createNativeParkMinter(store, checkpointer, runId)
  const config = {
    ...invocationConfig,
    configurable: {
      ...run.config?.configurable,
      thread_id: threadId,
      checkpoint_ns: "",
      ...continuation?.configurable,
      ...minter.configurable,
      ...(minter.minter ? { [APPROVAL_GRANT_MINTER_KEY]: minter.minter } : {}),
    },
    signal,
    durability: "sync",
  }
  await bindProtocolAgentExecution({ store, runId, checkpointer, entry, config })
  const fork = await store.transaction(async (tx) =>
    (await tx.receipts.list()).some(
      (r) =>
        r.receipt.runId === runId &&
        r.operation?.method === "state.fork" &&
        r.operation.resolved.forkContinuation === true,
    ),
  )
  const publish = async (...events: AspMessagesData[]) =>
    store.transaction(async (tx) => {
      for (const data of events)
        await tx.journal.append({
          namespace: [],
          ownerRunId: runId,
          event: {
            type: "event",
            method: "messages",
            params: { namespace: [], timestamp: Date.now(), data },
          },
        })
    })
  let interrupted = false,
    text = ""
  let messageId: string | undefined
  const finishMessage = async () => {
    if (text)
      await publish(
        { event: "content-block-finish", index: 0, content: { type: "text", text } },
        { event: "message-finish" },
      )
    text = ""
    messageId = undefined
  }
  for await (const value of agentBackendAdapter.stream(
    entry,
    continuation?.input ?? (fork ? { messages: [] } : run.input),
    { signal, stopSignal },
  )) {
    const chunk = value as { type: string; data: unknown; messageId?: string }
    if (chunk.type === "token" && typeof chunk.data === "string" && chunk.data) {
      if (text && chunk.messageId !== messageId) await finishMessage()
      messageId = chunk.messageId
      if (!text)
        await publish(
          { event: "message-start", id: chunk.messageId ?? crypto.randomUUID(), role: "ai" },
          { event: "content-block-start", index: 0, content: { type: "text", text: "" } },
        )
      text += chunk.data
      await publish({
        event: "content-block-delta",
        index: 0,
        delta: { type: "text-delta", text: chunk.data },
      })
    } else if (chunk.type === "message_end") await finishMessage()
    else if (chunk.type === "done") output = chunk.data
    else if (chunk.type === "interrupt") interrupted = true
    else if (chunk.type === "usage") {
      await store.transaction(async (tx) => {
        await tx.journal.append({
          namespace: [],
          ownerRunId: runId,
          event: {
            type: "event",
            method: "custom",
            params: {
              namespace: [],
              timestamp: Date.now(),
              data: { name: "usage", payload: chunk.data },
            },
          },
        })
      })
    } else if (chunk.type === "tool_call" || chunk.type === "tool_result") {
      await finishMessage()
      const tool = chunk.data as { id?: string; name: string; input?: unknown; output?: unknown }
      const toolCallId = tool.id ?? tool.name
      const data =
        chunk.type === "tool_call"
          ? {
              event: "tool-started" as const,
              toolCallId,
              toolName: tool.name,
              input: tool.input ?? null,
            }
          : {
              event: "tool-finished" as const,
              toolCallId,
              toolName: tool.name,
              output: publicToolOutput(tool.output, toolCallId),
            }
      await store.transaction(async (tx) => {
        await tx.journal.append({
          namespace: [],
          ownerRunId: runId,
          event: {
            type: "event",
            method: "tools",
            params: { namespace: [], timestamp: Date.now(), data },
          },
        })
      })
    }
  }
  await finishMessage()
  if (interrupted) {
    const state = await (entry as NativeGraph).getState(config)
    const proposals: PermissionProposal[] = []
    const permissionsStore =
      typeof options.permissionsStore === "function"
        ? await options.permissionsStore()
        : options.permissionsStore
    const scoped = options.sandboxManager?.threadPermissions(prepared.sandboxThreadId)
    const ttlMs = options.approvalGrants?.mode === "off" ? undefined : options.approvalGrants?.ttlMs
    const expiresAt = ttlMs === undefined ? undefined : new Date(Date.now() + ttlMs).toISOString()
    for (const task of state.tasks)
      for (const interrupt of task.interrupts) {
        const { interruptId, grant: _grant, ...request } = interrupt.value
        if (typeof interruptId !== "string") throw new ProtocolError("not_supported")
        const nativeBinding = await runtimeNativePermissionBinding(
          checkpointer,
          state.config.configurable.checkpoint_id,
          task.id,
          interrupt.id,
        )
        proposals.push({
          namespace: [],
          interruptId,
          request,
          ...(expiresAt ? { expiresAt } : {}),
          allowAlways: Boolean(
            scoped ? scoped.grants.rememberedRules : permissionsStore?.rememberedRules,
          ),
          protectedProposal: runtimeNativeProtectedProposal(checkpointer, nativeBinding),
          nativeBinding,
        })
      }
    await store.transaction((tx) =>
      parkPermissions(tx, runId, proposals, options.approvalGrants?.mode ?? "off", checkpointer),
    )
    return {}
  }
  const result = normalizeProtocolOutput(output, { messages: true })
  if (result.messages)
    await store.transaction(async (tx) => {
      const thread = await tx.thread.get()
      if (!thread || thread.currentRunId !== runId) throw new ProtocolError("stale_generation")
      await tx.thread.put({
        ...thread,
        revision: thread.revision + 1,
        thread: {
          ...thread.thread,
          messages: mergePublicMessages(
            parsePublicMessages(thread.thread.messages ?? []),
            parsePublicMessages(result.messages),
          ),
        },
      })
    })
  return result
}
