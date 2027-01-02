import type { IncomingMessage, ServerResponse } from "node:http"
import {
  EventType,
  type RunAgentInput,
  type RunErrorEvent,
  type RunFinishedEvent,
} from "@ag-ui/core"
import { RunAgentInputSchema } from "@ag-ui/core/schemas"
import { type B4AgentStreamChunk, fromRunAgentInput, toAguiEvents } from "@b4run/ag-ui"
import { agUiContentType, encodeAgUiEvent } from "@b4run/ag-ui/sse"
import type { B4Config, ClientToolDefinition, MemoryStoreLike } from "@b4run/core"
import { CLIENT_TOOL_PREFIX } from "@b4run/core"
import type { PermissionsStore } from "@b4run/permissions"
import type {
  B4MessageContent,
  ClientToolRecorder,
  MiddlewareAfterMessage,
  MiddlewareHandler,
  MiddlewareRequest,
  PersistedTurnEnd,
  ThreadAccessPolicy,
  ToolCallOrigin,
} from "@b4run/sdk"
import type { ThreadsStore } from "@b4run/sqlite-storage"
import type { BaseCheckpointSaver } from "@langchain/langgraph-checkpoint"
import { checkpointRoutes } from "../runtime/checkpoint-route-provenance.js"
import {
  type BootResolvedInstances,
  checkRouteClientToolsSupport,
  checkRouteResponseFormatSupport,
  materializeResolvedRouteGraph,
  nonAgentClientToolsMessage,
  nonAgentResponseFormatMessage,
  type RouteResumePayload,
  streamResolvedRoute,
  UnsupportedRequestError,
} from "../runtime/execute-route-core.js"
import { createRouteAssistantId } from "../runtime/route-identity.js"
import { logRunFailure } from "../runtime/run-failure-log.js"
import type { SandboxManager } from "../runtime/sandbox-manager.js"
import type { B4StaticModules } from "../runtime/static-modules-core.js"
import type { StreamChunk } from "../runtime/stream-types.js"
import { notifyDevRunFinished } from "../signals/dev-run-notifier.js"
import { abortableAsyncIterable } from "./abortable-iterable.js"
import {
  type ApprovalGrantRuntime,
  DEFAULT_APPROVAL_GRANT_RETENTION_MS,
  gateResumeWithGrants,
  minterFor,
  voidSupersededGrants,
} from "./approval-grants.js"
import { consumedByOf, requestPrincipal, withPrincipal } from "./auth.js"
import { payloadTooLarge, RequestBodyTooLargeError, readBoundedText } from "./bounded-body.js"
import { warnBracketedCall } from "./bracketed-call.js"
import {
  ClientToolAbandonError,
  type ClosableAgentGraph,
  CONTINUE_AFTER_CLOSE,
  closeAbandonedClientToolCalls,
} from "./client-tool-abandon.js"
import { readClientToolDefinitions } from "./client-tool-definitions.js"
import {
  clientToolCallIds,
  screenOversizedClientToolResults,
  withParkedClientTools,
} from "./client-tool-messages.js"
import {
  AGUI_BODY_MAX_BYTES,
  type ClientToolRuntime,
  DEFAULT_CLIENT_TOOL_RETENTION_MS,
  DEFAULT_CLIENT_TOOL_TTL_MS,
  pruneClientToolCalls,
} from "./client-tool-runtime.js"
import { type ClientToolTurn, resolveClientToolTurn } from "./client-tool-turn.js"
import type { LiveTurnHub, LiveTurnProducer } from "./live-turn-hub.js"
import { headersToRecord, type MiddlewareAfterFor, runMiddleware } from "./middleware.js"
import {
  AnsweredRunError,
  createMiddlewareAfterGuard,
  MiddlewareAfterError,
  RUN_FAILED_MESSAGE,
} from "./middleware-after.js"
import { toWebRequest, writeNodeResponse } from "./node-web-adapter.js"
import { readParkedRoute, settleParkedRoute } from "./parked-route.js"
import {
  isClientToolPark,
  isPermissionDecision,
  type PendingInterrupt,
  type PendingInterruptSnapshot,
  type PendingResumeClaims,
  parsePendingInterrupts,
  readPendingInterrupts,
  resolvePendingResume,
  withoutClientToolParks,
} from "./pending-interrupts.js"
import { bindNativeAuthorization } from "./protocol/catalog.js"
import { bindProtocolBody } from "./protocol/http.js"
import { nativePost } from "./protocol/native-post.js"
import type { ProtocolServices } from "./protocol/services.js"
import { claimRequestRun, releaseRequestRun } from "./request-run-admission.js"
import { readResponseFormat, rejectResponseSchema } from "./response-schema.js"
import { resolveRunEnvelopePolicy, validateRunEnvelope } from "./run-envelope.js"
import type { RunRegistry } from "./run-registry.js"
import type { RuntimeRegistry } from "./runtime-registry-core.js"
import { createRequestErrorBody } from "./server-errors.js"
import { statusResponse } from "./status-response.js"
import { terminalStatus } from "./terminal-status.js"
import type { Gate, GateSpec } from "./thread-gate.js"
import { createGatedThreadForRun, isThenable, makeThreadGate } from "./thread-gate.js"
import { assertNoReservedKey } from "./thread-metadata.js"
import { mayContinueThread } from "./thread-owners.js"
import { readTerminalError, stampTurnEnd, turnEndFor } from "./turn-end-stamp.js"

export interface AgUiFetchRequestOptions {
  readonly protocol?: () => Promise<ProtocolServices>
  readonly createNative?: (
    id: string,
    create: () => Promise<Response | undefined>,
  ) => Promise<Response | undefined>
  readonly ownsProtocolThread?: (threadId: string) => Promise<boolean>
  readonly appRoot: string
  /**
   * Boot-resolved approval-grant mode, store and TTL.
   *
   * Optional so direct callers (tests, embedders) keep their existing
   * behavior — and that optionality is safe HERE, unlike at the park site,
   * because absence resolves to mode `"off"` with the default retention,
   * which is exactly the pre-grant path. The fail-closed decision lives at the park, not at the
   * handler.
   */
  readonly approvalGrants?: ApprovalGrantRuntime
  /** Boot state (supplied config + node fallbacks) forwarded to route execution. */
  readonly boot?: Pick<BootResolvedInstances, "bootFallbacks" | "config">
  readonly checkpointer: BaseCheckpointSaver
  /**
   * Boot-resolved client tool store and TTL (cacheplane/b4run#743). Optional
   * so direct callers keep their existing behavior; absent means no store,
   * which fails closed: a run that sends client tools, or answers a parked
   * one, is refused with `503 client_tool_store_unavailable`.
   */
  readonly clientTools?: ClientToolRuntime
  /**
   * The boot-resolved `b4.config.ts`, read here only for `server.agui` — which
   * routes opted in to client-supplied `tools` / `forwardedProps`. Optional so
   * direct callers (tests) keep their existing behavior; absent means the
   * closed default, which is the safe one.
   */
  readonly config?: B4Config
  /**
   * Lazy, memoized, boot-built thunk for the shared memory store, forwarded
   * into route execution so the memory capability reuses the same store the
   * `/store/items*` HTTP routes use, instead of opening its own.
   * Optional so direct callers (tests) keep their existing behavior.
   */
  readonly getMemoryStore?: () => Promise<MemoryStoreLike>
  readonly liveTurnHub: LiveTurnHub
  readonly middleware: MiddlewareHandler | undefined
  /**
   * Finds the middleware's final-message hook for the route, when its
   * definition has one. Wraps the route stream so the final assistant message
   * reaches the client only once the hook has answered; absent, or for a route
   * the hook does not apply to, the stream is not wrapped at all.
   */
  readonly middlewareAfterFor?: MiddlewareAfterFor
  /**
   * Boot-resolved permissions store (or a per-request factory in dev),
   * forwarded into route execution so no per-request store construction is
   * needed. Optional so direct callers (tests) keep their existing behavior.
   */
  readonly permissionsStore?: PermissionsStore | (() => Promise<PermissionsStore>)
  readonly registry: RuntimeRegistry
  readonly resumeClaims: PendingResumeClaims
  readonly runRegistry: RunRegistry
  /**
   * The boot-resolved policy. `undefined` means the app has no policy — the
   * gate below is then a no-op, exactly like every other gated endpoint.
   */
  readonly threadAccess: ThreadAccessPolicy | undefined
  readonly threadsStore: ThreadsStore
  readonly sandboxManager?: SandboxManager
  readonly signal: AbortSignal
  /**
   * Boot-time static module manifest, when the server booted from one,
   * forwarded into route execution so subagents descriptor maps are derived
   * without entry-file imports. Optional so direct callers (tests) keep
   * their existing behavior.
   */
  readonly staticModules?: B4StaticModules
  readonly request: Request
  readonly routeKey: string
  readonly streamRoute?: typeof streamResolvedRoute
}

interface AgUiRequestOptions extends Omit<AgUiFetchRequestOptions, "request"> {
  readonly request: IncomingMessage
  readonly response: ServerResponse
}

/**
 * Pass-through tap that records whether the turn parked.
 *
 * Separate from `normalizeB4Stream`, and upstream of it, because that one has
 * already translated chunks into AG-UI's vocabulary by the time anything
 * downstream sees them, while a park has to be recognised by B4.run's own
 * `interrupt` chunk — the same signal `handleApStreamRequest` watches for
 * inline. Being upstream also means the flag is set before the enqueue, so a
 * park observed after the client has gone — the controller closed, every write
 * a no-op — still counts.
 */
async function* observeInterrupts(
  chunks: AsyncIterable<StreamChunk>,
  onInterrupt: () => void,
): AsyncGenerator<StreamChunk> {
  for await (const chunk of chunks) {
    if (chunk.type === "interrupt") onInterrupt()
    yield chunk
  }
}

