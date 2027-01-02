import { type B4AgentStreamChunk, fromRunAgentInput } from "@b4run/ag-ui"
import { CLIENT_TOOL_PREFIX } from "@b4run/core"
import { formatDroppedPartsWarning, pickDroppedPartsReport } from "@b4run/langchain"
import { agentBackendAdapter, prepareNativeAgentInput } from "@b4run/langchain/internal/runtime"
import {
  APPROVAL_GRANT_MINTER_KEY,
  B4_STEP_KEY,
  type B4ToolStep,
  CLIENT_TOOL_RECORDER_KEY,
  readToolStep,
} from "@b4run/sdk"
import type { AspMessagesData, RunWaitResponse } from "@b4run/sdk/agent-protocol"
import { Command } from "@langchain/langgraph"
import type { AdmissionServiceOptions } from "../../runtime/admission.js"
import {
  bindRuntimeClientContinuation,
  createRuntimeCheckpointSaver,
  runtimeNativePermissionBinding,
  runtimeNativeProtectedProposal,
} from "../../runtime/checkpoint-saver.js"
import {
  bindProtocolAgentExecution,
  getPreparedRouteModules,
  invokeProtocolCompiledAgent,
  materializeResolvedRouteGraph,
  prepareStoppedCheckpointRebind,
  protocolCompiledAgent,
  streamResolvedRoute,
} from "../../runtime/execute-route-core.js"
import type { ExecutionHostOptions } from "../../runtime/executor.js"
import { createActiveInputBoundary } from "../../runtime/inputs.js"
import { nativeClientTools } from "../../runtime/native-client-tools.js"
import type { NativeSubmission } from "../../runtime/native-submission.js"
import {
  type PermissionProposal,
  type PermissionService,
  parkPermissions,
} from "../../runtime/permissions.js"
import { createRouteAssistantId, routeParamNames } from "../../runtime/route-identity.js"
import type { StreamChunk } from "../../runtime/stream-types.js"
import { stoppedResponses } from "../../runtime/thread-projection.js"
import { notifyDevRunFinished } from "../../signals/dev-run-notifier.js"
import { warnBracketedCall } from "../bracketed-call.js"
import {
  AnsweredRunError,
  createMiddlewareAfterGuard,
  MiddlewareAfterError,
  type MiddlewareAfterGuard,
} from "../middleware-after.js"
import type { RuntimeRegistryEntry } from "../runtime-registry-core.js"
import { ProtocolError } from "./errors.js"
import { normalizeProtocolOutput } from "./input.js"
import { mergePublicMessages, parsePublicMessages, toPublicMessage } from "./messages.js"
import type { ProtocolBoot } from "./routes.js"
import type { ProtocolServices } from "./services.js"
import { groupRunText } from "./text-deltas.js"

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

const nativeChunkTypes = new Set([
  "token",
  "message_end",
  "message_annotations",
  "reasoning",
  "tool_call",
  "tool_call_args",
  "tool_result",
  "usage",
  "content_parts_dropped",
  "step",
  "plan_update",
  "start",
  "end",
])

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
function toolMessage(output: object, id: string): object | undefined {
  if (!("update" in output)) return "getType" in output ? output : undefined
  const messages = (output.update as { messages?: unknown })?.messages
  if (!Array.isArray(messages)) return undefined
  return [...messages].reverse().find((m) => m?.tool_call_id === id)
}

function publicToolOutput(output: unknown, id: string) {
  if (!output || typeof output !== "object") return output ?? null
  const message = toolMessage(output, id)
  if (message) return toPublicMessage(message).content
  return "update" in output ? null : output
}

const NO_REASON = "Tool call did not finish"

/** A failed call's step, or `undefined` for any other result. The journal keeps
 * a result's content, not its message, so the failure is read off here. A tool
 * that threw stamped its step on the message. A call refused before its tool
 * started has no stamp, and its text is the reason. */
