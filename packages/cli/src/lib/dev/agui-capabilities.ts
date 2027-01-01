/**
 * The native `AgentCapabilities` document nested under
 * `capabilities["run.b4.agui"].capabilities` in `GET /agents/:agent_id`.
 *
 * Every claim is DERIVED from the code that enforces it, never restated:
 *
 * - `tools.clientProvided` is every gate `POST` puts in front of a non-empty
 *   `tools`: the route opted in (`resolveRunEnvelopePolicy`, else 422), it is
 *   an `agent()` route (`checkRouteClientToolsSupport`, else 422), and a
 *   client tool store resolved at boot (else 503).
 * - `output.structuredOutput` is both gates in front of
 *   `forwardedProps.responseSchema`: the route allows the key
 *   (`resolveRunEnvelopePolicy`, else 422), and `checkRouteResponseFormatSupport`,
 *   the preflight that turns an unsupported schema into a 422.
 * - `humanInTheLoop.interrupts` is `route.mode === "agent"`, the `canPark`
 *   every settle site passes; a chain/graph/workflow route is invoked without
 *   a checkpointer and cannot park.
 * - `humanInTheLoop.approvals` is "this route CAN pause for an approval that
 *   can be answered": an `agent()` route whose permissions store is
 *   interactive, on a runtime whose grant mode does not refuse every resume
 *   (`grantsRefuseEveryResume`). Whether a given turn WILL ask depends on its
 *   tools, persisted grants and the call itself, none of which is knowable
 *   without running it. Non-interactive fails a gate closed and bypass never
 *   consults one, so both advertise `false`.
 * - `humanInTheLoop.approveWithEdits` is `false`: `resolvePendingResume`
 *   accepts only once/always/deny and answers anything else with 400.
 * - `tools.parallelCalls` is `true` for an `agent()` route: the LangChain
 *   adapter pins `createAgent`'s v2 one-task-per-call execution.
 * - `transport.streaming` and `transport.httpBinary` are `true` for every
 *   route: the handler serves the SSE binding, and the HTTP+protobuf binding
 *   whenever the request's `Accept` admits it (`@b4run/ag-ui/sse` owns the
 *   rule; `agui-endpoint.test.ts` proves both). `websocket`, `resumable` and
 *   `pushNotifications` are omitted: nothing serves them, and nothing
 *   settles them as false either.
 * - `reasoning` is `checkRouteReasoningSupport`: the chat-model factory
 *   forwards an OpenAI reasoning `summary` or an Anthropic thinking budget
 *   exactly when `resolveReasoningConfig(...).streams` is true, the adapter
 *   turns the resulting blocks into `reasoning` chunks, and the translator
 *   frames them as `REASONING_*` — so a descriptor route advertises
 *   `{ supported: true, streaming: true, encrypted: false }` exactly then
 *   (redacted/encrypted material is dropped, never carried), and
 *   `{ supported: false }` otherwise: effort alone, no `reasoning`, a config
 *   the factory rejects, a chain/graph/workflow route, or a raw runnable.
 *   Pinned along the chain: `packages/langchain/test/reasoning-config.test.ts`
 *   (what streams), `packages/langchain/test/model-message-framing.test.ts`
 *   (blocks → `reasoning` chunks), `packages/ag-ui/test/outbound.test.ts`
 *   `describe("reasoning")` (chunks → `REASONING_*`).
 * - `state.snapshots` and `state.deltas` are `false` for every route: no
 *   code emits `STATE_SNAPSHOT` or `STATE_DELTA`. `state.persistentState` is
 *   `true` for an `agent()` route, whose compiled graph embeds the boot
 *   checkpointer, and `false` for a chain, graph or workflow route, invoked
 *   once without one. A raw runnable is never handed the checkpointer, so
 *   whether it persists is its own code's to decide and the field is omitted
 *   — as it is on a boot that cannot load route modules. `state.memory` is
 *   omitted: whether an app
 *   wires long-term memory is tool wiring this handler cannot see.
 * - `multimodal.input` is `checkRouteModalitySupport`: the model profile
 *   `resolveModalitySupport` reads, the same judgment `toLangChainContent`
 *   applies at run time to keep or drop each part — `image` and `pdf` are
 *   their inline-data support, `audio` and `video` theirs. `file` is `false`:
 *   it is AG-UI's flag for arbitrary uploads the four part types do not
 *   cover, and a provider file handle is a source, not that. `output` is all
 *   `false`: AG-UI 1.0 defines no image or audio output carrier. The section
 *   is omitted for a raw runnable, a chain/graph/workflow route, or a
 *   provider package that is not installed or cannot be read — a broken
 *   provider install leaves the rest of the document standing.
 * - `multiAgent` is `checkRouteSubagents`: the dispatchable members of the
 *   same subagent registry the `task` tool is built from (explicit
 *   registrations and `subagents/` convention routes, minus any the delegation
 *   policy denies outright), each with its model-facing description. The
 *   translator presents what `task` starts as `SUBAGENT_STARTED/FINISHED/ERROR`
 *   with `subagentRunId` attribution, so `delegation` is true and `handoffs`
 *   false (B4.run never transfers the conversation). Omitted when the route
 *   has no subagents, and for every route that is not an `agent()` descriptor.
 *
 * AG-UI reads an omitted field as UNKNOWN, not unsupported, so a claim this
 * runtime cannot settle — what an agent route exporting a raw runnable does on
 * its own, or anything about a route on a boot that cannot load route modules
 * — is left out rather than guessed. A route module that fails to import is
 * not "unknown": the error propagates, as it does from `POST`'s preflight.
 *
 * Gated as `POST` is: an unknown route is 404 before middleware, and route
 * middleware runs before anything about the route is disclosed. Middleware
 * sees `method: "GET"`, no body, and the route params of a filled-in address.
 *
 * Pure: no `node:` imports, so the module is reachable from the edge bundle.
 */