/**
 * Pass-through tap that publishes each raw `StreamChunk` to the live turn
 * BEFORE AG-UI translation, so an attacher on the AP wire sees AP-vocabulary
 * frames rather than encoded AG-UI events. Upstream of `normalizeB4Stream`
 * for the same reason `observeInterrupts` is: once translated, the chunk no
 * longer carries the vocabulary the hub stores. The terminal `done` chunk is
 * captured rather than published — see the `liveTurn?.close` call site for
 * why it is delivered exactly once, never through the digest.
 *
 * What it publishes is the client-facing view (`clientFacingChunk`): an
 * attacher must no more see a client tool park, or a `client_`-prefixed name,
 * than the primary client does. The raw chunk is still yielded downstream,
 * where `normalizeB4Stream` applies the same view exactly once.
 */
async function* tapLiveTurn(
  chunks: AsyncIterable<StreamChunk>,
  liveTurn: LiveTurnProducer | undefined,
  onTerminal: (chunk: StreamChunk) => void,
  clientToolNames: ReadonlySet<string> = new Set(),
): AsyncGenerator<StreamChunk> {
  for await (const chunk of chunks) {
    if (chunk.type === "done") onTerminal(chunk)
    else {
      const visible = clientFacingChunk(chunk, clientToolNames)
      if (visible !== undefined) liveTurn?.publish(visible)
    }
    yield chunk
  }
}

/** Test seam: the live-turn tap, exported only for unit tests. */
export const __tapLiveTurnForTests = tapLiveTurn

/**
 * The name the client registered for a model-visible tool name: `client_<n>`
 * becomes `<n>` only when `<n>` is one of THIS run's client tools, because
 * CopilotKit dispatches a frontend tool by the name it registered. Any other
 * name — a server tool that merely starts with the prefix included — is left
 * alone.
 */
function clientFacingToolName(name: string, clientToolNames: ReadonlySet<string>): string {
  if (!name.startsWith(CLIENT_TOOL_PREFIX)) return name
  const bare = name.slice(CLIENT_TOOL_PREFIX.length)
  return clientToolNames.has(bare) ? bare : name
}

/**
 * The client's view of one raw chunk, shared by every client-facing wire (the
 * AG-UI translation and the live-turn tap), so they cannot drift apart:
 * `undefined` for a client tool park — dropped by its `type` alone, so a
 * malformed one is not passed on as a prompt either — and `client_<n>`
 * un-prefixed on `tool_call`, `tool_result` and `tool_call_args` for this
 * run's client tools. Everything else is returned as is.
 */
function clientFacingChunk(
  chunk: StreamChunk,
  clientToolNames: ReadonlySet<string>,
): StreamChunk | undefined {
  switch (chunk.type) {
    case "interrupt":
      return isClientToolPark((chunk as { readonly data: unknown }).data) ? undefined : chunk
    case "tool_call":
    case "tool_result": {
      const named = chunk as Extract<StreamChunk, { readonly type: "tool_call" | "tool_result" }>
      const name = clientFacingToolName(named.name, clientToolNames)
      return name === named.name ? chunk : { ...named, name }
    }
    case "tool_call_args": {
      // Streamed argument deltas open TOOL_CALL_START ahead of the announce,
      // so they must carry the same client-facing name the announce does.
      const data = (chunk as { readonly data: unknown }).data
      if (!isRecord(data) || typeof data.name !== "string") return chunk
      const name = clientFacingToolName(data.name, clientToolNames)
      return name === data.name ? chunk : { type: chunk.type, data: { ...data, name } }
    }
    default:
      return chunk
  }
}

/**
 * StreamChunk → the AG-UI mapper's vocabulary.
 *
 * Also where a client tool call stops looking like a park: its `interrupt`
 * chunk is dropped here, so `toAguiEvents` never collects it and the turn
 * ends with an ordinary `RUN_FINISHED` — the client runs the tool from the
 * tool-call frames and answers with a `role: "tool"` message next run.
 * `observeInterrupts` sits upstream and still sees it, so the turn is still
 * recorded as parked; the parked ids are read from the record when the run
 * finishes. Permission parks pass through untouched.
 */