function failedToolStep(output: unknown, id: string): B4ToolStep | undefined {
  const message = output && typeof output === "object" ? toolMessage(output, id) : undefined
  if (!message) return undefined
  const { status, content, additional_kwargs } = message as {
    readonly status?: unknown
    readonly content?: unknown
    readonly additional_kwargs?: Readonly<Record<string, unknown>>
  }
  const stamped = readToolStep(additional_kwargs?.[B4_STEP_KEY], id)
  if (stamped?.status === "failed") {
    const { toolCallId: _, ...step } = stamped
    return { ...step, status: "failed" }
  }
  if (status !== "error") return undefined
  const text = typeof content === "string" ? content : ""
  return { v: 1, kind: "server", status: "failed", error: { message: text || NO_REASON } }
}

/** The tools-channel fact for a result: an error for a call that failed. */
function toolSettled(result: unknown, toolCallId: string, toolName: string) {
  const output = publicToolOutput(result, toolCallId)
  if (!failedToolStep(result, toolCallId))
    return { event: "tool-finished" as const, toolCallId, toolName, output }
  const message = typeof output === "string" ? output : JSON.stringify(output)
  return { event: "tool-error" as const, toolCallId, toolName, message: message || NO_REASON }
}

/** The client's rejection text, whether or not the graph finished behind it. */
function rejectionMessage(error: unknown): string | undefined {
  try {
    const cause = error instanceof AnsweredRunError ? error.cause : error
    return cause instanceof MiddlewareAfterError ? cause.message : undefined
  } catch {
    // Not something this runtime threw: `instanceof` throws for a revoked Proxy.
    return undefined
  }
}

// Apply the native final-message hook once upstream of both projections.
async function* guardedChunks(
  source: AsyncIterable<unknown>,
  guard: MiddlewareAfterGuard | undefined,
) {
  if (!guard) {
    yield* source
    return
  }
  async function* raw(): AsyncGenerator<StreamChunk> {
    for await (const value of source) {
      const chunk = value as {
        type: string
        data: unknown
        messageId?: string
      }
      yield chunk.type === "token" ? { ...chunk, type: "chunk" } : chunk
    }
  }
  for await (const chunk of guard.apply(raw()))
    yield chunk.type === "chunk" ? { ...chunk, type: "token" } : chunk
}

// Route params reach tools through `configurable`. Only the address the Run
// recorded fills them, whatever config the caller sent.
function routeConfigurable(route: RuntimeRegistryEntry, row: Invocation["run"]) {
  const names = new Set(routeParamNames(route.routeId))
  return {
    ...Object.fromEntries(
      Object.entries(row.run.config?.configurable ?? {}).filter(([key]) => !names.has(key)),
    ),
    ...route.params,
  }
}

function routeContext(
  options: ProtocolBoot,
  route: RuntimeRegistryEntry,
  row: Invocation["run"],
  threadId: string,
) {
  return {
    appRoot: options.appRoot,
    ...route,
    routeParams: route.params ?? {},
    sandboxThreadId: "protocol-" + row.metadata.generation,
    threadId,
    ...(row.principal ? { principal: row.principal } : {}),
    ...(row.middlewareContext ? { middlewareContext: row.middlewareContext } : {}),
    ...(options.registry.manifest ? { routeManifest: options.registry.manifest } : {}),
    ...(options.threadsStore ? { threadsStore: options.threadsStore } : {}),
    ...(options.permissionsStore ? { permissionsStore: options.permissionsStore } : {}),
    ...(options.memoryStore ? { memoryStore: options.memoryStore } : {}),
    ...(options.sandboxManager ? { sandboxManager: options.sandboxManager } : {}),
  }
}

// Reconstruct the same built-in graph and reducers, without starting inference or a tool.
export function stoppedTurnPreparation(
  options: ProtocolBoot,
  authority: Omit<AdmissionServiceOptions, "failpoint">,
  stateFields: NonNullable<ProtocolServices["stateFields"]>,
): NonNullable<AdmissionServiceOptions["prepareStoppedTurn"]> {
  return async (request, store, threadId, row, admission) => {
    const route = row.run.agent_id && options.registry.lookup(row.run.agent_id)
    if (
      !route ||
      route.mode !== "agent" ||
      (await resolvedProtocolGraph(options, route.assistantId))
    )
      throw new ProtocolError("not_supported")
    const runId = row.run.run_id
    const { activeInput } = createActiveInputBoundary({
      store,
      runId,
      namespace: [],
      namespaceGeneration: runId,
    })
    const checkpointer = createRuntimeCheckpointSaver({
      store,
      runId,
      namespace: [],
      publicStateFields: (await stateFields(route.assistantId)).map((f) => f.name),
    })
    const entry = await materializeResolvedRouteGraph({
      ...options.boot,
      ...routeContext(options, route, row, threadId),
      checkpointer,
      activeInput,
    })
    return prepareStoppedCheckpointRebind({
      ...authority,
      admission,
      request,
      store,
      runId,
      checkpointer,
      adapter: agentBackendAdapter,
      entry,
      config: {
        configurable: { ...routeConfigurable(route, row), thread_id: threadId, checkpoint_ns: "" },
        durability: "sync",
      },
    })
  }
}

