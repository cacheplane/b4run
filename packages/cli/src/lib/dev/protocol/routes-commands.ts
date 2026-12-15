import type { AspCommandResponse, AspErrorResponse, B4Command } from "@b4run/sdk/agent-protocol"
import { runtimeStorageRegistration } from "../../runtime/storage-host.js"
import { readCommand } from "./command-read.js"
import { commandTarget, resumeParams } from "./command-target.js"
import { ProtocolError, protocolAspError } from "./errors.js"
import { readProtocolBody, requireNoQuery } from "./http.js"
import { canonicalProtocolId, invalid, protocolRecord } from "./metadata.js"
import { withRun } from "./run-access.js"
import type { ProtocolServices } from "./services.js"
import { parseProtocolRequest } from "./validate.js"

export type ProtocolCommandService = Pick<
  ProtocolServices,
  | "protocolLimits"
  | "storage"
  | "deploymentId"
  | "policy"
  | "authorizeAgent"
  | "admission"
  | "permissions"
  | "inputs"
  | "backgroundRuns"
>
type Start = Extract<B4Command, { method: "run.start" }>

/** The head selects a service, never a new execution owner. Resolve retries
 * before selecting the interrupted/active path so an accepted start cannot
 * turn into a permission response or injection after its acknowledgement was lost. */
async function start(
  service: ProtocolCommandService,
  request: Request,
  threadId: string,
  command: Start,
): Promise<AspCommandResponse> {
  const { id, params } = command
  const { assistantId, input, metadata, config } = params
  if (params.langsmithTracer !== undefined) throw new ProtocolError("not_supported")
  const head = await runtimeStorageRegistration(service.storage).readThread(threadId)
  const retry = (method: Parameters<typeof commandTarget>[4]) =>
    commandTarget(service, request, threadId, metadata?.b4, method)
  const initial = await retry("run.create")
  const resume = !initial && (await retry("input.respond"))
  const inject = !initial && (await retry("input.inject"))
  if (resume && inject) throw new ProtocolError("submission_ambiguous")
  const target = resume || inject || head?.currentRunId
  const paused = resume || (!inject && head?.pausedGeneration)
  if (!initial && target && (paused || inject || head?.thread.status === "busy")) {
    const pending = await withRun(
      service,
      request,
      target,
      paused ? "input.respond" : "input.inject",
      async ({ row, live }) => {
        if (row.run.thread_id !== threadId) throw new ProtocolError("not_found")
        if (row.run.agent_id !== assistantId) throw new ProtocolError("invalid_argument")
        if (!paused) return []
        if (!live) throw new ProtocolError("receipt_expired")
        return (await live.tx.pending.list()).filter((entry) => entry.ownerRunId === target)
      },
    )
    if (paused) {
      if (config !== undefined) throw new ProtocolError("approval_changed")
      const accepted = await service.permissions.respond(request, threadId, target, {
        id,
        method: "input.respond",
        params: { ...resumeParams(pending, input), ...(metadata ? { metadata } : {}) },
      })
      return { type: "success", id, result: { runId: accepted.runId }, meta: accepted.responseMeta }
    }
    if (config !== undefined || Object.keys(metadata ?? {}).some((key) => key !== "b4"))
      throw new ProtocolError("not_supported", { feature: "injection" })
    const message =
      typeof input === "string" ? { role: "user", content: input } : protocolRecord(input)
    if (Object.hasOwn(message, "b4")) invalid()
    const accepted = await service.inputs.inject(request, threadId, target, {
      namespace: [],
      message: { ...message, ...(metadata?.b4 ? { b4: metadata.b4 } : {}) },
    })
    return { type: "success", id, result: { runId: accepted.runId }, meta: { b4: accepted.b4 } }
  }
  const accepted = await service.admission.admit(request, {
    thread_id: threadId,
    agent_id: assistantId,
    if_not_exists: "create",
    input,
    ...(config ? { config: { configurable: config } } : {}),
    ...(metadata ? { metadata } : {}),
  })
  return { type: "success", id, result: { runId: accepted.runId }, meta: accepted.responseMeta }
}

async function dispatch(
  service: ProtocolCommandService,
  request: Request,
  threadId: string,
  command: B4Command,
): Promise<AspCommandResponse> {
  const { id, method } = command
  if (method === "state.get" || method === "state.listCheckpoints" || method === "agent.getTree")
    return readCommand(service, request, threadId, command)
  if (method === "state.fork") {
    if (!service.backgroundRuns) throw new ProtocolError("not_supported", { feature: "fork" })
    request.signal.throwIfAborted()
    const accepted = await service.admission.admitFork(request, threadId, command)
    return {
      type: "success",
      id,
      result: { threadId: accepted.threadId, runId: accepted.runId },
      meta: accepted.responseMeta,
    }
  }
  // HTTP subscriptions are scoped to the SSE request. Only a WebSocket owns
  // in-band subscription descriptors.
  if (method !== "run.start" && method !== "input.inject" && method !== "input.respond")
    throw new ProtocolError("not_supported")
  if (!service.backgroundRuns) throw new ProtocolError("not_supported")
  request.signal.throwIfAborted()
  if (method === "run.start") return start(service, request, threadId, command)
  const envelope =
    command.method === "input.inject" ? command.params.message.b4 : command.params.metadata?.b4
  const current = await runtimeStorageRegistration(service.storage).readThread(threadId)
  const target =
    (await commandTarget(service, request, threadId, envelope, method)) ??
    envelope?.expected?.runId ??
    current?.currentRunId
  if (!target)
    throw new ProtocolError("not_found", { resource: method === "input.respond" ? "input" : "run" })
  if (command.method === "input.inject") {
    const result = await service.inputs.inject(request, threadId, target, command.params)
    return { type: "success", id, result }
  }
  const accepted = await service.permissions.respond(request, threadId, target, command)
  return { type: "success", id, result: { runId: accepted.runId, b4: accepted.responseMeta.b4 } }
}

export async function dispatchCommand(
  service: ProtocolCommandService,
  request: Request,
  threadId: string,
  value: unknown,
  subscriptions?: (
    command: Extract<B4Command, { method: `subscription.${string}` }>,
  ) => Promise<AspCommandResponse>,
): Promise<AspCommandResponse | AspErrorResponse> {
  let id: number | null = null
  try {
    const body = protocolRecord(value)
    if (typeof body.id === "number" && Number.isSafeInteger(body.id) && body.id >= 0) id = body.id
    // Admission applies the resolved route policy after exact-retry checks.
    // Structural validation must still reject every protected config key.
    const config =
      body.method === "run.start" || body.method === "state.fork"
        ? protocolRecord(body.params).config
        : undefined
    const command = parseProtocolRequest(
      "command",
      body,
      config === undefined ? {} : { config: { allowedKeys: Object.keys(protocolRecord(config)) } },
    )
    if (
      subscriptions &&
      (command.method === "subscription.subscribe" ||
        command.method === "subscription.unsubscribe" ||
        command.method === "subscription.reconnect")
    )
      return await subscriptions(command)
    return await dispatch(service, request, threadId, command)
  } catch (error) {
    return protocolAspError(error, id)
  }
}

export async function handleCommandRoutes(
  request: Request,
  url: URL,
  service: ProtocolCommandService,
): Promise<Response | undefined> {
  const match = /^\/threads\/([^/]+)\/commands$/.exec(url.pathname)
  if (!match || request.method !== "POST") return
  requireNoQuery(url)
  const threadId = canonicalProtocolId(match[1])
  const body = await readProtocolBody(request)
  return Response.json(await dispatchCommand(service, request, threadId, body))
}