async function* normalizeB4Stream(
  chunks: AsyncIterable<StreamChunk>,
  clientToolNames: ReadonlySet<string> = new Set(),
): AsyncGenerator<B4AgentStreamChunk> {
  for await (const raw of chunks) {
    const chunk = clientFacingChunk(raw, clientToolNames)
    if (chunk === undefined) continue
    switch (chunk.type) {
      case "chunk":
        yield {
          type: "token",
          ...("messageId" in chunk && typeof chunk.messageId === "string"
            ? { messageId: chunk.messageId }
            : {}),
          data: typeof chunk.data === "string" ? chunk.data : String(chunk.data ?? ""),
        }
        break
      case "tool_call": {
        const toolCall = chunk as Extract<StreamChunk, { readonly type: "tool_call" }>
        yield {
          type: "tool_call",
          data: {
            ...(toolCall.id ? { id: toolCall.id } : {}),
            name: toolCall.name,
            input: toolCall.input,
            ...(toolCall.replayed === true ? { replayed: true } : {}),
            ...(toolCall.messageId ? { messageId: toolCall.messageId } : {}),
          },
        }
        break
      }
      case "tool_result": {
        const toolResult = chunk as Extract<StreamChunk, { readonly type: "tool_result" }>
        yield {
          type: "tool_result",
          data: {
            ...(toolResult.id ? { id: toolResult.id } : {}),
            name: toolResult.name,
            output: toolResult.output,
          },
        }
        break
      }
      case "done":
        yield {
          type: "done",
          data: (chunk as Extract<StreamChunk, { readonly type: "done" }>).output,
        }
        break
      default:
        yield {
          type: chunk.type,
          data: (chunk as { readonly type: string; readonly data: unknown }).data,
        }
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** Test seam: the stream normalizer, exported only for unit tests. */
export const __normalizeB4StreamForTests = normalizeB4Stream

export async function handleAgUiFetchRequest(options: AgUiFetchRequestOptions): Promise<Response> {
  const {
    appRoot,
    boot,
    checkpointer,
    clientTools: clientToolRuntime = {
      ttlMs: DEFAULT_CLIENT_TOOL_TTL_MS,
      retentionMs: DEFAULT_CLIENT_TOOL_RETENTION_MS,
      recordsServerCalls: false,
    },
    config,
    getMemoryStore,
    liveTurnHub,
    middleware,
    middlewareAfterFor,
    permissionsStore,
    registry,
    resumeClaims,
    approvalGrants = {
      mode: "off",
      retentionMs: DEFAULT_APPROVAL_GRANT_RETENTION_MS,
    },
    runRegistry,
    threadAccess,
    threadsStore,
    sandboxManager,
    signal: shutdownSignal,
    staticModules,
    request,
    routeKey,
    streamRoute = streamResolvedRoute,
  } = options

  let stopClaim: import("./run-registry.js").RunClaim | undefined
  const requestController = new AbortController()
  const abortRequest = (message: string) => {
    if (stopClaim) stopClaim.cancel(message)
    else if (!requestController.signal.aborted) requestController.abort(new Error(message))
  }
  const onRequestAborted = () => abortRequest("AG-UI request aborted")
  if (request.signal.aborted) onRequestAborted()
  else request.signal.addEventListener("abort", onRequestAborted, { once: true })

  // Deliberately a manual listener rather than AbortSignal.any: a composed
  // signal is retained for the lifetime of its SOURCE, and the shutdown signal
  // lives as long as the process. With one composition per request that leaks
  // without bound (measured: 92 MB retained per 200k requests on Node 24 — see
  // run-registry.ts for the identical fix applied to the runs registry).
  // releaseSignalListeners() below removes both listeners once the request is
  // done. Every exit path releases it: the try/finally around the pre-stream
  // work covers the early returns, and once the stream is constructed,
  // ownership passes to its own finally/cancel.
  const onShutdown = () => requestController.abort(new Error("Server shutting down"))
  if (shutdownSignal.aborted) onShutdown()
  else shutdownSignal.addEventListener("abort", onShutdown, { once: true })
  const signal = requestController.signal
  const releaseSignalListeners = () => {
    shutdownSignal.removeEventListener("abort", onShutdown)
    request.signal.removeEventListener("abort", onRequestAborted)
  }

  let releaseResumeClaim: (() => void) | undefined
  let releaseRunBeforeStream: (() => void) | undefined
  let claimTransferredToStream = false
  let runTransferredToStream = false
  let streamOwnsSignalCleanup = false
  try {
    // Bounded: every AG-UI client resends the whole history on every run, so
    // the ceiling is generous (AGUI_BODY_MAX_BYTES), but it is a ceiling.
    let raw: string
    try {
      raw = await readBoundedText(request, AGUI_BODY_MAX_BYTES)
    } catch (error) {
      if (error instanceof RequestBodyTooLargeError) return payloadTooLarge(error)
      throw error
    }
    let parsedJson: unknown
    try {
      parsedJson = JSON.parse(raw)
    } catch {
      return Response.json(createRequestErrorBody("Malformed body"), {
        status: 400,
      })
    }

    const parsed = RunAgentInputSchema.safeParse(parsedJson)
    if (!parsed.success) {
      return Response.json(createRequestErrorBody("Invalid RunAgentInput"), {
        status: 400,
      })
    }
    // The schema's inferred output spells optionals as `T | undefined` and
    // carries a loose index signature; the generated `RunAgentInput` spells
    // optionals as absent-or-present and is closed. Same wire shape — the
    // parse already validated it — so the assertion only reconciles the two
    // spellings under exactOptionalPropertyTypes. Unknown top-level keys stay
    // on the object at runtime (and on `b4Input.raw`); nothing below reads one.
    const input = parsed.data as RunAgentInput

    const route = registry.lookup(routeKey)
    if (!route) {
      return Response.json(createRequestErrorBody(`Unknown route: ${routeKey}`), { status: 404 })
    }

    // BEFORE route middleware and BEFORE the thread-access gate, and in that
    // order on purpose. The envelope check needs no I/O, takes no claim, reads
    // no thread row and discloses nothing about one — it judges only what this
    // caller sent about itself. Running it first means an app's middleware is
    // never handed an envelope the runtime has already decided not to honor,
    // and a thread-access policy is never asked to authorize (or stamp a new
    // row for) a request that is about to be rejected anyway. It cannot leak
    // thread existence, because it never looks.
    const envelopePolicy = resolveRunEnvelopePolicy(config ?? boot?.config, route.routeId)
    const envelopeRejection = validateRunEnvelope(parsedJson, envelopePolicy)
    if (envelopeRejection) {
      return Response.json(
        createRequestErrorBody(
          envelopeRejection.message,
          { code: envelopeRejection.code },
          { code: "B4_E5401" },
        ),
        { status: envelopeRejection.status },
      )
    }

    // The client's response schema (`forwardedProps.responseSchema`, which the
    // envelope check above admitted only where the route allows the key), read
    // off the ORIGINAL JSON: the handler judges what the client sent, not the
    // parsed projection of it.
    // Malformed is judged here, before middleware, from the body alone; whether
    // the ROUTE can honor it is judged below, after middleware has admitted
    // the caller and before any side effect. Never ignored: see response-schema.ts.
    const responseSchema = readResponseFormat(parsedJson)
    if (!responseSchema.ok) {
      return Response.json(
        createRequestErrorBody(
          responseSchema.message,
          { code: responseSchema.code },
          { code: "B4_E5402" },
        ),
        { status: responseSchema.status },
      )
    }
    const responseFormat = responseSchema.responseFormat

    // The caller's client tool definitions, bounded and validated from the
    // ORIGINAL JSON, like the envelope. Only on a route that opted in: for any
    // other, a non-empty `tools` was already refused above, and an empty one
    // carries nothing.
    let requestClientTools: readonly ClientToolDefinition[] = []
    const rawTools = isRecord(parsedJson) ? parsedJson.tools : undefined
    if (envelopePolicy.clientTools && Array.isArray(rawTools) && rawTools.length > 0) {
      const read = readClientToolDefinitions(rawTools)
      if (!read.ok) {
        return Response.json(
          createRequestErrorBody(read.message, { code: read.code }, { code: "B4_E5401" }),
          { status: read.status },
        )
      }
      requestClientTools = read.tools
    }

    const requestUrl = new URL(request.url)
    const b4Input = fromRunAgentInput(input)
    // The one place this turn decides it is a resume. Computed HERE, above
    // every gate site, because this endpoint gates up to twice per request and
    // a turn that reported `resuming: true` at one gate and `false` at another
    // would be describing two different requests. `fromRunAgentInput` leaves
    // `resume` undefined for an absent OR empty array, so this is exactly the
    // condition the resume claim below takes itself on.
    //
    // A trailing `role: "tool"` message is the other resume: it is how a
    // client answers a parked client tool call. Judged from the request SHAPE
    // alone, as `resuming` is everywhere — whether it really answers a park
    // takes a checkpoint read, and that read must not happen before the
    // thread-access gate (it would make the policy's decision an oracle on
    // someone else's thread). Counted on EVERY route, opted in or not:
    // over-reporting a resume only holds the request to a policy's higher
    // bar, while under-reporting one would let it skip that bar.
    const trailingToolMessage = b4Input.messages.at(-1)?.role === "tool"
    const resuming = b4Input.resume !== undefined || trailingToolMessage
    const middlewareRequest: MiddlewareRequest = {
      ...(middleware ? { body: structuredClone(parsedJson) } : {}),
      // The registered id, so a rule written against it covers every address.
      assistantId: createRouteAssistantId(route.routeId, route.mode),
      headers: headersToRecord(request.headers),
      principal: requestPrincipal(request),
      method: request.method,
      params: route.params ?? {},
      routeId: route.routeId,
      url: `${requestUrl.pathname}${requestUrl.search}`,
    }
    const middlewareResult = await runMiddleware(middleware, middlewareRequest)
    if (middlewareResult.action === "reject") {
      return statusResponse(middlewareResult.status, middlewareResult.body)
    }

    // Can this route's root model be bound to the schema? Decided here — after
    // middleware, so an unauthenticated caller learns nothing about the route,
    // and before the thread gate, so a rejected run claims no slot, creates no
    // row and starts no stream. The route module load this needs is the same
    // memoized one the run would do. A non-agent assistant id is settled off
    // the registry entry alone; the provider needs the descriptor, which the
    // boot fallbacks load (a caller without them — a direct embedder — still
    // gets the same rejection from `streamResolvedRoute`, as a RUN_ERROR).
    if (responseFormat) {
      const unsupported =
        route.mode !== "agent"
          ? {
              ok: false as const,
              message: nonAgentResponseFormatMessage(route.routeId, route.mode),
            }
          : boot?.bootFallbacks
            ? await checkRouteResponseFormatSupport({
                appRoot,
                bootFallbacks: boot.bootFallbacks,
                routeFile: route.routeFile,
                routeId: route.routeId,
              })
            : { ok: true as const }
      if (!unsupported.ok) {
        const rejection = rejectResponseSchema("response_schema_not_supported", unsupported.message)
        return Response.json(
          createRequestErrorBody(rejection.message, { code: rejection.code }, { code: "B4_E5402" }),
          { status: rejection.status },
        )
      }
    }

    // Can this route take the client's tools, and is there anywhere to record
    // the calls? Same placement and reasoning as the response-schema check:
    // after middleware, before the thread gate and every side effect.
    if (requestClientTools.length > 0) {
      const unsupported =
        route.mode !== "agent"
          ? {
              ok: false as const,
              message: nonAgentClientToolsMessage(route.routeId, route.mode),
            }
          : boot?.bootFallbacks
            ? await checkRouteClientToolsSupport({
                appRoot,
                bootFallbacks: boot.bootFallbacks,
                routeFile: route.routeFile,
                routeId: route.routeId,
              })
            : { ok: true as const }
      if (!unsupported.ok) {
        return Response.json(
          createRequestErrorBody(
            unsupported.message,
            { code: "client_tools_not_supported" },
            { code: "B4_E5401" },
          ),
          { status: 422 },
        )
      }
      if (!clientToolRuntime.store) return clientToolStoreUnavailable()
    }

    if (
      b4Input.resume?.some(
        (entry) => entry.status === "resolved" && !isPermissionDecision(entry.payload),
      )
    ) {
      return Response.json(
        createRequestErrorBody("Resolved resume entries require a once, always, or deny payload", {
          code: "invalid_resume_payload",
        }),
        { status: 400 },
      )
    }
    if (options.protocol) {
      return await nativePost(
        options.protocol,
        request,
        {
          input,
          agentId: route.assistantId,
          clientTools: requestClientTools,
          clientToolTtlMs: clientToolRuntime.ttlMs,
          clientToolsAllowed: envelopePolicy.clientTools === true,
          ...(responseFormat ? { responseFormat } : {}),
        },
        parsedJson,
        middlewareResult.context,
      )
    }

    // `update` on a row that exists, `create` on one this turn is about to
    // make — see ThreadOperation. AFTER the middleware reject above and BEFORE
    // every side effect below (`resumeClaims.tryClaim`, `runRegistry.begin`,
    // `threadsStore.createThread`): a denial must take no claim, no run slot,
    // and create no row. This route has no `threads` segment — the
    // client-supplied `input.threadId` is the only thread identity a caller
    // controls here, and it names any thread id it likes.
    //
    // The create itself lands below, once `resolvePendingResume` has run — but
    // BEFORE `runRegistry.begin`, so a caller the row recheck ultimately denies
    // never holds the victim thread's run slot for the width of that recheck.
    // These two carry the `create` decision down to it. Both stay `undefined` on
    // a row that already exists and on a hook-less app, which is what the create
    // site branches on.
    let createGate: ((spec: GateSpec) => Gate | Promise<Gate>) | undefined
    let createStamp: Record<string, unknown> | undefined
    if (threadAccess) {
      const existing = await threadsStore.getThread(input.threadId)
      const gate = makeThreadGate(threadAccess, request)
      const g = gate({
        action: existing ? "update" : "create",
        operation: "run.agui",
        resuming,
        threadId: input.threadId,
        ...(existing ? { thread: existing } : {}),
      })
      const settled = isThenable(g) ? await g : g
      if (!settled.ok) return settled.response
      if (!existing) {
        createGate = gate
        createStamp = settled.stamp
      }
    }

    // Workspace keys belong to the storage layer and cannot be client-selected.
    if (options.sandboxManager && /^protocol-[0-9a-f-]{36}$/i.test(input.threadId))
      return Response.json(createRequestErrorBody("Invalid thread id"), {
        status: 400,
      })
    if (await options.ownsProtocolThread?.(input.threadId))
      return Response.json(createRequestErrorBody("Thread not found"), {
        status: 404,
      })
    const sharedConflict = await claimRequestRun(request, input.threadId)
    if (sharedConflict) return sharedConflict

    // Middleware admitted the caller to THIS address. The thread may hold
    // another's conversation, so every recorded owner must admit them too.
    // Checked before a response can depend on the thread's state, and again
    // under the run slot, once no other turn can change the answer. A resume
    // reads the checkpoint only under its claim, so the routes on the thread's
    // row are checked first: a refused caller then takes no claim.
    const readHead = () =>
      checkpointer.getTuple({ configurable: { checkpoint_ns: "", thread_id: input.threadId } })
    bindNativeAuthorization(request, route.assistantId, middlewareResult.context)
    if (middleware) bindProtocolBody(request, parsedJson)
    const refuseForeignThread = async (head: Awaited<ReturnType<typeof readHead>>) =>
      (await mayContinueThread({
        request,
        registry,
        middleware,
        route,
        head,
        thread: await threadsStore.getThread(input.threadId),
      }))
        ? undefined
        : Response.json(createRequestErrorBody("Thread not found"), { status: 404 })
    if (resuming) {
      const foreign = await refuseForeignThread(undefined)
      if (foreign) return foreign
    }

    // ── Serialization ────────────────────────────────────────────────────
    //
    // A resume — an approval resume, or a trailing tool message on a
    // client-tools route — takes the thread's resume claim BEFORE it reads the
    // pending snapshot it decides on. So does any turn on a thread with a
    // client park pending: the client-tool decision answers records in the
    // store, and two requests deciding over the same parks at once could
    // answer one and resume with the other's view. The snapshot read before
    // such a claim is only a peek; the decision uses the one read after it.
    //
    // The run slot (`runRegistry.begin`) is taken later, as before, so a
    // request can answer a record and then lose the slot to a run still
    // draining (409 `run_in_flight`). That is safe: an answer is single-use
    // and durable, and the client's retry resends the same history, which
    // finds the record answered and resumes with the stored result.
    const takeResumeClaim = (): Response | undefined => {
      releaseResumeClaim = resumeClaims.tryClaim(input.threadId)
      if (releaseResumeClaim) return undefined
      return Response.json(
        createRequestErrorBody("A resume is already in progress for this thread", {
          code: "resume_in_progress",
        }),
        { status: 409 },
      )
    }
    const pendingIn = (tuple: Awaited<ReturnType<typeof readHead>>): PendingInterruptSnapshot =>
      tuple ? parsePendingInterrupts(tuple) : { interrupts: [], malformed: false }
    if (resuming) {
      const refused = takeResumeClaim()
      if (refused) return refused
    }
    const peek = await readHead()
    const foreign = await refuseForeignThread(peek)
    if (foreign) return foreign
    let snapshot = pendingIn(peek)
    if (!releaseResumeClaim && snapshot.interrupts.some((park) => isClientToolPark(park.value))) {
      const refused = takeResumeClaim()
      if (refused) return refused
      snapshot = pendingIn(await readHead())
    }

    const newestUserMessage = [...b4Input.messages]
      .reverse()
      .find((message) => message.role === "user")
    const threadId = input.threadId

    // ── Client tool parks ────────────────────────────────────────────────
    //
    // Matched against the retained record by `resolveClientToolTurn`, over the
    // FULL snapshot. Never without a store: a park nobody can match is refused
    // rather than guessed at.
    const clientParks = snapshot.interrupts.filter((park) => isClientToolPark(park.value))
    const approvalParksOnly = withoutClientToolParks(snapshot)
    const trailingUserMessage = b4Input.messages.at(-1)?.role === "user"
    let clientTurn: ClientToolTurn = { mode: "none" }
    // Only the route that ISSUED a client call may answer or resume it:
    // resuming another route's park on this route's graph would run it with
    // the wrong prompt, tools and middleware, and let a caller admitted only
    // to this route supply that route's result. Judged from each call's
    // record, whose `routeId` is written while the call is issued — before
    // the client can see it, so never behind the park (the thread's
    // `parked_route` is written only once the turn has settled). Read BEFORE
    // anything is stored, under the claim the snapshot was read under. A
    // park with no record at all is answerable by no route (the resolver
    // finds it unanswerable), so it does not make the request foreign.
    let foreignClientPark = false
    if (clientParks.length > 0 && envelopePolicy.clientTools) {
      const store = clientToolRuntime.store
      if (!store) return clientToolStoreUnavailable()
      const parkedIds = clientToolCallIds(clientParks)
      // Client rows are issued by the root route only (child routes get no
      // client-tool stubs), so a client row's routeId is the route that
      // answers its park.
      foreignClientPark = (await store.listForThread(threadId)).some(
        (row) => row.kind === "client" && parkedIds.has(row.toolCallId) && row.routeId !== routeKey,
      )
    }
    const answersHere = clientParks.length > 0 && envelopePolicy.clientTools && !foreignClientPark
    if (clientParks.length > 0 && !answersHere) {
      // A client park this route may not answer: the route does not (or no
      // longer does) take client tools, or another route issued it. This
      // route never answers, resumes or re-offers a client call, so a
      // trailing tool message stays refused. A new user
      // message abandons the parked calls exactly as on an opted-in route,
      // or the thread would be a dead end. A permission park pending
      // alongside stays refused too: it could only be resumed together with
      // the client calls (never partially), which this route cannot do.
      if (!trailingUserMessage || approvalParksOnly.interrupts.length > 0) {
        return clientToolPending()
      }
      const store = clientToolRuntime.store
      if (!store) return clientToolStoreUnavailable()
      // Tool messages are withheld from the resolver, so it answers nothing:
      // the calls it returns carry each STORED result (answered before, on
      // an opted-in run) or ABANDONED_CLIENT_TOOL_RESULT — never content
      // from this request. With a trailing user message it always abandons.
      clientTurn = await resolveClientToolTurn({
        store,
        threadId: input.threadId,
        pending: snapshot,
        messages: b4Input.messages.filter((message) => message.role !== "tool"),
        now: new Date(),
      })
      if (clientTurn.mode !== "abandon") return clientToolPending()
    } else if (answersHere) {
      const store = clientToolRuntime.store
      if (!store) return clientToolStoreUnavailable()
      const now = new Date()
      const sized = await screenOversizedClientToolResults(
        store,
        threadId,
        clientParks,
        b4Input.messages,
        now,
      )
      if (sized.refused) return sized.refused
      clientTurn = await resolveClientToolTurn({
        store,
        threadId,
        pending: snapshot,
        messages: sized.messages,
        now,
      })
    }
    // Abandoning: the parked client calls are closed in the checkpoint under
    // the run slot (below), then this request's turn runs. A permission park
    // pending alongside must be answered first — the close writes as the
    // `tools` node, which would skip it — exactly as the approval flow
    // refuses a new turn over a pending prompt.
    if (clientTurn.mode === "abandon" && approvalParksOnly.interrupts.length > 0) {
      return Response.json(
        createRequestErrorBody(
          "Pending interrupts must be resumed before a parked client tool call can be abandoned",
          { code: "resume_required" },
        ),
        { status: 409 },
      )
    }
    // After a close with no new user message (the call expired, or its park
    // is unanswerable, while the client's last message was a tool message),
    // the turn continues from the closed checkpoint so the model replies to
    // the closed calls. Judged by the trailing message rather than the
    // abandon reason: an expired call plus a new user message runs that
    // message, it is never dropped.
    const continueAfterClose = clientTurn.mode === "abandon" && !trailingUserMessage
    if (
      clientTurn.mode === "none" &&
      envelopePolicy.clientTools &&
      trailingToolMessage &&
      b4Input.resume === undefined &&
      approvalParksOnly.interrupts.length === 0 &&
      !approvalParksOnly.malformed
    ) {
      // A trailing tool message that answers nothing pending: resent history
      // (a client retrying a run that already resumed), or a forgery. It
      // carries no new user input, so there is no turn to run — re-running
      // the last user message would answer it twice. Same no-op as `partial`,
      // which makes client retries idempotent. Nothing is pending: this
      // branch is reached only when the snapshot has no client park, so any
      // open row on the thread is a stray or belongs to a run still in flight
      // — never this request's to report.
      return clientToolPartialResponse(
        request,
        threadId,
        input.runId,
        request.headers.get("accept"),
        [],
      )
    }
    if (clientTurn.mode === "partial") {
      // Some parked calls answered, others not yet: the results are recorded,
      // the graph is not touched, and the run ends as an ordinary success so
      // the client goes on to send the rest. The pending ids are the
      // snapshot's parks still open in the record: a stray open row that
      // names no park here is not this request's to report.
      return clientToolPartialResponse(
        request,
        threadId,
        input.runId,
        request.headers.get("accept"),
        await outstandingClientCallIds(
          clientToolRuntime.store,
          threadId,
          clientToolCallIds(clientParks),
        ),
      )
    }

    // The permission parks this run must resolve through the envelope's
    // `resume` entries: every non-client park. On a client resume these are
    // the resolver's `others`, and they resolve in the SAME Command as the
    // client results — never partially: a partial resume leaves the answered
    // park's `__interrupt__` write in the checkpoint until the superstep
    // completes, so it is re-demanded, and re-runs the unanswered task. See
    // `handleResumeRequest`, which refuses outright (`client_tool_pending`)
    // for the same reason.
    //
    // On an abandon nothing but the client parks is pending (refused above
    // otherwise), and a malformed client envelope is the close's business,
    // not the resume's: only the parser's own malformed flag carries over.
    const pending: PendingInterruptSnapshot =
      clientTurn.mode === "resume"
        ? { interrupts: clientTurn.others, malformed: snapshot.malformed }
        : clientTurn.mode === "abandon"
          ? { interrupts: [], malformed: snapshot.malformed }
          : approvalParksOnly
    const resumeResolution = resolvePendingResume(b4Input.resume, pending)
    if (!resumeResolution.ok) {
      return Response.json(
        createRequestErrorBody(resumeResolution.message, {
          code: resumeResolution.code,
        }),
        { status: resumeResolution.status },
      )
    }

    // An approval decision is answered only on the route that parked it. The
    // Agent Protocol resume endpoint resolves its route from server state and
    // never lets the caller choose; here the route comes from the URL, so
    // without this a caller admitted to a weaker route could answer — and run
    // under that route's graph, prompt and tools — an approval parked under a
    // stronger one. The owner is `parked_route`, or `metadata.route` (written
    // when the turn started) when settle has not recorded the park yet: the
    // same chain the Agent Protocol endpoints gate on. After the thread-access
    // gate and the claim, before any grant is checked or consumed; the owner is
    // never echoed. Client tool results are bound separately, on their record.
    //
    // Residual, deliberately accepted: with NO owner recorded (no thread row —
    // e.g. a durable checkpointer behind an in-memory threads store after a
    // restart — or a park by a build that predates the route key) there is
    // nothing to bind to, and the requested route is used, exactly as
    // /threads/:id/resume falls back to the caller's `route`. Refusing would
    // leave such approvals unanswerable forever.
    if (resumeResolution.mode === "resume") {
      const owningThread = await threadsStore.getThread(threadId)
      const persistedRoute = owningThread?.metadata.route
      const owningRoute =
        readParkedRoute(owningThread) ??
        (typeof persistedRoute === "string" ? persistedRoute : undefined)
      if (owningRoute !== undefined && owningRoute !== routeKey) {
        return Response.json(
          createRequestErrorBody(
            "This thread's pending approval belongs to another route; resume it on the route that parked it.",
            { code: "resume_route_mismatch" },
          ),
          { status: 409 },
        )
      }
    }

    const approvalGrantMinter = minterFor(approvalGrants, threadId)

    // Grant checks run HERE: after the thread-access gate, after the resume
    // claim, and after the exact-set match — never before them, or the
    // distinct grant codes become an oracle on a victim's parked set, which is
    // exactly what the gate-before-tryClaim ordering exists to prevent.
    // Consumes on success, immediately before the resume reaches the graph.
    if (b4Input.resume && b4Input.resume.length > 0) {
      const refused = await gateResumeWithGrants({
        grants: approvalGrants,
        threadId,
        pending: pending.interrupts,
        entries: b4Input.resume,
        ...consumedByOf(request),
      })
      if (refused) return refused
    }

    // ONE resume map for every pending park: the client results keyed by
    // their resumeKey, plus the approval decisions for the rest.
    const routeResume: RouteResumePayload | undefined =
      clientTurn.mode === "resume"
        ? {
            ...clientTurn.resume,
            ...(resumeResolution.mode === "resume" ? resumeResolution.resume : {}),
          }
        : continueAfterClose
          ? CONTINUE_AFTER_CLOSE
          : resumeResolution.mode === "resume"
            ? resumeResolution.resume
            : undefined

    // This run's client tools: the request's, plus a stub for every parked
    // call being resumed whose tool the request did not (re)send — a
    // follow-up that omits `tools` must still resume the stub that parked.
    const runClientTools = withParkedClientTools(
      requestClientTools,
      clientTurn.mode === "resume" ? clientParks : [],
    )
    const clientToolStore = clientToolRuntime.store
    // The calls this request resumes: the only ones whose ANSWERED record
    // may still stand behind a replayed stub.
    const resumingToolCallIds: ReadonlySet<string> =
      clientTurn.mode === "resume" ? clientToolCallIds(clientParks) : new Set()
    const clientToolRecorder: ClientToolRecorder | undefined = clientToolStore
      ? {
          // A replay only for a live record: outstanding, or answered and
          // being resumed by THIS request. A provider that reuses an id
          // whose record was answered (and resumed) or voided long ago is
          // making a NEW call, which must not park against that record —
          // its stored result would be resumed as this call's answer.
          has: async (toolCallId) => {
            const row = await clientToolStore.get(threadId, toolCallId)
            if (row?.kind !== "client" || row.voidedAt !== null) return false
            return row.answeredAt === null || resumingToolCallIds.has(toolCallId)
          },
          // `issue` is a no-op on an existing key, so a NEW call whose id
          // already has a record cannot be recorded; it fails instead of
          // parking on a record it does not own. The stub's tool call then
          // errors — nothing parks. Fixed message: never echoes the id.
          record: async (call) => {
            if (await clientToolStore.get(threadId, call.toolCallId)) {
              throw new Error(
                "This client tool call id was already used on this thread; the call was not made.",
              )
            }
            const issued = new Date()
            await clientToolStore.issue({
              threadId,
              toolCallId: call.toolCallId,
              kind: "client",
              interruptId: call.interruptId,
              toolName: call.toolName,
              runId: input.runId,
              routeId: routeKey,
              issuedAt: issued.toISOString(),
              expiresAt: new Date(issued.getTime() + clientToolRuntime.ttlMs).toISOString(),
              answeredAt: null,
              result: null,
              voidedAt: null,
              settledAt: null,
              parentToolCallId: null,
            })
          },
          ...(clientToolRuntime.recordsServerCalls
            ? {
                // Server-kind rows: identity only, written by the backend
                // converter and the subagent bridge around every server tool
                // call. Idempotent on the key, so the replay of a resumed tool
                // node is a no-op. Absent when the gate is off, so the writers
                // record nothing.
                issue: async (call: {
                  readonly toolCallId: string
                  readonly toolName: string
                  readonly origin?: ToolCallOrigin
                }) => {
                  // The writer says where the call was issued from (a subagent's
                  // route and its launching `task`); at the root it is this run's
                  // route with no parent.
                  const origin = call.origin ?? {
                    routeId: routeKey,
                    parentToolCallId: null,
                  }
                  await clientToolStore.issue({
                    threadId,
                    toolCallId: call.toolCallId,
                    kind: "server",
                    interruptId: "",
                    toolName: call.toolName,
                    runId: input.runId,
                    routeId: origin.routeId,
                    issuedAt: new Date().toISOString(),
                    expiresAt: null,
                    answeredAt: null,
                    result: null,
                    voidedAt: null,
                    settledAt: null,
                    parentToolCallId: origin.parentToolCallId,
                  })
                },
                settle: async (toolCallId: string) => {
                  await clientToolStore.settle({
                    threadId,
                    toolCallId,
                    at: new Date().toISOString(),
                  })
                },
              }
            : {}),
        }
      : undefined
    // Un-prefixed names, shared by both client-facing wires so an attacher and
    // the primary client see the same names.
    const clientToolNames: ReadonlySet<string> = new Set(runClientTools.map((tool) => tool.name))

    // Authorize — and, when this turn must, create — the concrete row BEFORE
    // claiming the run slot, mirroring the Agent Protocol run handlers. Doing it
    // after `runRegistry.begin` (where it used to sit) let a caller the recheck
    // ultimately denies hold the victim thread's slot for the width of that
    // recheck: a client-chosen id means the row that turned up may be anybody's,
    // and a denied caller would brick a concurrent authorized run on the same
    // thread with a transient `run_in_flight` 409. Read once here; only the
    // CLEAR consults `previousParkedRoute`, with the same staleness caveat the
    // Agent Protocol handlers carry.
    const existingThread = await threadsStore.getThread(threadId)
    const previousParkedRoute = readParkedRoute(existingThread)
    if (createGate && existingThread) {
      // A row appeared between the gate and here. The window still exists — a
      // resume claim and a checkpointer read sit inside it — and the id is
      // client-chosen, so the row that turned up may be anybody's. The `create`
      // decision authorized a thread that did not exist; this one does, so it is
      // authorized as what it now is. Skipping this on the strength of the
      // earlier decision would run the turn on a thread nothing admitted this
      // caller to.
      const recheck = createGate({
        action: "update",
        operation: "run.agui",
        resuming,
        thread: existingThread,
        threadId,
      })
      const settled = isThenable(recheck) ? await recheck : recheck
      if (!settled.ok) return settled.response
    } else if (!existingThread) {
      const create = async () => {
        sandboxManager?.forgetStagedWorkspace(threadId)
        if (createGate) {
          const created = await createGatedThreadForRun({
            gate: createGate,
            operation: "run.agui",
            resuming,
            stamp: createStamp,
            store: threadsStore,
            threadId,
          })
          if (!created.ok) return created.response
        } else {
          await threadsStore.createThread({ thread_id: threadId })
        }
        return undefined
      }
      const denied = await (options.createNative
        ? options.createNative(threadId, create)
        : create())
      if (denied) return denied
    }

    signal.throwIfAborted()
    const run = runRegistry.begin(threadId, shutdownSignal)
    if (!run) {
      return Response.json(
        createRequestErrorBody(`A run is already in flight for thread "${threadId}"`, {
          code: "run_in_flight",
        }),
        { status: 409 },
      )
    }
    stopClaim = runRegistry.claim(threadId)
    releaseRunBeforeStream = run.release

    // A request that decided on a snapshot with NO client park may be about
    // to run a new turn past one that appeared since: a run still executing
    // when the snapshot was read can park a client tool call and release its
    // slot before this `begin`. Holding the resume claim does not prevent
    // that — the parking run never took the claim — so the recheck follows
    // the decision, not the claim. Re-read under the run slot and refuse;
    // the outer finally releases the slot.
    const needsRecheck = clientParks.length === 0
    const head = await readHead()
    const foreignHead = await refuseForeignThread(head)
    if (foreignHead) return foreignHead
    const recheck = needsRecheck ? head : undefined
    if (
      recheck &&
      parsePendingInterrupts(recheck).interrupts.some((park) => isClientToolPark(park.value))
    ) {
      return clientToolPending()
    }

    // The route-execution instances, shared by the abandon's close and the
    // turn, so the close materializes the parked route exactly as a turn
    // prepares it — on a runtime without node fallbacks too.
    const routeInstances = {
      ...boot,
      checkpointer,
      ...(getMemoryStore ? { memoryStore: getMemoryStore } : {}),
      ...(permissionsStore ? { permissionsStore } : {}),
      ...(registry.manifest ? { routeManifest: registry.manifest } : {}),
      ...(sandboxManager ? { sandboxManager } : {}),
      ...(staticModules ? { staticModules } : {}),
      threadId,
      threadsStore,
    }

    // The abandon's close, under the run slot (and the resume claim every
    // client-park request holds), then the void — only once the checkpoint
    // no longer holds the parks, so a failed close leaves every record
    // exactly as it was. The outer finally releases the slot and the claim
    // on each refusal.
    if (clientTurn.mode === "abandon") {
      const refused = await closeAbandonedClientParks({
        appRoot,
        calls: clientTurn.calls,
        clientParks,
        currentRouteKey: routeKey,
        instances: routeInstances,
        store: clientToolStore,
        middlewareContext: middlewareResult.context,
        ...withPrincipal(request),
        registry,
        signal: run.signal,
      })
      if (refused) return refused
      if (clientTurn.abandonedToolCallIds.length > 0 && clientToolStore) {
        try {
          await clientToolStore.voidOutstanding({
            threadId,
            toolCallIds: clientTurn.abandonedToolCallIds,
            at: new Date().toISOString(),
          })
        } catch (error) {
          // The parks are already closed, so the turn runs; a record left
          // outstanding is voided when this turn settles without parking.
          console.warn(`B4: could not void abandoned client tool calls for ${threadId}.`, error)
        }
      }
    }

    // The mandatory recheck already read the anchor, even for an empty
    // thread. With client parks, read it fresh after any close and void.
    // Only this extra read is best effort: a failure degrades live attach.
    let liveTurn: LiveTurnProducer | undefined
    // The same anchor also bounds the turn-end stamp: a head still carrying
    // this id after the run was not written by this turn. Left undefined
    // when the read fails, which stamps without the guard.
    let anchorCheckpointId: string | null | undefined
    try {
      const anchorTuple = needsRecheck ? recheck : await readHead()
      anchorCheckpointId = anchorTuple?.checkpoint?.id ?? null
      liveTurn = liveTurnHub.open({
        routeKey,
        anchorRouteKeys: checkpointRoutes(anchorTuple) ?? [],
        anchorCheckpointId,
        input: routeResume ?? b4Input,
        resume: routeResume !== undefined,
        runStartedAt: new Date().toISOString(),
        threadId,
      })
    } catch (error) {
      console.warn(
        `B4: live-turn anchor read failed for ${threadId}; attach degrades to the durable path.`,
        error,
      )
    }

    // Any new run can overwrite the last-run route. Native replay authorizes
    // a parked prompt against the route captured at the park (PARKED_ROUTE_KEY).
    warnBracketedCall(route)
    const routePatch = { route: routeKey }
    // See the same guard in runtime-fetch-core.ts: the metadata merge is
    // shallow, so nothing the runtime writes may carry the access stamp's key.
    assertNoReservedKey(routePatch)
    try {
      await threadsStore.updateMetadata(threadId, routePatch)
      await threadsStore.updateStatus(threadId, "busy")
    } catch (error) {
      // The live-turn entry cannot leak open with the run slot about to be
      // released by the outer `finally` below: a viewer that raced this
      // failure gets a terminal frame instead of a hanging heartbeat.
      liveTurn?.close({ output: { error: RUN_FAILED_MESSAGE }, type: "done" })
      throw error
    }

    const accept = request.headers.get("accept") ?? undefined
    const releaseClaimWhenSettled = releaseResumeClaim
    let sourceCleanup: Promise<void> | undefined
    // A parked turn takes the NORMAL completion path — the adapter yields the
    // interrupt chunk and then `done` — so a drained loop does not mean the turn
    // finished. The handler's own flag, so parked-status honesty depends on
    // nothing outside this request.
    //
    // This is the change #443's note about the "idle" status write being
    // "deliberately left alone (tracked separately)" was pointing at; that note
    // is gone because this is the separate tracking, landed.
    let sawInterrupt = false
    let observedStop = false
    // Capture the raw done, or project AG-UI's caught failure/cancellation
    // back into an AP terminal. The finally delivers it once to attachers,
    // without adding a terminal frame to the live turn's digest.
    let terminalChunk: StreamChunk | undefined
    // Reported once per run to the `b4 dev` parent (a no-op elsewhere).
    let notifiedRunFinished = false
    // A turn that settled without parking leaves no client call waiting: void
    // any record still outstanding (one whose void failed after a close, or a
    // stray), keeping only a call whose park is still in the checkpoint — a
    // park the stream could not see must stay answerable.
    let deferClientRecordVoid = false
    // The turn-end record an ABORTED turn still owes the head checkpoint. Set
    // in the inner finally, written in the outer one once `sourceCleanup` has
    // settled, so the route's own in-flight checkpoint put cannot land after
    // the stamp and bury it.
    let deferredTurnEnd: PersistedTurnEnd | undefined
    const voidClientRecordsIfSettled = async (): Promise<void> => {
      if (!sawInterrupt && clientToolStore) {
        await voidSettledClientToolCalls(clientToolStore, checkpointer, threadId)
        // Opportunistic retention, throttled per store and never allowed to
        // fail the turn (see pruneClientToolCalls). Awaited on the close path
        // on purpose: at most one DELETE an hour (a scan: nothing indexes the
        // settle columns, and the table is self-limiting once it is pruned),
        // and the integration test relies on it having run by the time the
        // response ends.
        await pruneClientToolCalls(clientToolStore, clientToolRuntime, new Date())
      }
    }
    // From here on, the stream owns both the request listeners and any resume
    // claim. Its execution-finally path releases the claim only after the
    // interrupted route has actually unwound.
    let deferredTerminal: Uint8Array | undefined
    let terminalEvent: RunFinishedEvent | RunErrorEvent | undefined
    // What the run threw, kept aside because `toAguiEvents` turns it into text.
    let thrown: { readonly error: unknown } | undefined
    const keepThrown = (error: unknown) => {
      thrown = { error }
    }
    let failureLogged = false
    const logFailure = (error: unknown): void => {
      if (failureLogged) return
      failureLogged = true
      logRunFailure({ threadId, route: route.assistantId, clientRunId: input.runId }, error)
    }
    /** The client's `RUN_ERROR`; the operator gets the cause, as for a stored Run. */
    const runError = (error: unknown, usage: RunErrorEvent["usage"]): RunErrorEvent => {
      const chosen = chosenError(error)
      if (!chosen) logFailure(error)
      return {
        type: EventType.RUN_ERROR,
        ...(chosen ?? { message: RUN_FAILED_MESSAGE }),
        ...(usage !== undefined ? { usage } : {}),
      }
    }
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        try {
          try {
            const afterHook = middlewareAfterFor?.(route.routeId)
            const afterGuard = afterHook
              ? createMiddlewareAfterGuard(afterHook, {
                  assistantId: createRouteAssistantId(route.routeId, route.mode),
                  context: middlewareResult.context,
                  messages: b4Input.messages.map(toAfterMessage),
                  principal: requestPrincipal(request),
                  params: route.params ?? {},
                  routeId: route.routeId,
                  runId: input.runId,
                  threadId,
                })
              : undefined
            const routeStream = streamRoute({
              appRoot,
              ...routeInstances,
              input: {
                messages:
                  newestUserMessage && !continueAfterClose
                    ? [{ role: "user", content: newestUserMessage.content }]
                    : [],
              },
              ...(routeResume ? { resume: routeResume } : {}),
              ...(responseFormat ? { responseFormat } : {}),
              ...(afterGuard ? { finalizeAnswer: afterGuard.finalizeAnswer } : {}),
              ...(runClientTools.length > 0 ? { clientTools: runClientTools } : {}),
              ...(clientToolRecorder ? { clientToolRecorder } : {}),
              // Injected into config.configurable by the agent-adapter, for the
              // park site to read. `undefined` when grants are off or no store
              // resolved — never a no-op minter, which would satisfy the park
              // site's presence check and park without a grant.
              ...(approvalGrantMinter ? { approvalGrantMinter } : {}),
              ...(middlewareResult.context ? { middlewareContext: middlewareResult.context } : {}),
              ...withPrincipal(request),
              routeFile: route.routeFile,
              routeId: route.routeId,
              routeParams: route.params ?? {},
              routePath: route.routePath,
              signal: run.signal,
              stopSignal: run.stopSignal,
            })
            const abortableRouteStream = abortableAsyncIterable(
              routeStream,
              run.signal,
              (cleanup) => {
                sourceCleanup = cleanup
              },
            )
            const observedRouteStream = observeInterrupts(abortableRouteStream, () => {
              sawInterrupt = true
            })
            // Upstream of the live-turn tap and of AG-UI translation, so an
            // attacher and the primary client see the same final message, and
            // a rejection reaches both as the terminal error.
            const guardedRouteStream = afterGuard
              ? unwrapAnswered(afterGuard.apply(observedRouteStream))
              : observedRouteStream
            const liveTappedStream = tapLiveTurn(
              guardedRouteStream,
              liveTurn,
              (chunk) => {
                terminalChunk = chunk
              },
              clientToolNames,
            )
            for await (const mapped of toAguiEvents(
              observeThrown(normalizeB4Stream(liveTappedStream, clientToolNames), keepThrown),
              {
                threadId,
                runId: input.runId,
              },
              {
                // Cooperative Stop is identified by the observed error. Keep
                // the existing hard-shutdown wire outcome separate.
                cancelled: () => shutdownSignal.aborted,
                // The client-tool parks this turn left open, from the record:
                // asked when RUN_FINISHED is built, after every raw chunk has
                // been consumed, so `sawInterrupt` is final. Only rows this run
                // issued (each carries its run id): a call resumed this turn
                // is already answered, and a stray open row from another run
                // is not this turn's park. A turn that did not park has
                // nothing pending (any stray row is voided right after, in the
                // finally).
                // Keyed on the client-supplied runId: a client that reused a
                // runId on this thread could be shown a stray row from that
                // earlier run, which AG-UI clients never do.
                pendingToolCallIds: async () => {
                  if (!sawInterrupt || !clientToolStore) return []
                  try {
                    return (await clientToolStore.listOutstanding(threadId))
                      .filter((row) => row.runId === input.runId)
                      .map((row) => row.toolCallId)
                  } catch (error) {
                    keepThrown(error)
                    throw error
                  }
                },
              },
            )) {
              // Nothing thrown here means the translator itself refused a chunk.
              const event =
                mapped.type === "RUN_ERROR"
                  ? runError(thrown ? thrown.error : new Error(mapped.message), mapped.usage)
                  : mapped
              if (
                event.type === "RUN_FINISHED" &&
                event.outcome?.type === "cancelled" &&
                !shutdownSignal.aborted
              )
                observedStop = true
              // A run that parks on an interrupt is a finished run here; per the
              // spec only a `cancelled` outcome is excluded.
              if (
                !notifiedRunFinished &&
                event.type === "RUN_FINISHED" &&
                event.outcome?.type !== "cancelled"
              ) {
                notifiedRunFinished = true
                notifyDevRunFinished({ routeKind: route.mode })
              }
              // The translator catches upstream errors and aborts, so the raw
              // stream may never produce a terminal chunk. Preserve the
              // outcome for AP viewers instead of reporting null success.
              if (terminalChunk === undefined) {
                if (event.type === "RUN_ERROR") {
                  terminalChunk = {
                    type: "done",
                    output: { error: event.message },
                  }
                } else if (event.type === "RUN_FINISHED" && event.outcome?.type === "cancelled") {
                  // Preserve the existing hard-shutdown AP error projection;
                  // an observed cooperative Stop has the cancelled payload.
                  terminalChunk = shutdownSignal.aborted
                    ? {
                        type: "done",
                        output: { error: "Server shutting down" },
                      }
                    : { type: "done", output: { cancelled: true } }
                }
              }
              const encoded = encodeAgUiEvent(event, accept)
              if (
                (event.type === "RUN_FINISHED" || event.type === "RUN_ERROR") &&
                !run.signal.aborted
              ) {
                terminalEvent = event
                deferredTerminal = encoded
              } else safeEnqueue(controller, encoded)
            }
          } finally {
            // Unconditional, same as handleApStreamRequest: attachers must see
            // the terminal frame exactly when the primary client does. The
            // identity guard inside `close` means a zombie route can never
            // write into a successor turn that has already replaced this
            // entry.
            if (!deferredTerminal) liveTurn?.close(terminalChunk ?? { output: null, type: "done" })
            // This finally covers BOTH the drained and the failed turn, which is
            // exactly the pair the Agent Protocol handlers cover with a
            // success-path call plus a catch-path retry: a turn that parked
            // before failing is still parked. Errors are swallowed rather than
            // propagated because throwing from here would replace whatever
            // error brought us into the finally, masking the real failure.
            await settleParkedRoute({
              // Exactly as the Agent Protocol handlers: only when grants are
              // on, and never able to fail the turn.
              ...(approvalGrants.mode === "off"
                ? {}
                : {
                    voidGrants: async (stillPending) => {
                      await voidSupersededGrants({
                        ...(approvalGrants.store ? { store: approvalGrants.store } : {}),
                        threadId,
                        stillPending,
                        retentionMs: approvalGrants.retentionMs,
                      })
                    },
                  }),
              canPark: route.mode === "agent",
              checkpointer,
              parked: sawInterrupt,
              previousParkedRoute,
              routeKey,
              threadId,
              threadsStore,
            }).catch(() => undefined)
            // A turn that settled without parking leaves no client call
            // waiting: void any record still outstanding (one whose void
            // failed after a close, or a stray), keeping only a call whose
            // park is still in the checkpoint — a park the stream could not
            // see (see the status note below) must stay answerable.
            // Only once the route source has settled. A drained or failed
            // source has; an ABORTED one may still be unwinding (see
            // `sourceCleanup`) and may yet land a park whose record it already
            // issued, so that case voids on the release path below instead.
            deferClientRecordVoid = run.signal.aborted
            if (!deferClientRecordVoid) await voidClientRecordsIfSettled()
            // One write covers the drained turn, the failed one and the
            // disconnected one, because `toAguiEvents` never throws into its
            // consumer: an upstream error or abort arrives as a terminal event
            // (RUN_ERROR, or RUN_FINISHED cancelled) and the loop above ends
            // normally. All three want the same answer —
            // a turn that parked and then failed, or parked and then lost its
            // client, is still parked.
            //
            // Only the observed terminal describes how this turn ended. A
            // disconnect merely requested Stop; shutdown/admission loss keep
            // their hard error, and a permission park takes precedence.
            try {
              await threadsStore.updateStatus(
                threadId,
                terminalStatus({ cancelled: observedStop, sawInterrupt }),
              )
            } catch (persistenceError) {
              // Only a provisional clean terminal can become this storage
              // failure. An already independent source error keeps precedence.
              // Hard-abort terminals already published retain their policy.
              if (deferredTerminal && terminalEvent?.type !== EventType.RUN_ERROR) {
                terminalEvent = runError(persistenceError, terminalEvent?.usage)
                deferredTerminal = encodeAgUiEvent(terminalEvent, accept)
                terminalChunk = { type: "done", output: { error: terminalEvent.message } }
                observedStop = false
              }
            }
            const turnEnd =
              route.mode === "agent"
                ? turnEndFor({
                    sawInterrupt,
                    cancelled: observedStop,
                    error: readTerminalError(terminalChunk),
                  })
                : undefined
            // Written now for a drained source; chased behind the route's own
            // unwind for an aborted one (see `deferredTurnEnd`).
            if (turnEnd && !run.signal.aborted) {
              await stampTurnEnd(checkpointer, threadId, turnEnd, {
                notBefore: anchorCheckpointId,
              })
            } else deferredTurnEnd = turnEnd
          }
          if (deferredTerminal) {
            if (!run.signal.aborted && !deferClientRecordVoid && !deferredTurnEnd) {
              await sourceCleanup
              await releaseRequestRun(request)
              liveTurn?.close(terminalChunk ?? { output: null, type: "done" })
              safeEnqueue(controller, deferredTerminal)
            } else {
              // Hard abort can arrive during final persistence. Preserve the
              // observed terminal; it cannot manufacture a cooperative Stop.
              // The execution finalizer still owns cleanup and release.
              liveTurn?.close(terminalChunk ?? { type: "done", output: null })
            }
          }
          safeClose(controller)
        } catch (error) {
          // Mirrors the pre-refactor behavior: a mid-stream failure propagated
          // out of the handler after headers were sent, tearing the stream down
          // rather than framing an error event.
          if (deferredTerminal)
            liveTurn?.close({ type: "done", output: { error: RUN_FAILED_MESSAGE } })
          logFailure(error)
          // Not the cause: `@hono/node-server` writes a torn stream's message
          // into the response.
          controller.error(new Error(RUN_FAILED_MESSAGE))
        } finally {
          const releaseExecutionClaims = () => {
            releaseSignalListeners()
            run.release()
            releaseClaimWhenSettled?.()
          }
          // Never throws (stampTurnEnd swallows), and a no-op for a drained
          // turn, which was stamped inline.
          const stampDeferredTurnEnd = async (): Promise<void> => {
            if (deferredTurnEnd) {
              await stampTurnEnd(checkpointer, threadId, deferredTurnEnd, {
                notBefore: anchorCheckpointId,
              })
            }
          }
          if (deferClientRecordVoid) {
            // The slot is held until the void and the stamp are done, so no
            // successor run can race them; neither ever throws. The stamp
            // comes after the source has unwound, so a park it lands late is
            // seen (and leaves the head unstamped) rather than buried.
            void (sourceCleanup ?? Promise.resolve())
              .then(voidClientRecordsIfSettled, voidClientRecordsIfSettled)
              .then(stampDeferredTurnEnd)
              .finally(releaseExecutionClaims)
          } else if (sourceCleanup) {
            void sourceCleanup
              .then(stampDeferredTurnEnd, stampDeferredTurnEnd)
              .finally(releaseExecutionClaims)
          } else if (deferredTurnEnd) void stampDeferredTurnEnd().finally(releaseExecutionClaims)
          else releaseExecutionClaims()
        }
      },
      cancel() {
        // A disconnected observer requests Stop for its exact run. The start
        // finally releases listeners and claims after execution settles.
        abortRequest("AG-UI response closed")
      },
    })

    claimTransferredToStream = true
    runTransferredToStream = true
    streamOwnsSignalCleanup = true
    return new Response(stream, {
      headers: {
        "cache-control": "no-cache",
        connection: "keep-alive",
        "content-type": agUiContentType(accept),
        // The binding is negotiated from `accept`, so a cache must key on it.
        vary: "accept",
      },
      status: 200,
    })
  } finally {
    // Failures before stream ownership transfers must not leave the thread
    // claimed. Successful streams release from their execution-finally path.
    if (!claimTransferredToStream) releaseResumeClaim?.()
    if (!runTransferredToStream) releaseRunBeforeStream?.()
    if (!streamOwnsSignalCleanup) releaseSignalListeners()
  }
}

