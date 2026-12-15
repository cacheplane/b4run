import type { RunCancelQuery } from "@b4run/sdk/agent-protocol"
import { runtimeStorageRegistration } from "../../runtime/storage-host.js"
import { commandTarget, resumeParams } from "./command-target.js"
import { ProtocolError, protocolRestError } from "./errors.js"
import { protocolQuery, readProtocolBody, requireEmptyBody, requireNoQuery } from "./http.js"
import { canonicalProtocolId, invalid, parseRequestMetadata, protocolRecord } from "./metadata.js"
import { restRunStream, waitForRun } from "./rest-run-stream.js"
import { deleteRun, publicRun, withRun } from "./run-access.js"
import type { ProtocolServices } from "./services.js"
import { parseProtocolRequest } from "./validate.js"

export type ProtocolRunService = Pick<
  ProtocolServices,
  | "webhooks"
  | "wakeExecution"
  | "admission"
  | "execution"
  | "permissions"
  | "protocolLimits"
  | "storage"
  | "policy"
  | "deploymentId"
  | "authorizeAgent"
  | "executionAvailable"
  | "backgroundRuns"
  | "continueAfterDisconnect"
  | "apSseHeartbeatIntervalMs"
  | "shutdown"
>

function cancelQuery(url: URL): RunCancelQuery {
  const query = protocolQuery(url)
  if (Object.keys(query).some((key) => key !== "wait" && key !== "action")) invalid()
  if (query.wait !== undefined && query.wait !== "true" && query.wait !== "false") invalid()
  return parseProtocolRequest("cancel", { ...query, wait: query.wait === "true" })
}

async function admit(
  service: ProtocolRunService,
  request: Request,
  body: Record<string, unknown>,
  owningStream: boolean,
) {
  const create = () =>
    owningStream
      ? service.admission.admitRestCreation(request, body)
      : service.admission.admit(request, body)
  if (body.thread_id === undefined) return create()
  const threadId = canonicalProtocolId(body.thread_id)
  const metadata = body.metadata === undefined ? undefined : protocolRecord(body.metadata)
  const envelope = metadata?.b4 === undefined ? undefined : parseRequestMetadata(metadata.b4)
  const current = await runtimeStorageRegistration(service.storage).readThread(threadId)
  // A retry of an initial submission must never answer a later permission.
  if (await commandTarget(service, request, threadId, envelope, "run.create")) return create()
  const original = await commandTarget(service, request, threadId, envelope, "input.respond")
  const target = original ?? (current?.pausedGeneration ? current.currentRunId : undefined)
  if (!target) return create()
  // Check the exact parked Run before returning any pause-specific validation failure.
  const pending = await withRun(service, request, target, "input.respond", async ({ live }) => {
    if (!live) return undefined
    if (live.tx.scope.threadId !== threadId) throw new ProtocolError("not_found")
    return (await live.tx.pending.list()).filter((entry) => entry.ownerRunId === target)
  }).catch((error: unknown) => {
    // The old Run can expire before the retry is authorized. Only the exact
    // original operation can resolve this case, never a fresh response.
    if (original && error instanceof ProtocolError && error.code === "result_expired")
      return undefined
    throw error
  })
  if (!pending && !original) throw new ProtocolError("receipt_expired")
  const run = parseProtocolRequest("run", body)
  if (run.messages !== undefined || !Object.hasOwn(body, "input")) invalid()
  if (run.config !== undefined) throw new ProtocolError("approval_changed")
  return service.permissions.respondRest(
    request,
    threadId,
    target,
    pending
      ? {
          command: {
            id: 0,
            method: "input.respond",
            params: {
              ...resumeParams(pending, run.input),
              ...(metadata ? { metadata } : {}),
            },
          },
        }
      : { input: run.input, metadata: metadata ?? {} },
    {
      ...(run.webhook !== undefined ? { webhook: run.webhook } : {}),
      ...(run.agent_id !== undefined ? { agent_id: run.agent_id } : {}),
      ...(body.on_completion !== undefined && run.on_completion
        ? { on_completion: run.on_completion }
        : {}),
      on_disconnect: run.on_disconnect ?? "cancel",
      stream_mode: run.stream_mode ?? "values",
      if_not_exists: run.if_not_exists ?? "reject",
    },
    owningStream,
  )
}

export async function handleRunRoutes(
  request: Request,
  url: URL,
  service: ProtocolRunService,
): Promise<Response | undefined> {
  const path = url.pathname
  if (request.method === "POST" && path === "/runs/search") {
    requireNoQuery(url)
    return Response.json(
      await service.admission.searchRuns(request, await readProtocolBody(request)),
    )
  }
  if (request.method === "POST" && ["/runs", "/runs/wait", "/runs/stream"].includes(path)) {
    requireNoQuery(url)
    const body = protocolRecord(await readProtocolBody(request))
    if (
      service.executionAvailable === false ||
      (body.webhook !== undefined && !service.webhooks) ||
      (path === "/runs" && !service.backgroundRuns) ||
      (body.on_disconnect === "continue" && !service.continueAfterDisconnect)
    )
      throw new ProtocolError("not_supported")
    const stream = path === "/runs/stream"
    request.signal.throwIfAborted()
    const accepted = await admit(service, request, body, stream)
    const { runId } = accepted
    if (stream) {
      // Only the original creation stream may control this execution. A
      // retried POST can recover via GET without acquiring disconnect rights.
      if (accepted.responseMeta.b4.receipt.replayed)
        return Response.json(
          {
            ...protocolRestError(new ProtocolError("submission_already_accepted")),
            metadata: { b4: { ...accepted.responseMeta.b4, runId } },
          },
          { status: 409 },
        )
      return restRunStream(service, request, runId, accepted)
    }
    if (path === "/runs/wait") {
      if (!accepted.responseMeta.b4.receipt.replayed) await service.wakeExecution?.(accepted)
      return Response.json(await waitForRun(service, request, runId))
    }
    return Response.json(
      await withRun(service, request, runId, "run.get", ({ row }) => publicRun(row)),
    )
  }

  const match = /^\/runs\/([^/]+)(?:\/(wait|stream|cancel))?$/.exec(path)
  if (!match || ["wait", "stream", "search"].includes(match[1] ?? "")) return
  const operation = match[2]
  if (request.method === "POST" && operation === "cancel") {
    await requireEmptyBody(request)
    const runId = canonicalProtocolId(match[1])
    const query = cancelQuery(url)
    // Even a waiting caller can disconnect after the durable job commits.
    // Reduced hosts have no independent worker to finish that maintenance.
    if (!service.backgroundRuns && query.action === "rollback")
      throw new ProtocolError("not_supported", { feature: "rollback" })
    const candidate = await runtimeStorageRegistration(service.storage).findRun?.(runId)
    if (!candidate) throw new ProtocolError("not_found")
    await service.execution.cancel(request, candidate.scope.threadId, runId, query)
    return new Response(null, { status: 204 })
  }
  if (
    operation === "cancel" ||
    (request.method !== "GET" && !(request.method === "DELETE" && !operation))
  )
    return
  requireNoQuery(url)
  await requireEmptyBody(request)
  const runId = canonicalProtocolId(match[1])
  if (request.method === "DELETE") {
    await deleteRun(service, request, runId)
    return new Response(null, { status: 204 })
  }
  if (operation === "wait") return Response.json(await waitForRun(service, request, runId))
  if (operation === "stream") return restRunStream(service, request, runId)
  return Response.json(
    await withRun(service, request, runId, "run.get", ({ row }) => publicRun(row)),
  )
}
