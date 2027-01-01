import {
  type B4AgentStreamChunk,
  createCounterIdFactory,
  fromRunAgentInput,
  toAguiEvents,
} from "@b4run/ag-ui"
import { agUiContentType, encodeAgUiEvent } from "@b4run/ag-ui/sse"
import { nativeThreadUUID } from "@b4run/ag-ui/view"
import { CooperativeStopError } from "@b4run/sdk"
import type {
  RuntimeJournalRecord,
  RuntimePendingRecord,
  RuntimeRunRecord,
} from "@b4run/sdk/agent-protocol"
import { NativeToolError } from "../../runtime/native-client-tools.js"
import { type NativeSubmission, nativeReceiptId } from "../../runtime/native-submission.js"
import { hash, subject } from "../../runtime/operation-ledger.js"
import { type RuntimeStorageHost, runtimeStorageRegistration } from "../../runtime/storage-host.js"
import { requestPrincipal } from "../auth.js"
import { createRequestErrorBody } from "../server-errors.js"
import { createThreadAccessContext } from "../thread-access.js"
import { makeProtocolThreadGate } from "../thread-gate.js"
import { AgentCatalogError, bindNativeAuthorization } from "./catalog.js"
import { ProtocolError, protocolErrorResponse, protocolRestError } from "./errors.js"
import { withRun } from "./run-access.js"
import type { ProtocolServices } from "./services.js"

export async function nativeAddress(
  service: ProtocolServices,
  request: Request,
  agentId: string,
  id: string,
) {
  const owner = hash(createThreadAccessContext(service.deploymentId, requestPrincipal(request)))
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))
    return { owner, threadId: id.toLowerCase() }
  const alias = hash(["agui-v1", owner, agentId, id])
  return { owner, threadId: await nativeThreadUUID(alias), alias }
}

export function nativeChunks(entries: readonly RuntimeJournalRecord[], runId: string) {
  return entries.flatMap(({ ownerRunId, event }) =>
    ownerRunId === runId && event.method === "custom" && event.params.data.name === "b4.agui"
      ? [event.params.data.payload as B4AgentStreamChunk]
      : [],
  )
}

/** A hook's rejection is saved as a fact of the run, and ends its events with that error. */
export function throwIfRejected(chunk: B4AgentStreamChunk): void {
  if (chunk.type === "middleware_rejected")
    throw Object.assign(new Error(String(chunk.data)), { code: "middleware_rejected" })
}

export function* nativeEnd(
  row: RuntimeRunRecord,
  pending: readonly RuntimePendingRecord[],
): Generator<B4AgentStreamChunk> {
  if (row.metadata.reason === "permission") {
    for (const item of pending) {
      if (item.ownerRunId !== row.run.run_id || item.disposition === "retired") continue
      const { interruptId, payload, b4 } = item.input.data
      const { request } = payload as { request: Record<string, unknown> }
      yield {
        type: "interrupt",
        data: {
          ...request,
          interruptId,
          ...(item.disposition === "pending" && b4.grant ? { grant: b4.grant } : {}),
        },
      }
    }
  } else if (row.run.status === "interrupted") throw new CooperativeStopError()
  else if (row.run.status !== "success") throw new Error("Run execution failed")
  const result = row.result
  yield {
    type: "done",
    data: result?.messages ? { ...result.values, messages: result.messages } : result?.values,
  }
}

export function nativeEvents(
  source: AsyncIterable<B4AgentStreamChunk>,
  threadId: string,
  runId: string,
  canonicalId: string,
) {
  const next = createCounterIdFactory()
  let ids: readonly string[] = []
  async function* visible() {
    for await (const item of source) {
      if (item.type === "pending_client_tools" && Array.isArray(item.data)) ids = item.data
      else yield item
    }
  }
  return toAguiEvents(
    visible(),
    { threadId, runId },
    {
      pendingToolCallIds: () => ids,
      idFactory: (kind) => canonicalId + "-" + next(kind),
    },
  )
}