/**
 * Node-transport adapter over {@link handleAgUiFetchRequest}. Kept with its
 * original `(IncomingMessage, ServerResponse)` signature for direct callers.
 */
export async function handleAgUiRequest(options: AgUiRequestOptions): Promise<void> {
  const { request, response, ...rest } = options
  const webResponse = await handleAgUiFetchRequest({
    ...rest,
    request: toWebRequest(request, response),
  })
  await writeNodeResponse(response, webResponse)
}

function clientToolPending(): Response {
  return Response.json(
    createRequestErrorBody(
      "A client tool call is pending on this thread, and this request can neither answer nor abandon it.",
      { code: "client_tool_pending" },
    ),
    { status: 409 },
  )
}

/**
 * Close the parked client calls in the checkpoint, on a graph materialized
 * for the route that ISSUED them, with a stub for each parked call, bound to
 * the thread's checkpointer. That route is the one on the parks' records,
 * re-read under the run slot: they must agree on one. Only when no parked
 * call has a record at all (an unanswerable park) does the thread's
 * `parked_route` stand in — the close itself still verifies every call.
 * Returns a refusal, or `undefined` once closed. Every message is fixed: no
 * id, name or result from the request (or the store) is echoed.
 */
async function closeAbandonedClientParks(options: {
  readonly appRoot: string
  readonly calls: Extract<ClientToolTurn, { mode: "abandon" }>["calls"]
  readonly clientParks: readonly PendingInterrupt[]
  /** The route this request runs; the close may be on another's park. */
  readonly currentRouteKey: string
  /** The same route-execution instances the turn is prepared with. */
  readonly instances: Omit<BootResolvedInstances, "checkpointer" | "threadsStore"> & {
    readonly checkpointer: BaseCheckpointSaver
    readonly sandboxManager?: SandboxManager
    readonly threadId: string
    readonly threadsStore: ThreadsStore
  }
  readonly middlewareContext: Readonly<Record<string, unknown>> | undefined
  readonly principal?: import("@b4run/sdk").B4Principal
  readonly registry: RuntimeRegistry
  readonly signal: AbortSignal
  readonly store: ClientToolRuntime["store"]
}): Promise<Response | undefined> {
  const { instances } = options
  const { checkpointer, threadId } = instances
  const parkedIds = clientToolCallIds(options.clientParks)
  // Client rows are issued by the root route only (child routes get no
  // client-tool stubs), so a client row's routeId is the route that answers
  // its park.
  const recordedRoutes = new Set(
    ((await options.store?.listForThread(threadId)) ?? [])
      .filter((row) => row.kind === "client" && parkedIds.has(row.toolCallId))
      .map((row) => row.routeId),
  )
  const parkedRouteKey =
    recordedRoutes.size === 0
      ? readParkedRoute(await instances.threadsStore.getThread(threadId))
      : recordedRoutes.size === 1
        ? [...recordedRoutes][0]
        : undefined
  const parkedRoute =
    parkedRouteKey === undefined ? undefined : options.registry.lookup(parkedRouteKey)
  if (parkedRoute?.mode !== "agent") {
    // Fail closed, but loudly: until an operator repairs the thread, every
    // abandon on it is refused here.
    console.warn(
      `B4: cannot close abandoned client tool calls on ${threadId}: ${
        recordedRoutes.size > 1
          ? "the parked calls were issued by different routes"
          : parkedRouteKey === undefined
            ? "the issuing route is not recorded"
            : "the issuing route is not a resolvable agent route"
      }.`,
    )
    return clientToolCloseFailed(
      "The route that parked this thread's client tool calls cannot be resolved; they cannot be closed.",
    )
  }
  try {
    // The request's middleware context was computed for THIS request's
    // route, so it is reused only when that is the route that issued; a
    // cross-route close materializes the parked route without it.
    const sameRoute = parkedRouteKey === options.currentRouteKey
    const graph = (await materializeResolvedRouteGraph({
      appRoot: options.appRoot,
      ...instances,
      clientTools: withParkedClientTools([], options.clientParks),
      ...(sameRoute && options.middlewareContext
        ? { middlewareContext: options.middlewareContext }
        : {}),
      // The principal is the request's, not a route's, so it travels either way.
      ...(options.principal ? { principal: options.principal } : {}),
      routeFile: parkedRoute.routeFile,
      routeId: parkedRoute.routeId,
      routeParams: parkedRoute.params ?? {},
      routePath: parkedRoute.routePath,
      signal: options.signal,
    })) as ClosableAgentGraph
    await closeAbandonedClientToolCalls({
      graph,
      checkpointer,
      threadId,
      calls: options.calls,
    })
    return undefined
  } catch (error) {
    if (error instanceof ClientToolAbandonError) {
      switch (error.code) {
        case "non_client_park_pending":
          return Response.json(
            createRequestErrorBody(
              "Pending interrupts must be resumed before a parked client tool call can be abandoned",
              { code: "resume_required" },
            ),
            { status: 409 },
          )
        case "no_client_park":
        case "unknown_call":
        case "unclosed_call":
          return clientToolCloseFailed(
            "The thread's parked client tool calls changed; they were not closed.",
          )
        case "close_incomplete":
          // The thread's state may have been written: never retried, and
          // the turn does not run.
          console.error(`B4: closing abandoned client tool calls on ${threadId} was incomplete.`)
          return Response.json(
            createRequestErrorBody(
              "Closing the parked client tool calls did not complete; the thread needs attention.",
              { code: "client_tool_close_incomplete" },
            ),
            { status: 500 },
          )
      }
    }
    console.error(`B4: closing abandoned client tool calls on ${threadId} failed.`, error)
    return Response.json(createRequestErrorBody("Closing the parked client tool calls failed."), {
      status: 500,
    })
  }
}