import type { AgentCapabilities } from "@ag-ui/core"
import type { B4Config } from "@b4run/core"
import type { PermissionsStore } from "@b4run/permissions"
import type { MiddlewareHandler, MiddlewareRequest } from "@b4run/sdk"
import {
  type BootResolvedInstances,
  checkRouteClientToolsSupport,
  checkRouteModalitySupport,
  checkRouteReasoningSupport,
  checkRouteResponseFormatSupport,
  checkRouteSubagents,
  type RouteSubagentInfo,
} from "../runtime/execute-route-core.js"
import { createRouteAssistantId } from "../runtime/route-identity.js"
import { type ApprovalGrantRuntime, grantsRefuseEveryResume } from "./approval-grants.js"
import { requestPrincipal } from "./auth.js"
import type { ClientToolRuntime } from "./client-tool-runtime.js"
import { headersToRecord, runMiddleware } from "./middleware.js"
import { RESPONSE_SCHEMA_KEY } from "./response-schema.js"
import { resolveRunEnvelopePolicy } from "./run-envelope.js"
import type { RuntimeRegistry } from "./runtime-registry-core.js"
import { createRequestErrorBody } from "./server-errors.js"
import { statusResponse } from "./status-response.js"

/** What the handler serves, for every route: SSE, and protobuf when asked. */
const TRANSPORT: NonNullable<AgentCapabilities["transport"]> = {
  httpBinary: true,
  streaming: true,
}

/** Nothing reasoning-shaped reaches the wire from this route (module comment). */
const NO_REASONING: NonNullable<AgentCapabilities["reasoning"]> = { supported: false }
/** The route's config makes reasoning text stream (module comment). */
const STREAMED_REASONING: NonNullable<AgentCapabilities["reasoning"]> = {
  encrypted: false,
  streaming: true,
  supported: true,
}

/** No route emits state events; persistence is B4.run's only when it wires the checkpointer. */
function stateCapabilities(
  persistentState: boolean | undefined,
): NonNullable<AgentCapabilities["state"]> {
  return {
    deltas: false,
    ...(persistentState !== undefined ? { persistentState } : {}),
    snapshots: false,
  }
}