// A cursor belongs solely to this owning response. No cursor is accepted from
// HttpAgent. The server can tail another worker's committed projection.
async function* observe(
  service: ProtocolServices,
  request: Request,
  runId: string,
  signal: AbortSignal,
  start: number,
) {
  let after = start - 1
  while (!signal.aborted) {
    const page = await withRun(service, request, runId, "run.stream", async ({ row, live }) => {
      if (!live) throw new ProtocolError("result_expired")
      const { tx } = live
      const entries = await tx.journal.read(after, 64)
      if (!entries.length && (after < start || after < (await tx.snapshot()).throughSeq))
        throw new ProtocolError("resync_required")
      const closed =
        row.metadata.phase === "settled" &&
        (row.unwoundAt || live.thread.currentRunId !== runId || !(await tx.executionOwner()))
      return {
        row,
        entries,
        done: closed && entries.length < 64,
        pending: closed ? await tx.pending.list() : [],
      }
    })
    if (page.entries.length) {
      if (page.entries.some((entry, i) => entry.seq !== after + i + 1))
        throw new ProtocolError("resync_required")
      after = page.entries.at(-1)!.seq
      for (const chunk of nativeChunks(page.entries, runId)) {
        throwIfRejected(chunk)
        yield chunk
      }
    }
    if (page.done) {
      yield* nativeEnd(page.row, page.pending)
      return
    }
    if (page.entries.length < 64) await new Promise((resolve) => setTimeout(resolve, 40))
  }
  signal.throwIfAborted()
}

// Responses still reading their Run from this process's storage.
const responses = new WeakMap<RuntimeStorageHost, Set<Promise<void>>>()

/** Let every open response read how its Run ended before storage closes. The
 * Runs have settled by now, so only a client that stopped reading reaches the
 * limit. */
export async function drainNativeResponses(
  storage: RuntimeStorageHost,
  limitMs = 1_000,
): Promise<void> {
  const open = responses.get(storage)
  if (!open?.size) return
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([
    Promise.all(open),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, limitMs)
    }),
  ])
  clearTimeout(timer)
}

function trackResponse(storage: RuntimeStorageHost): () => void {
  const open = responses.get(storage) ?? new Set<Promise<void>>()
  responses.set(storage, open)
  let finish!: () => void
  const finished = new Promise<void>((resolve) => {
    finish = resolve
  })
  open.add(finished)
  return () => {
    open.delete(finished)
    finish()
  }
}