function clientToolCloseFailed(message: string): Response {
  return Response.json(createRequestErrorBody(message, { code: "client_tool_close_failed" }), {
    status: 409,
  })
}

/** Test seam: the settle-time client record void, exported only for unit tests. */
export const __voidSettledClientToolCallsForTests = voidSettledClientToolCalls

/**
 * Void the thread's outstanding client tool records once a turn settled
 * without parking, keeping any whose park is still pending. Like
 * `voidSupersededGrants`, never allowed to fail the turn.
 */
async function voidSettledClientToolCalls(
  store: NonNullable<ClientToolRuntime["store"]>,
  checkpointer: BaseCheckpointSaver,
  threadId: string,
): Promise<void> {
  try {
    const outstanding = await store.listOutstanding(threadId)
    if (outstanding.length === 0) return
    const stillParked = clientToolCallIds(
      (await readPendingInterrupts(checkpointer, threadId))?.interrupts ?? [],
    )
    const toolCallIds = outstanding
      .map((row) => row.toolCallId)
      .filter((toolCallId) => !stillParked.has(toolCallId))
    if (toolCallIds.length === 0) return
    await store.voidOutstanding({
      threadId,
      toolCallIds,
      at: new Date().toISOString(),
    })
  } catch (error) {
    console.warn(`B4: could not void settled client tool calls for ${threadId}.`, error)
  }
}