export async function invokeProtocolRoute(
  options: ProtocolBoot,
  context: Invocation,
  permissions: PermissionService,
  stateFields: NonNullable<ProtocolServices["stateFields"]>,
  historyKey?: CryptoKey,
): Promise<RunWaitResponse> {
  const { store, run: row, signal, stopSignal, abandoned } = context
  const { run } = row
  const route = run.agent_id && options.registry.lookup(run.agent_id)
  if (!route) throw new ProtocolError("not_found")
  warnBracketedCall(route)
  const threadId = await store.transaction(async (tx) => tx.scope.threadId),
    runId = run.run_id
  const accepted =
    row.metadata.submissionKind === "agui"
      ? await store.transaction(async (tx) => {
          const receipt = (await tx.receipts.list()).find(
            (r) => r.receipt.runId === runId && r.operation?.binding?.kind === "native_creation",
          )
          const value = receipt?.operation?.resolved.native as NativeSubmission | undefined
          if (
            !value ||
            value.agentId !== route.assistantId ||
            value.input.runId !== row.metadata.submissionId
          )
            throw new ProtocolError("storage_unavailable")
          return { value, scopeKey: receipt!.operation!.scopeKey }
        })
      : undefined
  const native = accepted?.value
  const afterHook = native && options.middlewareAfterFor?.(route.routeId)
  const guard =
    native && afterHook
      ? createMiddlewareAfterGuard(afterHook, {
          assistantId: createRouteAssistantId(route.routeId, route.mode),
          routeId: route.routeId,
          params: route.params ?? {},
          threadId: native.input.threadId,
          runId: native.input.runId,
          principal: row.principal,
          context: row.middlewareContext,
          messages: fromRunAgentInput(native.input).messages,
        })
      : undefined
  const client =
    native && accepted ? nativeClientTools(native, threadId, runId, accepted.scopeKey) : undefined
  const clientNames = new Set(native?.clientTools.map((t) => t.name))
  // Never publish raw checkpoints, permission grants or private graph Commands.
  const publishNative = async (chunk: B4AgentStreamChunk) => {
    if (!native) return
    const kind = chunk.type.replace(/^subagent\./, "")
    if (
      !nativeChunkTypes.has(kind) &&
      chunk.type !== "pending_client_tools" &&
      chunk.type !== "middleware_rejected"
    )
      return
    const data = chunk.data as { output?: unknown; id?: string; name?: string } | undefined
    if (chunk.type === "content_parts_dropped" || chunk.type === "subagent.content_parts_dropped") {
      const report = pickDroppedPartsReport(chunk.data)
      if (report) console.warn(formatDroppedPartsWarning({ ...report, routeId: route.assistantId }))
    }
    const named =
      typeof data?.name === "string" &&
      data.name.startsWith(CLIENT_TOOL_PREFIX) &&
      clientNames.has(data.name.slice(CLIENT_TOOL_PREFIX.length))
    const failed = kind === "tool_result" ? failedToolStep(data?.output, data?.id ?? "") : undefined
    const safe =
      data && ["tool_call", "tool_call_args", "tool_result"].includes(kind)
        ? {
            type: chunk.type,
            data: {
              ...data,
              ...(named ? { name: data.name!.slice(CLIENT_TOOL_PREFIX.length) } : {}),
              ...(kind === "tool_result"
                ? {
                    output: publicToolOutput(data.output, data.id ?? ""),
                    ...(failed ? { step: failed } : {}),
                  }
                : {}),
            },
          }
        : {
            type: chunk.type,
            data: chunk.data,
            ...("messageId" in chunk ? { messageId: chunk.messageId } : {}),
          }
    const published: unknown[] = [safe]
    if (failed && data?.id) {
      // The result's text alone cannot tell an error from an answer, so the
      // failed step follows it, as it does on a host without a journal. What is
      // left of a child's result is the child's identity.
      const { id: toolCallId, name: _name, output: _output, ...child } = data
      published.push({
        type: chunk.type.replace("tool_result", "step"),
        data: { ...child, ...failed, toolCallId },
      })
    }
    await store.transaction(async (tx) => {
      const owner = await tx.runs.get(runId)
      if (
        !owner ||
        owner.execution?.fence !== tx.scope.fence ||
        owner.execution.ownerId !== (await tx.executionOwner())
      )
        throw new ProtocolError("stale_generation")
      for (const payload of published)
        await tx.journal.append({
          ownerRunId: runId,
          namespace: [],
          event: {
            type: "event",
            method: "custom",
            params: {
              namespace: [],
              timestamp: Date.now(),
              data: {
                name: "b4.agui",
                payload: JSON.parse(JSON.stringify(payload)),
              },
            },
          },
        })
    })
  }
  const publishRejection = async (error: unknown) => {
    const rejected = rejectionMessage(error)
    if (rejected !== undefined) await publishNative({ type: "middleware_rejected", data: rejected })
  }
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
      ...(guard ? { finalizeAnswer: guard.finalizeAnswer } : {}),
    })
    try {
      guard?.throwIfRefused()
    } catch (error) {
      await publishRejection(error)
      throw error
    }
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
    ...(native?.responseFormat ? { responseFormat: native.responseFormat } : {}),
    ...(native?.clientTools.length ? { clientTools: native.clientTools } : {}),
    ...routeContext(options, route, row, threadId),
    signal,
    stopSignal,
    checkpointer,
    activeInput: boundary.activeInput,
  }
  let output: unknown
  if (route.mode !== "agent" || compiled) {
    const raw = streamResolvedRoute({
      ...prepared,
      abandoned,
      ...(guard ? { finalizeAnswer: guard.finalizeAnswer } : {}),
      invocationConfig,
      input: run.input,
    })
    const source = guard ? guard.apply(raw) : raw
    try {
      for await (const chunk of source) {
        if (chunk.type === "done" && "output" in chunk) output = chunk.output
        else if (chunk.type === "error") throw new Error("Protocol route failed")
        else if ("data" in chunk)
          await publishNative({
            ...chunk,
            type: chunk.type === "chunk" ? "token" : chunk.type,
          })
      }
    } catch (error) {
      await publishRejection(error)
      throw error
    }
    if (native) notifyDevRunFinished({ routeKind: route.mode })
    return normalizeProtocolOutput(output)
  }
  const entry = await materializeResolvedRouteGraph({
    ...prepared,
    ...(guard ? { finalizeAnswer: guard.finalizeAnswer } : {}),
    activeInput: {
      ...boundary.activeInput,
      stoppedResponses: await store.transaction(stoppedResponses),
    },
  })
  const continuation = row.metadata.previousRunId
    ? await permissions.prepareNativeContinuation(store, checkpointer, runId)
    : undefined
  const answer = native?.clientContinuation
  if (answer) await bindRuntimeClientContinuation(checkpointer, store, runId, answer)
  const minter = permissions.createNativeParkMinter(store, checkpointer, runId)
  const config = {
    ...invocationConfig,
    configurable: {
      ...routeConfigurable(route, row),
      thread_id: threadId,
      checkpoint_ns: "",
      ...continuation?.configurable,
      ...minter.configurable,
      ...(client ? { [CLIENT_TOOL_RECORDER_KEY]: client.recorder } : {}),
      ...(minter.minter ? { [APPROVAL_GRANT_MINTER_KEY]: minter.minter } : {}),
    },
    signal,
    durability: "sync",
  }
  await bindProtocolAgentExecution({
    store,
    runId,
    checkpointer,
    entry,
    config,
  })
  // Admission stores omitted fork input as null. For null or missing input,
  // only the receipt distinguishes a continuation from an explicit null.
  const fork =
    (run.input === null || run.input === undefined) &&
    (await store.transaction(async (tx) => {
      const receipts = await tx.receipts.list()
      return receipts.some(
        (r) =>
          r.receipt.runId === runId &&
          r.operation?.method === "state.fork" &&
          r.operation.resolved.forkContinuation === true,
      )
    }))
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
        {
          event: "content-block-finish",
          index: 0,
          content: { type: "text", text },
        },
        { event: "message-finish" },
      )
    text = ""
    messageId = undefined
  }
  const preparedInput =
    native && !continuation && !answer
      ? prepareNativeAgentInput(entry, run.input)
      : { input: run.input, warning: undefined }
  if ("warning" in preparedInput && preparedInput.warning)
    await publishNative(preparedInput.warning)
  const input = answer
    ? new Command({
        resume: {
          ...(continuation?.input.resume as Record<string, unknown>),
          ...answer.resume,
        },
        ...(native?.input.messages.at(-1)?.role === "user"
          ? { update: run.input as Record<string, unknown> }
          : {}),
      })
    : (continuation?.input ?? (fork ? { messages: [] } : preparedInput.input))
  const source = agentBackendAdapter.stream(entry, input, {
    signal,
    stopSignal,
  })
  try {
    // A Run with no native turn has no hook to hold its text for, so its tokens
    // are grouped before they reach the journal.
    const chunks = native ? source : groupRunText(source as AsyncIterable<B4AgentStreamChunk>)
    for await (const value of guardedChunks(chunks, guard)) {
      const chunk = value as {
        type: string
        data: unknown
        messageId?: string
      }
      await publishNative(chunk)
      if (chunk.type === "token" && typeof chunk.data === "string" && chunk.data) {
        if (text && chunk.messageId !== messageId) await finishMessage()
        messageId = chunk.messageId
        if (!text)
          await publish(
            {
              event: "message-start",
              id: chunk.messageId ?? crypto.randomUUID(),
              role: "ai",
            },
            {
              event: "content-block-start",
              index: 0,
              content: { type: "text", text: "" },
            },
          )
        text += chunk.data
        await publish({
          event: "content-block-delta",
          index: 0,
          delta: { type: "text-delta", text: chunk.data },
        })
        // A buffered model can keep a synchronous journal busy in microtasks.
        // Let subscriptions and Stop reach the server between durable deltas.
        await new Promise<void>((resolve) => {
          if (typeof setImmediate === "function") setImmediate(resolve)
          else setTimeout(resolve, 0)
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
        const tool = chunk.data as {
          id?: string
          name: string
          input?: unknown
          output?: unknown
        }
        const toolCallId = tool.id ?? tool.name
        const data =
          chunk.type === "tool_call"
            ? {
                event: "tool-started" as const,
                toolCallId,
                toolName: tool.name,
                input: tool.input ?? null,
              }
            : toolSettled(tool.output, toolCallId, tool.name)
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
  } catch (error) {
    await publishRejection(error)
    throw error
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
        if (client?.park(task.id, interrupt.id, interrupt.value)) continue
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
          // Both must hold: the gate's own prompt takes "always" (a tool approved with
          // `allowAlways: false` does not), and a store can remember it.
          allowAlways:
            request.allowAlways !== false &&
            Boolean(scoped ? scoped.grants.rememberedRules : permissionsStore?.rememberedRules),
          protectedProposal: runtimeNativeProtectedProposal(checkpointer, nativeBinding),
          nativeBinding,
        })
      }
    const ids = await store.transaction(async (tx) => {
      const pending = await client?.commit(tx, state.config.configurable.checkpoint_id)
      if (proposals.length)
        await parkPermissions(
          tx,
          runId,
          proposals,
          options.approvalGrants?.mode ?? "off",
          checkpointer,
          { protocolLimits: options.protocolLimits, ...(historyKey ? { historyKey } : {}) },
        )
      return pending
    })
    if (ids?.length) await publishNative({ type: "pending_client_tools", data: ids })
    return {}
  }
  if (client && answer) await store.transaction((tx) => client.commit(tx))
  if (native) notifyDevRunFinished({ routeKind: route.mode })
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