export interface AgUiCapabilitiesRequestOptions {
  readonly appRoot: string
  /** The boot-resolved grant mode and store, as `POST`'s resume gate reads them. */
  readonly approvalGrants?: ApprovalGrantRuntime
  readonly boot?: Pick<BootResolvedInstances, "bootFallbacks" | "config" | "staticModules">
  /** The boot-resolved client tool store, as `POST` reads it. */
  readonly clientTools?: Pick<ClientToolRuntime, "store">
  readonly config?: B4Config
  readonly middleware: MiddlewareHandler | undefined
  /** Test seam: the provider-package import the `multimodal` preflight does. */
  readonly modelImporter?: Parameters<typeof checkRouteModalitySupport>[0]["importer"]
  readonly permissionsStore?: PermissionsStore | (() => Promise<PermissionsStore>)
  readonly registry: RuntimeRegistry
  readonly request: Request
  readonly routeKey: string
}

export async function handleAgUiCapabilitiesRequest(
  options: AgUiCapabilitiesRequestOptions,
): Promise<Response> {
  const { middleware, registry, request, routeKey } = options

  const route = registry.lookup(routeKey)
  if (!route) {
    return Response.json(createRequestErrorBody(`Unknown route: ${routeKey}`), { status: 404 })
  }

  const requestUrl = new URL(request.url)
  const middlewareRequest: MiddlewareRequest = {
    assistantId: createRouteAssistantId(route.routeId, route.mode),
    headers: headersToRecord(request.headers),
    principal: requestPrincipal(request),
    method: "GET",
    params: route.params ?? {},
    routeId: route.routeId,
    url: `${requestUrl.pathname}${requestUrl.search}`,
  }
  const middlewareResult = await runMiddleware(middleware, middlewareRequest)
  if (middlewareResult.action === "reject") {
    return statusResponse(middlewareResult.status, middlewareResult.body)
  }

  const capabilities = await deriveAgUiCapabilities(options, route)
  // Per caller: middleware decided this caller may see it, and a shared cache
  // must not hand it to one that middleware would have refused.
  return Response.json(capabilities, { headers: { "cache-control": "no-store" } })
}

/** Native document shared with the standard catalog, after caller authorization.
 * Catalog callers must supply an authorized-only registry/manifest view. */
export async function deriveAgUiCapabilities(
  options: Omit<AgUiCapabilitiesRequestOptions, "middleware" | "request" | "routeKey">,
  route: RuntimeRegistry["entries"][number],
  resolved?: Pick<BootResolvedInstances, "checkpointer">,
): Promise<AgentCapabilities> {
  return route.mode === "agent"
    ? await agentCapabilities(options, route, resolved)
    : // Invoked once, without a checkpointer: no model tool calls, no parks,
      // and `POST` refuses both client tools and a response schema.
      {
        humanInTheLoop: {
          approvals: false,
          approveWithEdits: false,
          interrupts: false,
          supported: false,
        },
        output: { structuredOutput: false },
        reasoning: NO_REASONING,
        state: stateCapabilities(false),
        tools: { clientProvided: false, supported: false },
        transport: TRANSPORT,
      }
}