function clientToolStoreUnavailable(): Response {
  return Response.json(
    createRequestErrorBody(
      "Client tools are unavailable: no client tool store is configured (server.agui.clientToolStore).",
      { code: "client_tool_store_unavailable" },
    ),
    { status: 503 },
  )
}

/**
 * The thread's open client-kind rows among `allowed`, by provider tool-call
 * id, in issue order.
 */
async function outstandingClientCallIds(
  store: ClientToolRuntime["store"],
  threadId: string,
  allowed: ReadonlySet<string>,
): Promise<readonly string[]> {
  if (!store) return []
  return (await store.listOutstanding(threadId))
    .filter((row) => allowed.has(row.toolCallId))
    .map((row) => row.toolCallId)
}

/**
 * The whole AG-UI answer to a run that recorded some parked results but not
 * all: RUN_STARTED, then RUN_FINISHED with a success outcome. The graph is not
 * touched and nothing is published to the live turn — there is no turn.
 */
async function clientToolPartialResponse(
  request: Request,
  threadId: string,
  runId: string,
  accept: string | null,
  pendingToolCallIds: readonly string[],
): Promise<Response> {
  async function* done(): AsyncGenerator<B4AgentStreamChunk> {
    yield { type: "done", data: null }
  }
  const frames: Uint8Array[] = []
  let length = 0
  for await (const event of toAguiEvents(
    done(),
    { threadId, runId },
    { pendingToolCallIds: () => pendingToolCallIds },
  )) {
    const frame = encodeAgUiEvent(event, accept ?? undefined)
    frames.push(frame)
    length += frame.length
  }
  const body = new Uint8Array(length)
  let offset = 0
  for (const frame of frames) {
    body.set(frame, offset)
    offset += frame.length
  }
  // No graph runs on this path, so there is no execution finalizer to await
  // ownership release before success. Disposal after EOF is only a fallback.
  await releaseRequestRun(request)
  return new Response(body, {
    headers: {
      "cache-control": "no-cache",
      connection: "keep-alive",
      "content-type": agUiContentType(accept ?? undefined),
      vary: "accept",
    },
    status: 200,
  })
}