export async function nativePost(
  open: () => Promise<ProtocolServices>,
  request: Request,
  submission: Omit<NativeSubmission, "bodyHash" | "alias">,
  body: unknown,
  context: Readonly<Record<string, unknown>> | undefined,
): Promise<Response> {
  try {
    const service = await open()
    if (service.executionAvailable === false) throw new ProtocolError("not_supported")
    const { input, agentId } = submission
    const { threadId, owner, alias } = await nativeAddress(
      service,
      request,
      agentId,
      input.threadId,
    )
    bindNativeAuthorization(request, agentId, context)
    // The raw body contributes only to the request fingerprint. Never retain
    // the presented grant, forwarded properties, or arbitrary extension fields
    // in the execution receipt.
    const native: NativeSubmission = {
      ...submission,
      input: {
        threadId: input.threadId,
        runId: input.runId,
        messages: input.messages,
        context: [],
        forwardedProps: {},
        tools: [],
        state: {},
      },
      bodyHash: hash(body),
      ...(alias ? { alias } : {}),
    }
    const { resume, messages } = fromRunAgentInput(input)
    request.signal.throwIfAborted()
    const admit = async () => {
      if (resume) {
        const backend = runtimeStorageRegistration(service.storage)
        const current = await backend.readThread(threadId)
        const gate = makeProtocolThreadGate(service.policy, request, service)
        const access = await gate({
          action: "update",
          operation: "run.agui",
          threadId,
          resuming: true,
          ...subject(current),
        })
        if (
          !access.ok ||
          (service.policy && !current) ||
          (alias && current && current.protectedMetadata.nativeAlias !== alias)
        )
          throw new ProtocolError("not_found")
        // A retry after the continuation settled still addresses its original
        // parent. The permission service authorizes and verifies this hint.
        const previous = (
          await backend.searchOperations({
            scopeKey: owner,
            submissionId: input.runId,
            submissionKind: "agui",
            operationThreadId: threadId,
          })
        ).find(
          (c) =>
            c.receiptId ===
              nativeReceiptId(owner, threadId, agentId, input.runId, c.scope.generation) &&
            c.thread,
        )
        const target = previous?.operationAuthority.targetRunId ?? current?.currentRunId
        if (typeof target !== "string") throw new ProtocolError("stale_generation")
        const responses = resume.map((entry) => ({
          namespace: [],
          interruptId: entry.interruptId,
          response: {
            decision: entry.status === "cancelled" ? "deny" : entry.payload,
            ...(entry.grant ? { grant: entry.grant } : {}),
          },
        }))
        return service.permissions.respondNativeCreation(
          request,
          threadId,
          target,
          { id: 0, method: "input.respond", params: { responses } },
          native,
        )
      }
      const newest =
        messages.at(-1)?.role === "tool"
          ? undefined
          : messages
              .slice()
              .reverse()
              .find((message) => message.role === "user")
      return service.admission.admitNativeCreation(
        request,
        {
          thread_id: threadId,
          agent_id: agentId,
          if_not_exists: "create",
          input: { messages: newest ? [newest] : [] },
        },
        native,
      )
    }
    const accepted = await admit()
    const { runId, responseMeta } = accepted
    if (responseMeta.b4.receipt.replayed)
      return Response.json(
        {
          ...protocolRestError(new ProtocolError("submission_already_accepted")),
          metadata: { b4: { ...responseMeta.b4, threadId, runId } },
        },
        { status: 409, headers: { "cache-control": "no-store" } },
      )
    if (!accepted.streamStartSeq) throw new ProtocolError("storage_unavailable")
    const controller = new AbortController()
    const signal = AbortSignal.any([request.signal, controller.signal])
    const binding = await service.execution.bindNativeCreation(accepted, signal)
    // An aborted HTTP request can settle without calling body.cancel().
    // The binding already owns cancellation, including any rejection.
    void binding.closed.catch(() => undefined)
    try {
      if (!accepted.settledOnAdmission) await service.wakeExecution?.(accepted)
    } catch (error) {
      controller.abort()
      throw error
    }
    const accept = request.headers.get("accept") ?? undefined
    const events = nativeEvents(
      observe(service, request, runId, signal, accepted.streamStartSeq),
      input.threadId,
      input.runId,
      runId,
    )
    const finished = trackResponse(service.storage)
    const stream = new ReadableStream<Uint8Array>({
      async pull(output) {
        try {
          const event = await events.next()
          if (event.done || signal.aborted) {
            binding.dispose()
            output.close()
            finished()
            return
          }
          if (event.value.type === "RUN_ERROR" || event.value.type === "RUN_FINISHED")
            binding.dispose()
          output.enqueue(encodeAgUiEvent(event.value, accept))
        } catch (error) {
          controller.abort()
          output.error(error)
          finished()
        }
      },
      async cancel() {
        controller.abort()
        finished()
        await events.return(undefined)
        await binding.closed
      },
    })
    return new Response(stream, {
      headers: {
        "content-type": agUiContentType(accept),
        "cache-control": "no-cache",
        vary: "accept",
      },
    })
  } catch (error) {
    if (error instanceof NativeToolError) return error.response
    if (
      error instanceof ProtocolError &&
      error.code === "stale_generation" &&
      fromRunAgentInput(submission.input).resume
    )
      return Response.json(
        createRequestErrorBody("The interrupt is no longer pending", {
          code: "stale_interrupt",
        }),
        { status: 409 },
      )
    if (
      error instanceof ProtocolError &&
      error.code === "grant_invalid" &&
      fromRunAgentInput(submission.input).resume?.some((r) => !r.grant)
    )
      return Response.json(
        createRequestErrorBody("A grant is required for this approval", {
          code: "grant_required",
        }),
        { status: 400 },
      )
    return protocolErrorResponse(
      error instanceof AgentCatalogError ? new ProtocolError(error.code) : error,
    )
  }
}