async function agentCapabilities(
  options: Omit<AgUiCapabilitiesRequestOptions, "middleware" | "request" | "routeKey">,
  route: RuntimeRegistry["entries"][number],
  resolved?: Pick<BootResolvedInstances, "checkpointer">,
): Promise<AgentCapabilities> {
  const bootFallbacks = options.boot?.bootFallbacks
  const routeModule = {
    appRoot: options.appRoot,
    bootFallbacks,
    routeFile: route.routeFile,
    routeId: route.routeId,
  }
  let isDescriptor: boolean
  let structuredOutput: boolean
  let streamsReasoning: boolean
  let modality: Awaited<ReturnType<typeof checkRouteModalitySupport>>
  let subagents: readonly RouteSubagentInfo[]
  try {
    // All four preflights share one memoized module load.
    isDescriptor = (await checkRouteClientToolsSupport(routeModule)).ok
    structuredOutput = (await checkRouteResponseFormatSupport(routeModule)).ok
    const reasoningSupport = await checkRouteReasoningSupport(routeModule)
    streamsReasoning = reasoningSupport.ok && reasoningSupport.streams
    modality = await checkRouteModalitySupport({
      ...routeModule,
      ...(options.modelImporter !== undefined ? { importer: options.modelImporter } : {}),
    })
    const subagentSupport = await checkRouteSubagents({
      ...routeModule,
      ...(options.registry.manifest !== undefined
        ? { routeManifest: options.registry.manifest }
        : {}),
      ...(options.boot?.staticModules !== undefined
        ? { staticModules: options.boot.staticModules }
        : {}),
    })
    subagents = subagentSupport.ok ? subagentSupport.subagents : []
  } catch (error) {
    // With node fallbacks the load is the one `POST` would do, and its
    // failure is the route's — surfaced, never dressed up as a document.
    if (bootFallbacks) throw error
    // Without them, and without a static manifest seeding the module cache,
    // this runtime cannot read route modules here at all: nothing about the
    // route is settled, so nothing the module settles is claimed — only what
    // is true of every route.
    return { reasoning: NO_REASONING, state: stateCapabilities(undefined), transport: TRANSPORT }
  }

  const grants = options.approvalGrants
  const approvalsAnswerable =
    grants === undefined || !grantsRefuseEveryResume(grants.mode, grants.store)
  const approvals =
    isDescriptor &&
    approvalsAnswerable &&
    (await permissionsMode(options.permissionsStore)) === "interactive"
  const envelopePolicy = resolveRunEnvelopePolicy(
    options.config ?? options.boot?.config,
    route.routeId,
  )
  const clientProvided =
    isDescriptor && envelopePolicy.clientTools && options.clientTools?.store !== undefined
  const schemaAllowed =
    envelopePolicy.forwardedProps === true ||
    envelopePolicy.forwardedProps.includes(RESPONSE_SCHEMA_KEY)
  return {
    humanInTheLoop: {
      approveWithEdits: false,
      ...(resolved === undefined || (isDescriptor && resolved.checkpointer !== undefined)
        ? { interrupts: true, supported: true }
        : {}),
      // A raw runnable gets none of B4.run's permission gates wired in; what
      // it does on its own is not this runtime's to claim.
      ...(isDescriptor && (resolved === undefined || resolved.checkpointer !== undefined)
        ? { approvals }
        : {}),
    },
    ...(modality.ok
      ? {
          multimodal: {
            // `file` is AG-UI's "arbitrary uploads the four parts do not
            // cover"; a provider file HANDLE is a source, not that flag.
            input: {
              audio: modality.support.audio,
              file: false,
              image: modality.support.image.data,
              pdf: modality.support.pdf.data,
              video: modality.support.video,
            },
            // AG-UI 1.0 defines no image/audio output carrier.
            output: { audio: false, image: false },
          },
        }
      : {}),
    ...(subagents.length > 0
      ? {
          multiAgent: {
            delegation: true,
            handoffs: false,
            subagents: subagents.map((subagent) => ({ ...subagent })),
            supported: true,
          },
        }
      : {}),
    output: { structuredOutput: schemaAllowed && structuredOutput },
    reasoning: streamsReasoning ? STREAMED_REASONING : NO_REASONING,
    state: stateCapabilities(
      isDescriptor && (resolved === undefined || resolved.checkpointer !== undefined)
        ? true
        : undefined,
    ),
    tools: {
      clientProvided,
      ...(isDescriptor ? { parallelCalls: true, supported: true } : {}),
    },
    transport: TRANSPORT,
  }
}

async function permissionsMode(
  store: AgUiCapabilitiesRequestOptions["permissionsStore"],
): Promise<PermissionsStore["mode"] | undefined> {
  if (store === undefined) return undefined
  return (typeof store === "function" ? await store() : store).mode
}