/** This path reads a run's ending off its checkpoint, so only the client's error matters here. */
async function* unwrapAnswered(chunks: AsyncIterable<StreamChunk>): AsyncGenerator<StreamChunk> {
  try {
    yield* chunks
  } catch (error) {
    let answered: AnsweredRunError | undefined
    try {
      if (error instanceof AnsweredRunError) answered = error
    } catch {
      // Not one: `instanceof` throws for a revoked Proxy, which goes on as it is.
    }
    throw answered ? answered.cause : error
  }
}

/** Pass-through tap that hands over what the stream threw, untouched and unread. */
async function* observeThrown<T>(
  chunks: AsyncIterable<T>,
  onThrown: (error: unknown) => void,
): AsyncGenerator<T> {
  try {
    yield* chunks
  } catch (error) {
    onThrown(error)
    throw error
  }
}

/**
 * The client's `RUN_ERROR` text for an ending somebody chose: an `after` hook's
 * `reject()`, or a request its route cannot serve. `undefined` for anything
 * else that was thrown, whose words are for the operator's log only.
 */
function chosenError(
  error: unknown,
): { readonly message: string; readonly code?: string } | undefined {
  try {
    if (error instanceof MiddlewareAfterError) return { message: error.message, code: error.code }
    if (error instanceof UnsupportedRequestError) return { message: error.message }
  } catch {
    // `instanceof` throws for a revoked Proxy, and anything can be thrown.
  }
  return undefined
}

/** The SDK-facing view of one inbound message: role, text, and the client's id when it sent one. */
function toAfterMessage(message: {
  readonly role: string
  readonly content: B4MessageContent
  readonly id?: string | undefined
}): MiddlewareAfterMessage {
  return {
    role: message.role,
    content: message.content,
    ...(message.id !== undefined ? { id: message.id } : {}),
  }
}

function safeEnqueue(controller: ReadableStreamDefaultController<Uint8Array>, chunk: Uint8Array) {
  try {
    controller.enqueue(chunk)
  } catch {
    // The consumer already canceled the stream - writes become no-ops, exactly
    // like `response.write` on a disconnected socket did.
  }
}

function safeClose(controller: ReadableStreamDefaultController<Uint8Array>) {
  try {
    controller.close()
  } catch {
    // Already canceled/errored.
  }
}
