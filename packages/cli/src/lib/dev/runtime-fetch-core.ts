import type { B4Config } from "@b4run/core"
import { configureApprovalGrants, loadB4Config, seedB4Config } from "@b4run/core"
import type { MemoryStore } from "@b4run/memory"
import type { PermissionsStore } from "@b4run/permissions"
import type {
  ApprovalGrantMode,
  AuthDefinition,
  InterruptGrantStore,
  MiddlewareAfterHook,
  MiddlewareHandler,
  ThreadAccessPolicy,
} from "@b4run/sdk"
import { isAuthDefinition } from "@b4run/sdk"
import type { ThreadsStore } from "@b4run/sqlite-storage"
import type { BaseCheckpointSaver } from "@langchain/langgraph-checkpoint"
import {
  collectRuntimeCapabilityGaps,
  formatRuntimeCapabilityViolations,
} from "../runtime/edge-capability-report.js"
import {
  type BootResolvedInstances,
  type PreparedRouteModules,
  type RuntimeBootFallbacks,
  seedPreparedRouteModules,
} from "../runtime/execute-route-core.js"
import { pureJoin } from "../runtime/pure-path.js"
import type { SandboxManager } from "../runtime/sandbox-manager.js"
import { runShutdownSteps } from "../runtime/shutdown.js"
import type { B4StaticModules } from "../runtime/static-modules-core.js"
import {
  NO_WORKSPACE_PROTOCOL,
  openedWorkspaceProtocol,
  workspaceProtocolPolicyMessage,
} from "../runtime/workspace-protocol.js"
import { checkAgentProtocolDefault } from "../verify/check-runtime.js"
import { handleAgUiFetchRequest } from "./agui-handler.js"
import {
  type ApprovalGrantRuntime,
  resolveApprovalGrantRetentionMs,
  validateInterruptGrantStore,
} from "./approval-grants.js"
import { authBootLine, bindAuth, requestPrincipal, setRequestPrincipal } from "./auth.js"
import {
  payloadTooLarge,
  RequestBodyTimeoutError,
  RequestBodyTooLargeError,
  readBoundedText,
} from "./bounded-body.js"
import {
  anyRouteOptsInToClientTools,
  type ClientToolRuntime,
  resolveClientToolRetentionMs,
  resolveClientToolTtlMs,
  resolveRecordsServerCalls,
  validateClientToolStore,
} from "./client-tool-runtime.js"
import { applyCorsHeaders, corsPreflightResponse, resolveCorsPolicy } from "./cors.js"
import { createLiveTurnHub, type LiveTurnHub } from "./live-turn-hub.js"
import {
  callerOwnsNamespace,
  handleMemoryApproveRequest,
  handleMemoryListRequest,
  handleMemoryRejectRequest,
  type MemoryAccess,
} from "./memory-handler.js"
import { bindMiddleware } from "./middleware.js"
import { createPendingResumeClaims, type PendingResumeClaims } from "./pending-interrupts.js"
import { ProtocolError, protocolErrorResponse } from "./protocol/errors.js"
import { createProtocolRoutes } from "./protocol/routes.js"
import {
  bindRequestRunAdmission,
  claimRequestRun,
  forgetRequestRunAdmission,
  releaseRequestRun,
  requestRunAdmission,
} from "./request-run-admission.js"
import { validateClientForwardedProps } from "./run-envelope.js"
import { createRunRegistry, type RunRegistry } from "./run-registry.js"
import { errorStackOf, formatErrorChain } from "./runtime-error-report.js"
import {
  createRuntimeRegistryFromManifest,
  createStaticRuntimeRegistry,
  type RuntimeRegistry,
} from "./runtime-registry-core.js"
import type { RequestStores, StartRuntimeServerOptions } from "./runtime-server.js"
import { b4ErrorCodeOf, createExecutionErrorBody, createRequestErrorBody } from "./server-errors.js"
import { statusResponse } from "./status-response.js"
import { threadAccessBootLine, validateThreadAccessPolicy } from "./thread-access.js"
import { isThenable, makeThreadGate } from "./thread-gate.js"
import {
  INSPECT_BODY_MAX_BYTES,
  parseThreadWorkspaceRequest,
  threadWorkspaceResponse,
  uploaderStampProblem,
} from "./thread-workspace-http.js"

// ---------------------------------------------------------------------------
// Route-table types
// ---------------------------------------------------------------------------

export type RouteHandler = (request: Request, params: Record<string, string>) => Promise<Response>

/**
 * Boot state threaded verbatim into every route execution: the supplied
 * B4Config (so no route re-reads `b4.config.ts`) and the node filesystem
 * fallback bag (absent on edge runtimes, where every store is injected).
 */
export type RouteBoot = Pick<BootResolvedInstances, "bootFallbacks" | "config">

/**
 * Fail loudly for the inputs a correct run cannot do without. Which inputs
 * throw and which degrade to a documented default is enumerated once, on
 * `requireFallbacks` in `execute-route-core.ts` — that list covers this
 * module too.
 */
function requireBoot(
  fallbacks: RuntimeBootFallbacks | undefined,
  what: string,
): RuntimeBootFallbacks {
  if (fallbacks) return fallbacks
  throw new Error(
    `${what}: no instance provided and this runtime has no filesystem fallback — pass one via options (see the edge deployment docs).`,
  )
}

/**
 * The same failure `requireBoot` reports, raised at first USE rather than at
 * boot. Reached only when `requestStores` is supplied on a runtime with no
 * filesystem fallback and the factory did not return the store this request
 * needs — the one case where boot cannot decide whether a store is missing.
 *
 * Its own class because `fetch`'s catch-all would otherwise flatten it into a
 * generic 500 with no message: before this seam existed the same
 * misconfiguration rejected `createRuntimeFetchHandler` at boot with the store's
 * name in it, and an operator whose generated `stores.mjs` omits a store must
 * still be told WHICH one.
 */
class MissingStoreError extends Error {
  /** Registry code, read back by `b4ErrorCodeOf`. */
  readonly code = "B4_E5301"
  constructor(readonly store: string) {
    super(
      `${store}: no instance provided and this runtime has no filesystem fallback — pass one via options (see the edge deployment docs).`,
    )
    this.name = "MissingStoreError"
  }
}

function requireStore<T>(store: T | undefined, what: string): T {
  if (store) return store
  throw new MissingStoreError(what)
}

/**
 * A resolved thread-access policy that is not a policy. Raised at boot, from
 * here rather than from the loader, because this is the ONE seam all three
 * resolution layers pass through — the disk probe validates on its way out, but
 * an injected `options.threadAccess` and a hand-built `modules.threadAccess`
 * never touch it, and both cross a boundary where the type is erased.
 *
 * A local class, not `CliError`: `../output.js` is node-only and this module is
 * in the `@b4run/cli/fetch` graph. `b4ErrorCodeOf` reads the code back, the
 * same way it does for `MissingStoreError`.
 */
class ThreadAccessPolicyError extends Error {
  readonly code = "B4_E3003"
  constructor(source: string, reason: string) {
    super(
      `Thread access policy from ${source} is not a valid policy: ${reason}. ` +
        "B4.run will not boot with a policy it cannot apply, because every thread endpoint would be ungated.",
    )
    this.name = "ThreadAccessPolicyError"
  }
}

/**
 * The entry point says this build saw a policy file; the manifest beside it
 * carries no thread-access entry at all. Those two artifacts did not come from
 * the same build, and on a runtime with no filesystem the difference is not
 * recoverable — so this fails the boot rather than serving every thread
 * endpoint open while logging that the app has no policy.
 *
 * A local class for the same reason `ThreadAccessPolicyError` is one:
 * `../output.js` is node-only and this module is in the `@b4run/cli/fetch`
 * graph. Same registry code, because from an operator's seat this IS the policy
 * failing to load — it just failed at the build boundary rather than at import.
 */
class StaleThreadAccessManifestError extends Error {
  readonly code = "B4_E3003"
  constructor() {
    super(
      "This app was built with a thread access policy, but the static module manifest it " +
        "booted with carries no thread access entry — the manifest is older than the build " +
        "that stamped the policy. B4.run will not boot with every thread endpoint ungated: " +
        "re-run `b4 build` and deploy the whole build output together.",
    )
    this.name = "StaleThreadAccessManifestError"
  }
}

class UnboundThreadAccessManifestError extends Error {
  readonly code = "B4_E3003"
  constructor() {
    super(
      "This app was built with a thread access policy, but the static module manifest it " +
        "booted with binds its thread access entry to nothing. B4.run will not boot with every " +
        "thread endpoint ungated: re-run `b4 build` and deploy the whole build output together.",
    )
    this.name = "UnboundThreadAccessManifestError"
  }
}

function threadAccessSourceLabel(source: {
  readonly fromManifest: boolean
  readonly fromOptions: boolean
}): string {
  if (source.fromOptions) return "the runtime options"
  if (source.fromManifest) return "the build manifest"
  return "src/thread-access.ts"
}

/**
 * A gated feature this app is configured for that this runtime cannot serve —
 * the REQUEST-time half of the `hono` target's build gate, raising the same
 * `B4_E1005`.
 *
 * Detected once at boot (`collectRuntimeCapabilityGaps`) and raised from
 * `fetch` rather than rejecting the handler's construction, for two reasons:
 * the emitted `app.mjs` builds its handler inside the first request, so a boot
 * rejection surfaces as an unattributed 500 with no dedupe; and going through
 * `fetch`'s catch-all gives this the identical operator experience as
 * `MissingStoreError` — the cause on stderr exactly once, the code and the
 * docs URL in the body.
 *
 * Raised for EVERY request, health checks included. That is the point: this is
 * a deployment mistake, not a request mistake, and a rollout that keeps passing
 * its health check while silently ignoring the `sandbox` block is the exact
 * failure the spec forbids.
 */
class RuntimeCapabilityError extends Error {
  /** Registry code, read back by `b4ErrorCodeOf`. Same code the build gate throws. */
  readonly code = "B4_E1005"
  constructor(message: string) {
    super(message)
    this.name = "RuntimeCapabilityError"
  }
}

/**
 * True for a body the runtime is still producing after `fetch` resolves: an
 * AG-UI event stream in either HTTP binding, `text/event-stream` or
 * `application/vnd.ag-ui.event+proto`, with or without parameters
 * (`; charset=utf-8`).
 *
 * Deliberately not an exact compare: this predicate decides whether the
 * response is still producing bytes after `fetch` resolves, and a producer that
 * one day appends a charset would otherwise silently downgrade a live stream to
 * "settled" — releasing sandboxes and disposing per-request stores mid-stream,
 * the exact failure the tracking exists to prevent. The protobuf media type is
 * spelled here rather than imported: `@b4run/ag-ui/sse` exports no constant for
 * it, and `request-stores.test.ts` ties the literal to what that negotiator
 * emits and checks a protobuf body holds the in-flight slot until it is read.
 *
 * Exported for the tests: no route produces a parameterized content-type today,
 * so the guard is only reachable directly.
 */
export function isStreamingBody(contentType: string | null): boolean {
  const mediaType = contentType?.split(";", 1)[0]?.trim().toLowerCase()
  return mediaType === "text/event-stream" || mediaType === "application/vnd.ag-ui.event+proto"
}

export interface RouteMatcher {
  readonly method: string
  readonly pattern: RegExp
  readonly handle: RouteHandler
  /**
   * What this route needs from the per-request store seam, when it is not the
   * default of "every store, built before dispatch":
   *
   * - `"liveness"` — none. `/healthz` answers whether the process serves HTTP,
   *   so the store factory must not run for it: on the vercel target that
   *   factory reaches for `DATABASE_URL`, and a deployment missing it looked
   *   completely down instead of "up, not ready" (#688).
   * - `"readiness"` — every store, but a factory that throws is REPORTED by the
   *   route rather than turned into the catch-all 500, because naming the
   *   failing dependency is the whole point of `/readyz`.
   */
  readonly probe?: "liveness" | "readiness"
}

/**
 * One store's readiness verdict. `error` is the redacted failure message —
 * see `redactCredentials` — and `code` the registry code when the error
 * carried one (a store the edge factory omitted reports `B4_E5301`).
 */
export type ReadinessCheck =
  | { readonly status: "ok" }
  | { readonly status: "failed"; readonly error: string; readonly code?: string }

export interface ReadinessReport {
  readonly status: "ready" | "not_ready"
  readonly checks: Record<string, ReadinessCheck>
}

/** Longest failure message `/readyz` will echo back; a driver stack is not a probe result. */
const READINESS_ERROR_MAX_CHARS = 500

/**
 * Strip the userinfo out of every URL in a message: a driver that fails to
 * connect frequently quotes the connection string it was given, and a probe
 * body is served to whoever asked. `postgres://app:s3cret@db/b4` becomes
 * `postgres://***@db/b4` — the host stays, because "which database" is the
 * useful half.
 */
export function redactCredentials(message: string): string {
  return message.replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi, "$1***@")
}

/**
 * Rendered through `formatErrorChain`, for the same reason the catch-all uses
 * it: the Postgres drivers reject with a DOM `ErrorEvent`, which is not an
 * `Error` and whose `String()` is `[object ErrorEvent]` — so the one failure
 * `/readyz` exists to name would arrive with no name at all. The chain also
 * carries the root cause's own code, which a single message would drop.
 *
 * Then redacted, and that order matters: the chain is built from driver
 * messages, and a driver that could not connect frequently quotes the whole
 * connection string back. The catch-all only logs its chain to stderr; this one
 * goes into a response body, so it is redacted before it is served.
 */
function describeReadinessFailure(error: unknown): Extract<ReadinessCheck, { status: "failed" }> {
  const message = redactCredentials(formatErrorChain(error)).slice(0, READINESS_ERROR_MAX_CHARS)
  // `b4ErrorCodeOf`, not the chain's own `code`: this field is the registry
  // code an operator can look up, and the registry is what validates it.
  const code = b4ErrorCodeOf(error)
  return { error: message, status: "failed", ...(code ? { code } : {}) }
}

/**
 * Thread id no thread will ever carry, so each store probe is a real query
 * against the real schema that reads nothing back. Stores that migrate lazily
 * (the Postgres trio) run their migration on the way, which is what makes a
 * fresh database report ready only once its schema exists.
 */
const READINESS_PROBE_THREAD_ID = "b4-readyz-probe"

/** A store that can migrate exposes `ready()`; the probe awaits it when present. */
async function awaitReady(store: unknown): Promise<void> {
  const ready = (store as { ready?: unknown }).ready
  if (typeof ready === "function") await (ready as () => Promise<void>).call(store)
}

/**
 * What one request keeps alive: the stores built for it, and the two lifetimes
 * that must BOTH end before those stores may be disposed — the response body,
 * and any run slot the request's route work still holds.
 */
interface RequestLifetime {
  readonly request: Request
  removeAdmissionListener?: () => void
  readonly stores: RequestStores
  /**
   * Why `stores` is empty when the factory was supposed to fill it — set only
   * for a readiness probe, which reports the failure instead of raising it.
   */
  readonly storesError?: unknown
  /** The response, including a streaming body, has fully settled. */
  bodySettled: boolean
  /** Run slots this request claimed that have not been released yet. */
  pendingRuns: number
  /** Body settled AND every run released: nothing more can reference this. */
  settled: boolean
  /**
   * This request's own shutdown signal source, created on first use.
   *
   * Per request rather than per handler because an AbortController is an I/O
   * object on workerd: one created while serving request A throws
   * "Cannot perform I/O on behalf of a different request" the moment request B
   * touches it — and since a worker builds its handler inside the FIRST
   * request (global scope refuses to construct an AbortController at all), a
   * handler-scoped one made every request after the first fail. Dropped in
   * `maybeSettle`, which is what keeps the live set from growing once per
   * request forever.
   */
  shutdownController?: AbortController
}

// ---------------------------------------------------------------------------
// Fetch-handler factory — the transport-agnostic runtime core
// ---------------------------------------------------------------------------

export interface RuntimeFetchHandler {
  readonly fetch: (request: Request) => Promise<Response>
  readonly close: () => Promise<void>
  readonly state: {
    acceptingRequests: boolean
    activeRequests: number
    closed: boolean
  }
  /**
   * @deprecated Vestigial, and kept only because this interface is published
   * API. Nothing in the request path reads it: shutdown is tested through the
   * plain `shutdownReason` value, and the abortable signal every run listens to
   * is minted PER REQUEST by `getShutdownSignal` (a single handler-scoped
   * AbortController cannot work on workerd — it is an I/O object bound to
   * whichever request constructed it). `close()` still aborts this one, but no
   * listener is ever attached, so subscribing to it observes nothing.
   *
   * To be notified of shutdown, await `close()`. Slated for removal in the next
   * major; removing it now would be a breaking change for a published package.
   */
  readonly shutdownController: AbortController
}

/** How long close() waits for in-flight requests before proceeding anyway. */
const CLOSE_DRAIN_DEADLINE_MS = 30_000
const AP_SSE_HEARTBEAT_INTERVAL_MS = 15_000
const _AP_SSE_HEARTBEAT = new TextEncoder().encode(": ping\n\n")
const AP_ATTACH_DIGEST_MAX_BYTES = 2 * 1024 * 1024
const AP_ATTACH_MAX_VIEWERS = 16

export async function createRuntimeFetchHandler(
  options: StartRuntimeServerOptions & {
    /** Internal/test hook: override the close() drain deadline (default 30s). */
    readonly drainDeadlineMs?: number
    /** Internal Node hint for an absent default SQLite installation. */
    readonly deferEmptyProtocolStorage?: boolean
    /** Internal/test hook: override AP SSE heartbeat interval (default 15s). */
    readonly apSseHeartbeatIntervalMs?: number
    /** Serialized-bytes cap for a live turn's shared digest (default 2 MiB). */
    readonly apAttachDigestMaxBytes?: number
    /** Per-thread cap on concurrent `GET /runs/stream` attachers (default 16). */
    readonly apAttachMaxViewers?: number
  },
): Promise<RuntimeFetchHandler> {
  // The node filesystem fallbacks, when this runtime has any. `b4 dev` /
  // `b4 start` (and every existing test) come through
  // `runtime-fetch-handler.ts`, which supplies `nodeBootFallbacks`. An edge
  // caller supplies none: each store must then be injected, or the first use
  // throws with a message naming what is missing.
  const fallbacks = options.bootFallbacks
  // One read for every boot-time config decision — CORS and the AG-UI run
  // envelope's per-route opt-ins. Deliberately NOT folded into `boot.config`
  // below: that field means "the caller supplied a config object, so
  // `b4.config.ts` must never be read", and a disk-loaded value there would
  // erase the distinction route execution branches on.
  const bootConfig = await readBootB4Config(options)
  const boot: RouteBoot = {
    ...(options.config ? { config: options.config } : {}),
    ...(fallbacks ? { bootFallbacks: fallbacks } : {}),
  }
  // Seed the config memo FIRST — every node fallback below (stores, sandbox,
  // memory, permissions) goes through loadB4Config, and a supplied config
  // means `b4.config.ts` must never be read from disk.
  if (options.config && fallbacks) {
    seedB4Config(options.appRoot, options.config)
  }
  // No `modules` means the route tree must be walked — a node-only capability
  // reached through the boot fallbacks, never imported here (that would put
  // `node:fs` back in the fetch graph).
  const registry = options.modules
    ? createStaticRuntimeRegistry(options.appRoot, options.modules)
    : createRuntimeRegistryFromManifest(
        await requireBoot(fallbacks, "routeManifest").discoverRouteManifest(options.appRoot),
      )
  checkAgentProtocolDefault(bootConfig, registry.entries)
  if (options.modules) {
    // Pre-populate the per-route prepared-modules cache (execute-route.ts)
    // from the static manifest so every route's first request also skips its
    // dynamic loads — cache hit = static, cache miss = dynamic (unreachable
    // here since every route in the registry came from `modules.routes`).
    seedPreparedRouteModules(
      new Map(
        options.modules.routes.map((route) => [
          route.routeFile,
          {
            memory: route.memory,
            module: route.module,
            stateFields: route.stateFields,
            tools: route.tools,
          } satisfies PreparedRouteModules,
        ]),
      ),
    )
  }
  // Caller-supplied instances win over every fallback resolution below —
  // an injected store means the corresponding disk/sqlite path never runs.
  // Bound here, once per runtime: a lifecycle definition (`setup`/`dispose`)
  // becomes a plain handler with its lazy `setup` folded in, and its `dispose`
  // is what `close()` below drives. Nothing past this line sees the definition.
  const boundMiddleware = bindMiddleware(
    options.middleware ??
      options.modules?.middleware ??
      // Middleware is optional by contract, so a runtime with no filesystem
      // fallback resolves "none" rather than failing the boot.
      (await fallbacks?.loadMiddleware(options.appRoot)),
    { appRoot: options.appRoot },
  )
  const middleware = boundMiddleware.handler
  const middlewareAfter = boundMiddleware.after
  // After the request drain, so a `dispose` never ends a pool a request is
  // still using. A rejection is the operator's to see, not a reason to wedge
  // shutdown: the process is exiting either way.
  const disposeMiddleware = async (): Promise<void> => {
    try {
      await boundMiddleware.dispose()
    } catch (error) {
      console.error(
        `B4.run: middleware dispose() failed — ${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }
  // The app's `src/auth.ts`, resolved like the thread-access policy below and
  // for the same reason fail-closed: an auth file that exists but binds
  // nothing throws B4_E3005 rather than serving every request anonymously.
  // `authExpected` is the same stale-manifest guard as `threadAccessExpected`.
  if (options.authExpected && options.modules && options.modules.auth === undefined) {
    throw Object.assign(
      new Error(
        "This build found src/auth.ts, but its static module manifest carries no auth entry, so " +
          "every request would be anonymous. The manifest and the entry point come from different " +
          "builds — re-run `b4 build`.",
      ),
      { code: "B4_E3005" },
    )
  }
  const auth: AuthDefinition | undefined =
    options.auth ?? options.modules?.auth ?? (await fallbacks?.loadAuth?.(options.appRoot))
  if (auth !== undefined && !isAuthDefinition(auth)) {
    throw Object.assign(
      new Error("The supplied auth did not come from `defineAuth`, so it cannot be bound."),
      { code: "B4_E3005" },
    )
  }
  const boundAuth = bindAuth(auth, { appRoot: options.appRoot })
  console.log(authBootLine(auth !== undefined))
  const disposeAuth = async (): Promise<void> => {
    try {
      await boundAuth.dispose()
    } catch (error) {
      console.error(
        `B4.run: auth dispose() failed — ${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }
  // BEFORE the resolution below, because the resolution cannot tell the
  // difference this catches: a stale manifest resolves to `undefined` exactly
  // like an app that never had a policy, and then falls through to the disk
  // probe — which reads a missing file as "no policy" and serves every thread
  // endpoint open.
  //
  // With the build's record set, the manifest must carry a DEFINED policy. A
  // key that was never emitted means the manifest predates the policy; a key
  // present and bound to undefined is not a policy either, and no generated
  // manifest emits it (`normalizeThreadAccessModule` throws instead), so only
  // a hand-built or tampered manifest reaches that branch. Both refuse.
  //
  // Scoped to a manifest boot on purpose: without `modules` the policy comes
  // from the disk probe, which reads the app's CURRENT state and so cannot be
  // stale in this way.
  if (options.threadAccessExpected && options.modules) {
    if (!("threadAccess" in options.modules)) throw new StaleThreadAccessManifestError()
    if (options.modules.threadAccess === undefined) throw new UnboundThreadAccessManifestError()
  }
  // Authorization, unlike middleware, must never resolve to "allow all" by
  // accident: `loadThreadAccess` throws B4_E3003 rather than degrading when a
  // policy file exists but cannot be bound. An absent file resolves to
  // undefined — an app that never had a policy keeps today's behavior exactly.
  const threadAccess: ThreadAccessPolicy | undefined =
    options.threadAccess ??
    options.modules?.threadAccess ??
    (await fallbacks?.loadThreadAccess?.(options.appRoot))
  const threadAccessSource = {
    fromManifest: options.modules?.threadAccess !== undefined,
    fromOptions: options.threadAccess !== undefined,
    resolved: threadAccess !== undefined,
  }
  // Validated HERE, not only in the loader, so no layer can bypass the check:
  // the disk probe validates on its way out, but an injected policy and a
  // hand-built manifest entry both arrive with their types erased. Re-running
  // it on the disk value costs one shape check per boot and removes the
  // "which layer validated this?" question entirely.
  if (threadAccess !== undefined) {
    const reason = validateThreadAccessPolicy(threadAccess)
    if (reason)
      throw new ThreadAccessPolicyError(threadAccessSourceLabel(threadAccessSource), reason)
  }
  // One line per boot, and the only signal an operator has that a policy
  // vanished. Emitted AFTER resolution and validation, so any B4_E3003
  // pre-empts it: a boot that failed never claims to have bound anything.
  console.log(threadAccessBootLine(threadAccessSource))
  // `requestStores` makes the boot resolution below OPTIONAL, but only on a
  // runtime that has no filesystem to fall back to. Every node caller keeps
  // resolving exactly as before (it has `fallbacks`); an edge caller that
  // supplies stores per request would otherwise throw at boot, before its
  // factory ever ran. Anything neither layer supplies still fails loudly, just
  // at first use — see `requireStore`.
  const bootStoresOptional = Boolean(options.requestStores) && !fallbacks
  const threadsStore =
    options.threadsStore ??
    (bootStoresOptional
      ? undefined
      : await requireBoot(fallbacks, "threadsStore").resolveThreadsStore(options.appRoot))
  const checkpointer =
    options.checkpointer ??
    (bootStoresOptional
      ? undefined
      : await requireBoot(fallbacks, "checkpointer").resolveCheckpointer(options.appRoot))

  // ── Approval grants ──────────────────────────────────────────────────────
  //
  // Resolved once, at boot, from the same config every other store comes from.
  // `loadConfig` is memoized, so this is not a second disk read.
  //
  // `configureApprovalGrants` is called HERE as well as in
  // `prepareRouteExecution`, and the duplication is deliberate: this runtime
  // can answer `POST /threads/:id/resume` for a thread parked by an earlier
  // process, before it has prepared a single route, and the resume endpoint
  // must know the mode on its first request rather than on its second. The
  // latch only ratchets up, so calling it twice cannot weaken anything.
  const approvalConfig = (options.config ?? (await fallbacks?.loadConfig(options.appRoot)))
    ?.approvals
  const approvalGrantMode: ApprovalGrantMode = approvalConfig?.grants ?? "off"
  configureApprovalGrants(approvalGrantMode)
  // A config store is validated HERE, before the fallback — which would
  // otherwise hand the same unchecked config value back — is consulted.
  const interruptGrantStore: InterruptGrantStore | undefined =
    approvalGrantMode === "off"
      ? undefined
      : (validateInterruptGrantStore(approvalConfig?.grantStore) ??
        (await fallbacks?.resolveInterruptGrantStore?.(options.appRoot)))
  // Validated even when grants are off, like every other typed setting: a
  // mistyped value should fail the boot that would read it as configured. The
  // store is checked only when it would be used.
  const approvalGrantRetentionMs = resolveApprovalGrantRetentionMs(approvalConfig?.grantRetentionMs)
  if (approvalGrantMode !== "off" && !interruptGrantStore) {
    // Loud, once, at boot — not at the first resume. An operator who switched
    // grants on and got no store has a misconfiguration, and the request-time
    // symptom (`409 grant_unavailable`) points at the wrong thing.
    console.warn(
      `B4: approvals.grants is "${approvalGrantMode}" but no interrupt-grant store could be ` +
        `resolved for ${options.appRoot}. Approvals cannot be granted or consumed. Set ` +
        `approvals.grantStore in b4.config.ts, or run on a runtime with the node fallbacks.`,
    )
  }
  const approvalGrants: ApprovalGrantRuntime = {
    mode: approvalGrantMode,
    retentionMs: approvalGrantRetentionMs,
    ...(interruptGrantStore ? { store: interruptGrantStore } : {}),
    ...(approvalConfig?.grantTtlMs !== undefined ? { ttlMs: approvalConfig.grantTtlMs } : {}),
  }
  // ── Client-provided tools ────────────────────────────────────────────────
  //
  // Resolved once, at boot, like the grant store. The TTL and a configured
  // store are shape-checked here because `B4Config` has no runtime schema: a
  // mistyped value fails the boot rather than reading as configured while it
  // is ignored. A missing store is not fatal — the AG-UI handler refuses the
  // runs that would need one (`503 client_tool_store_unavailable`) — but it
  // is loud, once, here.
  const aguiConfig = bootConfig?.server?.agui
  // The `forwardedProps` allow list is read per request; a malformed one would
  // read as closed there, so it is refused here, once, instead.
  const forwardedPropsProblem = validateClientForwardedProps(aguiConfig?.clientForwardedProps)
  if (forwardedPropsProblem !== undefined) throw new Error(`B4: ${forwardedPropsProblem}`)
  const clientToolTtlMs = resolveClientToolTtlMs(aguiConfig?.clientToolTtlMs)
  const clientToolRetentionMs = resolveClientToolRetentionMs(aguiConfig?.clientToolRetentionMs)
  // A config store is validated HERE, before the fallback — which would
  // otherwise hand the same unchecked config value back — is consulted.
  const clientToolStore =
    validateClientToolStore(aguiConfig?.clientToolStore) ??
    (await fallbacks?.resolveClientToolCallStore?.(options.appRoot))
  if (anyRouteOptsInToClientTools(bootConfig) && !clientToolStore && !options.requestStores) {
    console.warn(
      `B4: server.agui.clientTools names routes but no client tool store could be resolved for ` +
        `${options.appRoot}. Runs that send client tools will be refused with a 503. Set ` +
        `server.agui.clientToolStore in b4.config.ts, or run on a runtime with the node fallbacks.`,
    )
  }
  const recordsServerCalls = resolveRecordsServerCalls(bootConfig)
  if (clientToolStore && !recordsServerCalls) {
    // Only the node fallback can get here: the default file is left over from
    // an earlier opt-in. It still closes calls parked back then; it does not
    // record server calls.
    console.warn(
      `B4: ${pureJoin(options.appRoot, ".b4", "client-tool-calls.sqlite")} exists but no route is listed in ` +
        `server.agui.clientTools and no server.agui.clientToolStore is set. It is kept so calls ` +
        `parked before the opt-in was removed can still be closed; server tool calls are not ` +
        `recorded. Delete the file to drop it.`,
    )
  }
  const clientTools: ClientToolRuntime = {
    ...(clientToolStore ? { store: clientToolStore } : {}),
    ttlMs: clientToolTtlMs,
    retentionMs: clientToolRetentionMs,
    recordsServerCalls,
  }
  // Degrades rather than throws HERE: sandboxing is opt-in, so no fallbacks
  // means no sandbox provider — the same result as an app with no `sandbox`
  // config, and the right answer for every node app. What was missing is the
  // other half: a runtime with no fallbacks that IS configured for a sandbox
  // was degrading silently too. `capabilityGaps` below draws that line.
  const sandboxManager =
    options.sandboxManager ??
    (await fallbacks?.resolveSandboxManager(
      options.appRoot,
      options.modules ? { built: true, artifact: options.modules.workspace } : {},
    ))

  let sandboxReaper: ReturnType<typeof setInterval> | undefined
  try {
    if (sandboxManager?.managed && options.requestStores)
      throw new Error(
        "Managed workspaces require stable boot-owned stores; requestStores is unsupported",
      )
    // A workspace endpoint with no policy would be open to anyone who reaches the port.
    // Checked against the RESOLVED policy, so an injected one counts and a missing file does not.
    const opened = openedWorkspaceProtocol(
      sandboxManager?.workspaceProtocol ?? NO_WORKSPACE_PROTOCOL,
    )
    if (opened.length > 0 && threadAccess === undefined)
      throw new Error(workspaceProtocolPolicyMessage(opened))
    // The request-time half of `assertEdgeCapabilities`. One pass at boot, raised
    // per request (see RuntimeCapabilityError). `hasFilesystemFallback` is what
    // keeps this off every node path: `runtime-fetch-handler.ts` applies
    // `nodeBootFallbacks` unconditionally, so `fallbacks` is always set there and
    // the collector returns empty before reading a single config key.
    const capabilityGaps = collectRuntimeCapabilityGaps({
      config: options.config,
      hasFilesystemFallback: Boolean(fallbacks),
      hasSandboxManager: Boolean(sandboxManager),
      routes: options.modules?.routes ?? [],
    })
    const capabilityError =
      capabilityGaps.length > 0
        ? new RuntimeCapabilityError(formatRuntimeCapabilityViolations(capabilityGaps))
        : undefined
    // Lazy, memoized, shared: resolveMemoryStore (and the sqlite it opens) runs
    // at most once per process, on the FIRST request that actually needs
    // memory — not unconditionally at boot for apps with no memory routes, and
    // not once per request for the capability path (execute-route.ts threads
    // this same thunk down instead of calling resolveMemoryStore itself).
    //
    // No cast needed: the config-facing store type is the full MemoryStore
    // contract (browse/stats/delete/listCandidates included), so the resolved
    // store satisfies the memory-candidate HTTP routes directly.
    let memoryStorePromise: Promise<MemoryStore> | undefined
    const getMemoryStore = (): Promise<MemoryStore> => {
      // `requireStore`, not `requireBoot`: memoryStore is the one slot with no
      // `requireStore` call site of its own, and it is reachable on a deployed
      // worker — the `/memory/candidates*` routes are registered unconditionally.
      // A plain Error here carries no `.code`, so `fetch`'s catch-all flattened
      // the documented B4_E5301 into an anonymous 500; the edge docs and
      // `edge-capabilities.ts` both promise the code, so raise the error that
      // actually has it.
      memoryStorePromise ??= options.memoryStore
        ? options.memoryStore()
        : (requireStore(fallbacks, "memoryStore").resolveMemoryStore(
            options.appRoot,
          ) as Promise<MemoryStore>)
      return memoryStorePromise
    }

    // Permissions store: an injected `options.permissionsStore` wins REGARDLESS
    // of permissionsMode — the caller has taken over resolution entirely (it may
    // itself be an instance or a per-request factory). Otherwise, per
    // StartRuntimeServerOptions.permissionsMode: "boot" (production) loads once
    // here and reuses the instance; the default "per-request" (dev) hands route
    // execution a factory that re-loads `.b4/permissions.json` each request,
    // so HITL "Always" grants written mid-process apply immediately — the one
    // deliberate per-request read kept.
    const resolvePermissions = (): Promise<PermissionsStore> =>
      requireBoot(fallbacks, "permissionsStore").resolvePermissionsStore(options.appRoot)
    const permissionsStore: PermissionsStore | (() => Promise<PermissionsStore>) | undefined =
      options.permissionsStore ??
      (bootStoresOptional
        ? undefined
        : options.permissionsMode === "boot"
          ? await resolvePermissions()
          : resolvePermissions)

    if (sandboxManager) {
      sandboxReaper = setInterval(() => {
        void sandboxManager
          .reapIdle()
          .catch((error) => console.error("Sandbox idle release failed", error))
      }, 60_000)
      sandboxReaper.unref?.()
    }

    const state = {
      acceptingRequests: true,
      activeRequests: 0,
      closed: false,
    }
    // Shutdown is represented twice, and the split is the whole fix for workerd.
    //
    //  • `shutdownReason` is a PLAIN VALUE. Every "are we shutting down?" test
    //    reads this, so no request has to touch an AbortSignal that belongs to
    //    another request's I/O context;
    //  • the signal itself is minted PER REQUEST by `getShutdownSignal` below and
    //    registered here, so `close()` can still abort all of them at once.
    //
    // `shutdownController` survives only as the handler's public handle (nothing
    // in the request path reads it any more). It stays because it is part of the
    // exported RuntimeFetchHandler shape; on workerd it is constructed inside the
    // first request and then never touched again, which is harmless.
    const shutdownController = new AbortController()
    let shutdownReason: Error | undefined
    /** Per-request shutdown sources that may still have listeners attached. */
    const liveShutdownControllers = new Set<AbortController>()

    // Process-local in-flight run tracking: enables the concurrency gate, the
    // per-run abort signal, and POST /threads/:id/cancel. Scoped to this handler
    // (not module-level) so multiple handler instances in one process — which the
    // (Request) => Response core exists to allow — stay isolated.
    //
    // Lives out here rather than inside buildRouteTable because close() drains on
    // it: a run whose HTTP response has already been sent can still be executing
    // (a cancelled stream, or an abandoned wait), and that work must finish before
    // sandboxes are released.
    const runRegistry = createRunRegistry()
    const resumeClaims = createPendingResumeClaims()

    // Handler-scoped, same lifetime rule as runRegistry: a live turn's digest
    // and subscriber set are per-process state, so multiple handler instances in
    // one process (the (Request) => Response core exists to allow that) stay
    // isolated from each other.
    const liveTurnHub = createLiveTurnHub({
      digestMaxBytes: options.apAttachDigestMaxBytes ?? AP_ATTACH_DIGEST_MAX_BYTES,
    })

    // Request-scoped store overrides. Keyed on the Request object rather than
    // carried in AsyncLocalStorage, which would require nodejs_compat on workerd
    // — the whole point of PR2a was that the bundle needs no such flag. Every
    // route handler already receives its own `request`, so a WeakMap lookup is
    // all the scoping this needs, and entries collect with the Request.
    const perRequest = new WeakMap<Request, RequestLifetime>()

    // Disposals that have started but not finished. close() drains on these as
    // well, so "close() returned" genuinely implies "every per-request pool is
    // closed" — an edge host awaiting shutdown has no other signal.
    const pendingDisposals = new Set<Promise<void>>()

    // Store names already reported by the fail-loud path below, so one
    // misconfiguration logs once rather than once per request.
    const loggedMissingStores = new Set<string>()
    // …and the same for everything else that reaches the catch-all. Keyed by the
    // message so a repeated misconfiguration logs once, while a genuinely new
    // failure still gets a line.
    const loggedFailures = new Set<string>()

    /**
     * Dispose a request's stores once — and only once BOTH of its lifetimes have
     * ended.
     *
     * Response lifetime is not run lifetime. Three paths keep executing after the
     * response body settles: an aborted AG-UI stream (whose route unwinds behind
     * `sourceCleanup`), an abandoned `/runs/wait` (whose 409 is sent while
     * `invokeResolvedRoute` runs on), and a cancelled AP stream. All three keep
     * writing checkpoints through the very stores this would tear down. `close()`
     * already draws exactly this distinction by draining on the run registry as
     * well as on activeRequests; disposal adopts the same rule.
     */
    const maybeSettle = (lifetime: RequestLifetime): void => {
      if (lifetime.settled || !lifetime.bodySettled || lifetime.pendingRuns > 0) return
      lifetime.settled = true
      // Both halves fire under the SAME condition, and that is deliberate: the
      // request's shutdown signal must stay abortable for exactly as long as its
      // stores must stay open — until the body has settled and every run it
      // started has released. Dropping it earlier would leave a detached run that
      // `close()` can no longer stop, so the drain would sit on it until the
      // deadline instead of unwinding promptly.
      if (lifetime.shutdownController) liveShutdownControllers.delete(lifetime.shutdownController)
      lifetime.removeAdmissionListener?.()
      const dispose = lifetime.stores.dispose
      const running = (async () => {
        try {
          try {
            await releaseRequestRun(lifetime.request)
          } finally {
            await dispose?.()
          }
        } catch {
          // Teardown must never turn a served response into a failure.
        }
      })()
      pendingDisposals.add(running)
      void running.finally(() => {
        pendingDisposals.delete(running)
        forgetRequestRunAdmission(lifetime.request)
      })
    }

    const settleBody = (lifetime: RequestLifetime | undefined): void => {
      if (!lifetime) return
      lifetime.bodySettled = true
      maybeSettle(lifetime)
    }

    /**
     * This request's shutdown signal — the one to hand `runRegistry.begin`.
     *
     * Memoized on the lifetime so a request that starts several runs composes
     * them all off one controller, exactly as the single handler-scoped
     * controller used to. Already-aborted when the handler is closing, which is
     * what `begin` checks synchronously, so a request that slips past the
     * `acceptingRequests` gate still gets a dead run rather than a live one.
     *
     * A request with no lifetime cannot happen from `fetch` (one is always
     * installed before dispatch); the fallback keeps this total for any caller
     * that reaches a route table by another path.
     */
    const getShutdownSignal = (request: Request): AbortSignal => {
      const lifetime = perRequest.get(request)
      if (!lifetime) {
        const orphan = new AbortController()
        if (shutdownReason) orphan.abort(shutdownReason)
        return orphan.signal
      }
      let controller = lifetime.shutdownController
      if (!controller) {
        controller = new AbortController()
        lifetime.shutdownController = controller
        const admission = requestRunAdmission(request)
        if (admission) {
          const ownedController = controller
          const lost = () => ownedController.abort(admission.signal.reason)
          if (admission.signal.aborted) lost()
          else admission.signal.addEventListener("abort", lost, { once: true })
          lifetime.removeAdmissionListener = () =>
            admission.signal.removeEventListener("abort", lost)
        }
        if (shutdownReason) controller.abort(shutdownReason)
        else if (!lifetime.settled) liveShutdownControllers.add(controller)
      }
      return controller.signal
    }

    /**
     * The run registry a request's route work claims its slot from.
     *
     * The wrapper counts the slots THIS request holds, so `maybeSettle` can wait
     * for route work that outlives the response before it disposes the request's
     * stores or drops its shutdown signal.
     *
     * It wraps for every request, not only for requests with stores to dispose:
     * the shutdown-signal half applies to node callers too, and the counting is
     * transparent — same handle, same idempotent release, same `activeCount`,
     * `cancel` and `has` straight through to the shared registry.
     */
    const getRunRegistry = (request: Request): RunRegistry => {
      const lifetime = perRequest.get(request)
      if (!lifetime) return runRegistry
      return {
        activeCount: () => runRegistry.activeCount(),
        begin: (threadId, shutdownSignal) => {
          const handle = runRegistry.begin(threadId, shutdownSignal)
          if (!handle) return undefined
          lifetime.pendingRuns++
          let released = false
          return {
            get cancelled() {
              return handle.cancelled
            },
            release: () => {
              handle.release()
              // Idempotent, exactly like the handle it wraps: callers release
              // from a finally that a cleanup path may reach twice.
              if (released) return
              released = true
              lifetime.pendingRuns--
              if (lifetime.pendingRuns === 0) void releaseRequestRun(request).catch(() => undefined)
              maybeSettle(lifetime)
            },
            signal: handle.signal,
            stopSignal: handle.stopSignal,
          }
        },
        cancel: (threadId, reason) =>
          reason === undefined
            ? runRegistry.cancel(threadId)
            : runRegistry.cancel(threadId, reason),
        claim: (threadId) => runRegistry.claim(threadId),
        has: (threadId) => runRegistry.has(threadId),
      }
    }

    const getCheckpointer = (request: Request): BaseCheckpointSaver =>
      requireStore(perRequest.get(request)?.stores.checkpointer ?? checkpointer, "checkpointer")
    const getClientTools = (request: Request): ClientToolRuntime => {
      const store = validateClientToolStore(perRequest.get(request)?.stores.clientToolStore)
      return store ? { ...clientTools, store } : clientTools
    }
    const getThreadsStore = (request: Request): ThreadsStore =>
      requireStore(perRequest.get(request)?.stores.threadsStore ?? threadsStore, "threadsStore")
    const getPermissionsStore = (
      request: Request,
    ): PermissionsStore | (() => Promise<PermissionsStore>) =>
      requireStore(
        perRequest.get(request)?.stores.permissionsStore ?? permissionsStore,
        "permissionsStore",
      )
    const getMemoryStoreFor = (request: Request): Promise<MemoryStore> => {
      const override = perRequest.get(request)?.stores.memoryStore
      // Only the boot path memoizes: a per-request store must not outlive its
      // request, and re-memoizing it would reintroduce the dead-context hang.
      return override ? Promise.resolve(override) : getMemoryStore()
    }
    // Which memory candidates this request may review. With no src/auth.ts the
    // routes behave as they always have; with one, a caller reviews only its own
    // namespaces unless `canReviewMemory` admits it to all of them.
    const memoryAccessFor = async (request: Request): Promise<{ access?: MemoryAccess }> => {
      if (!boundAuth.resolve) return {}
      const principal = requestPrincipal(request)
      if (await boundAuth.canReviewMemory(principal)) return {}
      const resolveScope = bootConfig?.memory?.resolveScope
      return {
        access: {
          visible: (namespace) =>
            callerOwnsNamespace(namespace, { appRoot: options.appRoot, principal, resolveScope }),
        },
      }
    }

    /**
     * `/readyz`'s body: one verdict per durable store this request resolves,
     * each a real query against the real schema (see `READINESS_PROBE_THREAD_ID`).
     *
     * Every failure is reported, none raised — a probe that 500s on the first
     * bad store cannot name the second. The memory store is deliberately not
     * probed: it is lazily resolved and optional, and probing it would build it
     * for an app that never configured memory.
     *
     * Logged to stderr once per distinct cause, the way the catch-all logs a
     * misconfiguration: the operator gets the reason, and a probe firing every
     * few seconds does not flood the log with it.
     */
    const probeReadiness = async (request: Request): Promise<ReadinessReport> => {
      const checks: Record<string, ReadinessCheck> = {}
      const lifetime = perRequest.get(request)
      const record = (name: string, error: unknown): void => {
        const check = describeReadinessFailure(error)
        checks[name] = check
        const line = `readiness check ${name} failed — ${check.error}`
        if (!loggedFailures.has(line)) {
          loggedFailures.add(line)
          console.error(`B4.run runtime not ready — ${line}`)
        }
      }
      if (lifetime && "storesError" in lifetime) {
        record("requestStores", lifetime.storesError)
        return { checks, status: "not_ready" }
      }
      const probes: Record<string, () => Promise<void>> = {
        checkpointer: async () => {
          const checkpointer = getCheckpointer(request)
          await awaitReady(checkpointer)
          await checkpointer.getTuple({
            configurable: { thread_id: READINESS_PROBE_THREAD_ID },
          })
        },
        permissionsStore: async () => {
          const resolved = getPermissionsStore(request)
          const store = typeof resolved === "function" ? await resolved() : resolved
          await awaitReady(store)
          await store.load()
        },
        threadsStore: async () => {
          const store = getThreadsStore(request)
          await awaitReady(store)
          await store.getThread(READINESS_PROBE_THREAD_ID)
        },
      }
      for (const [name, probe] of Object.entries(probes)) {
        try {
          await probe()
          checks[name] = { status: "ok" }
        } catch (error) {
          record(name, error)
        }
      }
      const ready = Object.values(checks).every((check) => check.status === "ok")
      return { checks, status: ready ? "ready" : "not_ready" }
    }

    const apSseHeartbeatIntervalMs =
      options.apSseHeartbeatIntervalMs ?? AP_SSE_HEARTBEAT_INTERVAL_MS
    const apAttachMaxViewers = options.apAttachMaxViewers ?? AP_ATTACH_MAX_VIEWERS
    const corsPolicy = resolveCorsPolicy(bootConfig?.server?.cors)
    const protocol = createProtocolRoutes({
      nativeStores: (request) => ({
        threadsStore: getThreadsStore(request),
        checkpointer: getCheckpointer(request),
      }),
      isInspecting: (id) => runRegistry.has(id),
      appRoot: options.appRoot,
      registry,
      middleware,
      clientTools,
      ...(checkpointer ? { resolved: { checkpointer } } : {}),
      approvalGrants,
      ...(bootConfig ? { config: bootConfig } : {}),
      boot: { ...boot, ...(options.modules ? { staticModules: options.modules } : {}) },
      ...(options.runtimeStorage ? { factory: options.runtimeStorage } : {}),
      ...(options.protocolProfile ? { profile: options.protocolProfile } : {}),
      ...(threadAccess ? { policy: threadAccess } : {}),
      ...(threadsStore ? { threadsStore } : {}),
      ...(permissionsStore ? { permissionsStore } : {}),
      ...(options.memoryStore || fallbacks ? { memoryStore: getMemoryStore } : {}),
      ...(sandboxManager ? { sandboxManager } : {}),
      apAttachMaxViewers,
      apSseHeartbeatIntervalMs,
      shutdown: shutdownController.signal,
    })
    const routes = buildRouteTable({
      protocolWorkspace: protocol.workspace,
      ownsProtocolThread: protocol.owns,
      createNative: protocol.createNative,
      probeReadiness,
      appRoot: options.appRoot,
      approvalGrants,
      apAttachMaxViewers,
      apSseHeartbeatIntervalMs,
      boot,
      bootConfig,
      getClientTools,
      getCheckpointer,
      getMemoryStoreFor,
      getPermissionsStore,
      getRunRegistry,
      getThreadsStore,
      liveTurnHub,
      memoryAccessFor,
      middleware,
      ...(middlewareAfter ? { middlewareAfter } : {}),
      registry,
      resumeClaims,
      threadAccess,
      ...(sandboxManager ? { sandboxManager } : {}),
      getShutdownSignal,
      // Boot manifest → route execution derives the subagents descriptor maps
      // from it with zero entry-file imports.
      ...(options.modules ? { staticModules: options.modules } : {}),
    })

    const serveRoutes = async (request: Request): Promise<Response> => {
      if (!state.acceptingRequests) {
        return Response.json(createRequestErrorBody("Server is shutting down"), {
          status: 503,
        })
      }

      state.activeRequests++
      let transferredToStream = false
      let lifetime: RequestLifetime | undefined
      try {
        // Before anything else, including store construction: this app asks for a
        // feature this runtime cannot serve, so every request fails identically
        // until the deployment changes. Inside the try so it travels the same
        // catch-all — logged once, coded, with a docs URL.
        if (capabilityError) throw capabilityError
        // Matched BEFORE the stores are built, because the two probes are the
        // only routes that decide for themselves what to do with the factory —
        // see `RouteMatcher.probe`.
        const matched = matchRoute(routes, request)
        const probe = matched?.route.probe
        // Inside the try on purpose: a factory that throws (a pool that cannot
        // connect) must become a 500 through the handler below, not leak the
        // in-flight slot and wedge close()'s drain.
        //
        // `{}` for a caller with no per-request stores — every field then falls
        // through to the boot-resolved instance exactly as before. Installed
        // UNCONDITIONALLY because the lifetime also carries this request's
        // shutdown controller, which every caller needs.
        let stores: RequestStores = {}
        let storesError: unknown
        if (options.requestStores && probe !== "liveness") {
          if (probe === "readiness") {
            try {
              stores = await options.requestStores(request)
            } catch (error) {
              // `/readyz` answers 503 naming the factory, not a bare 500: the
              // factory's message is what says WHICH binding is missing.
              storesError = error
            }
          } else {
            stores = await options.requestStores(request)
          }
        }
        bindRequestRunAdmission(request, stores.runAdmission)
        lifetime = {
          request,
          bodySettled: false,
          pendingRuns: 0,
          settled: false,
          stores,
          ...(storesError !== undefined ? { storesError } : {}),
        }
        perRequest.set(request, lifetime)
        // Who is calling, resolved once, before any gate: every consumer on
        // this request (middleware, thread access, tools) reads this value
        // through `requestPrincipal`. The two probes stay unauthenticated, and
        // a preflight never reaches here. A throw or a malformed result
        // travels the catch-all below as a 500 — never an anonymous request.
        if (boundAuth.resolve && probe === undefined) {
          const outcome = await boundAuth.resolve(request)
          if (outcome.kind === "reject") return statusResponse(outcome.status, outcome.body)
          setRequestPrincipal(request, outcome.kind === "principal" ? outcome.principal : undefined)
        }
        const response = matched
          ? await dispatch(routes, request, matched)
          : /^\/(?:agents|runs|threads)(?:\/|$)/.test(new URL(request.url).pathname)
            ? await protocol.fetch(request)
            : Response.json(createRequestErrorBody("Not found"), { status: 404 })
        if (!matched && !response.headers.has("cache-control"))
          response.headers.set("Cache-Control", "no-store")
        const body = response.body
        if (body && isStreamingBody(response.headers.get("content-type"))) {
          // The Response exists but its event-stream body is still streaming. Hold the
          // in-flight slot until the stream settles (fully read, canceled, or
          // errored) so close() cannot release sandboxes mid-stream. The flag
          // flips only after the tracked Response has been constructed — if
          // construction throws, the finally below must still decrement.
          // Disposal chains onto the SAME settle hook, never onto `fetch`
          // resolving: a streaming turn is still streaming at that point, and ending
          // a pool mid-stream breaks the tail of every streaming turn. Settling
          // the body only ARMS disposal — see maybeSettle for the run half.
          const tracked = new Response(
            trackStreamSettled(body, () => {
              state.activeRequests--
              settleBody(lifetime)
            }),
            {
              headers: response.headers,
              status: response.status,
            },
          )
          transferredToStream = true
          return tracked
        }
        return response
      } catch (error) {
        if (shutdownReason) {
          return Response.json(
            createRequestErrorBody("Request canceled during server shutdown", {
              error: error instanceof Error ? error.message : String(error),
            }),
            { status: 503 },
          )
        }

        if (error instanceof RuntimeCapabilityError) {
          // Same posture as MissingStoreError below: a deployment mistake, so the
          // full report goes to the caller AND to stderr — but only once, however
          // many requests hit it. Unlike a store, the report already names every
          // feature and its config key, so there are no extra details to attach.
          if (!loggedFailures.has(error.message)) {
            loggedFailures.add(error.message)
            console.error(`B4.run runtime misconfigured — ${error.message}`)
          }
          return Response.json(
            createExecutionErrorBody(error.message, undefined, { code: error.code }),
            { status: 500 },
          )
        }

        if (error instanceof MissingStoreError) {
          // A misconfiguration, not a request failure: every request will fail
          // the same way until the deployment supplies the store. The generic
          // 500 below would name neither the store nor the cause, so this one
          // carries the message and logs it — once per store, so a busy edge
          // host is not flooded with the same line.
          if (!loggedMissingStores.has(error.store)) {
            loggedMissingStores.add(error.store)
            console.error(`B4.run runtime misconfigured — ${error.message}`)
          }
          return Response.json(
            createExecutionErrorBody(error.message, { store: error.store }, { code: error.code }),
            { status: 500 },
          )
        }

        // Everything else. The BODY stays deliberately opaque — it is served to
        // whoever made the request, and an internal message is not theirs to
        // read — but the operator gets the real cause on stderr. Without this
        // line the three failures most likely to greet an edge deploy
        // (`DATABASE_URL` unset, no Workers env bound to the Request, a store the
        // generated `stores.mjs` omits) were a bare "Unexpected runtime server
        // failure" with nothing anywhere saying why. Deduped by message, for the
        // same reason the MissingStoreError branch above dedupes by store: a
        // misconfiguration fails every request identically.
        //
        // Rendered through `formatErrorChain`, not `String(error)`: the Postgres
        // driver rejects a failed WebSocket connect with an `ErrorEvent`, which
        // stringifies to "[object ErrorEvent]" and hides the refused host, the
        // code and the wrapped Error on properties a template literal never
        // reads (#689). The chain carries every link's code, so the registry
        // code needs no separate suffix here.
        const code = b4ErrorCodeOf(error)
        const cause = formatErrorChain(error)
        if (!loggedFailures.has(cause)) {
          loggedFailures.add(cause)
          const stack = errorStackOf(error)
          console.error(`B4.run runtime failure — ${cause}`, stack ? `\n${stack}` : "")
        }
        return Response.json(
          createExecutionErrorBody(
            "Unexpected runtime server failure",
            undefined,
            code ? { code } : undefined,
          ),
          { status: 500 },
        )
      } finally {
        if (!transferredToStream) {
          state.activeRequests--
          settleBody(lifetime)
        }
      }
    }

    let closing: Promise<void> | undefined
    const performClose = async (): Promise<void> => {
      if (state.closed) {
        return
      }

      state.acceptingRequests = false
      shutdownReason = new Error("Runtime server shutting down")
      // The public handle, plus every request whose work may still be listening.
      // Draining below is unchanged; aborting here is only what makes in-flight
      // runs unwind promptly instead of sitting until the deadline.
      shutdownController.abort(shutdownReason)
      for (const controller of liveShutdownControllers) controller.abort(shutdownReason)
      liveShutdownControllers.clear()

      if (sandboxReaper) clearInterval(sandboxReaper)

      // Fan a terminal frame to every hanging attach viewer before draining, so
      // a shutdown does not leave them waiting on a heartbeat that will never
      // resolve into a `done`.
      liveTurnHub.closeAll()

      // Drain in-flight work — bounded: an SSE body nobody ever reads (or a
      // leaked in-flight slot) must not wedge shutdown forever.
      //
      // Both counters matter, and neither implies the other. activeRequests
      // tracks HTTP responses still being produced. runRegistry tracks route work
      // that may still be executing AFTER its response was sent: a cancelled run
      // whose route ignored ctx.signal, or an abandoned /runs/wait that returned
      // 409 while invokeResolvedRoute kept going. Those return plain JSON, so the
      // fetch wrapper (which only holds the slot for streaming event bodies)
      // has already decremented — draining on activeRequests alone would release
      // sandboxes out from under work still using them.
      //
      // Per-request store disposals count too: they start only once both of the
      // above have finished for their request, and a caller that awaits close()
      // is entitled to assume the pools are actually shut.
      const drainDeadlineMs = options.drainDeadlineMs ?? CLOSE_DRAIN_DEADLINE_MS
      await new Promise<void>((resolve) => {
        const startedAt = Date.now()
        const check = () => {
          const activeRuns = runRegistry.activeCount()
          if (state.activeRequests === 0 && activeRuns === 0 && pendingDisposals.size === 0) {
            resolve()
            return
          }
          if (Date.now() - startedAt >= drainDeadlineMs) {
            console.warn(
              `close(): ${state.activeRequests} request(s), ` +
                `${pendingDisposals.size} store disposal(s) and ${activeRuns} run(s) still ` +
                `active after ${Math.round(drainDeadlineMs / 1000)}s — proceeding with shutdown`,
            )
            resolve()
            return
          }
          setTimeout(check, 10)
        }
        check()
      })

      // Release sandboxes only after in-flight requests have drained, so tools
      // executing against a sandbox are never yanked mid-request.
      // Keep close() retryable if a provider remains live after a failure.
      // Each stage is idempotent and can release resources independently.
      await runShutdownSteps(
        () => protocol.close(drainDeadlineMs),
        () => sandboxManager?.releaseAll(),
        disposeMiddleware,
        disposeAuth,
      )
      state.closed = true
    }
    const close = (): Promise<void> => {
      if (state.closed) return Promise.resolve()
      closing ??= performClose().finally(() => {
        closing = undefined
      })
      return closing
    }

    // CORS wraps the whole handler rather than living inside it. `serveRoutes`
    // has eight exit paths — the dispatch result, the tracked SSE response, the
    // shutdown 503 and five error branches — and a cross-origin caller must be
    // able to read ALL of them, including the failures. Stamping once here is
    // the only version of that with no path left uncovered.
    //
    // Resolved at boot — see `readBootB4Config` for where the config comes
    // from. Boot is also where a malformed origin list should fail, so an
    // operator sees it on startup rather than on the first cross-origin request.

    const fetch = async (request: Request): Promise<Response> => {
      // A preflight never reaches the route table: it claims no in-flight slot
      // and needs no stores, and the router has no OPTIONS route that could
      // answer it. Returns undefined when CORS is off or this is not a
      // preflight, and the request proceeds normally.
      const preflight = corsPreflightResponse(corsPolicy, request)
      if (preflight !== undefined) return preflight
      return applyCorsHeaders(corsPolicy, request, await serveRoutes(request))
    }

    // A provider may already have work from a prior process or another
    // replica. Start recovery only after the rest of boot has succeeded.
    await protocol.start(options.deferEmptyProtocolStorage ?? false)
    return { close, fetch, shutdownController, state }
  } catch (error) {
    if (sandboxReaper) clearInterval(sandboxReaper)
    // `setup` is lazy, so nothing it opens can be open yet; this is for a
    // middleware whose `dispose` releases something the module opened at
    // import time, so a failed boot does not leave the process pinned on it.
    await disposeMiddleware()
    await disposeAuth()
    try {
      await sandboxManager?.releaseAll()
    } catch (cleanupError) {
      throw new AggregateError(
        [error, cleanupError],
        "Runtime boot failed and workspace cleanup remains uncertain",
      )
    }
    throw error
  }
}

/**
 * Relay `body` chunk-for-chunk, invoking `onSettled` exactly once when the
 * stream finishes for any reason — fully consumed, canceled by the consumer,
 * or errored. Used to keep an SSE response counted as in-flight until its
 * body has actually completed, since `fetch` returns as soon as the
 * `Response` object exists.
 */
function trackStreamSettled(
  body: ReadableStream<Uint8Array>,
  onSettled: () => void,
): ReadableStream<Uint8Array> {
  let settled = false
  const settle = () => {
    if (settled) return
    settled = true
    onSettled()
  }
  const reader = body.getReader()

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      let next: Awaited<ReturnType<typeof reader.read>>
      try {
        next = await reader.read()
      } catch (error) {
        settle()
        controller.error(error)
        return
      }
      if (next.done) {
        settle()
        controller.close()
        return
      }
      controller.enqueue(next.value)
    },
    async cancel(reason) {
      try {
        await reader.cancel(reason)
      } finally {
        settle()
      }
    },
  })
}

// ---------------------------------------------------------------------------
/**
 * Exported for `test/thread-access-coverage.test.ts`, which walks every entry
 * and requires each to be classified as gated, deferred or exempt. Not part of
 * any package barrel — `fetch-exports.ts` and `runtime-exports.ts` re-export
 * only `createRuntimeFetchHandler`.
 */
export function buildRouteTable(ctx: {
  readonly protocolWorkspace?: (request: Request, id: string) => Promise<string>
  readonly createNative?: ReturnType<typeof createProtocolRoutes>["createNative"]
  readonly ownsProtocolThread?: (threadId: string) => Promise<boolean>
  readonly appRoot: string
  /** Boot-resolved approval-grant mode, store and TTL. See approval-grants.ts. */
  readonly approvalGrants: ApprovalGrantRuntime
  readonly apAttachMaxViewers: number
  readonly apSseHeartbeatIntervalMs: number
  readonly boot: RouteBoot
  /**
   * The boot-resolved `b4.config.ts` (see `readBootB4Config`), separate from
   * `boot.config` because that one means "a caller supplied a config object".
   * Read for `server.agui`, the AG-UI run envelope's per-route opt-ins.
   */
  readonly bootConfig: B4Config | undefined
  /** Request-owned client tool store with boot-resolved TTL and fallback. */
  readonly getClientTools: (request: Request) => ClientToolRuntime
  readonly getCheckpointer: (request: Request) => BaseCheckpointSaver
  readonly getMemoryStoreFor: (request: Request) => Promise<MemoryStore>
  /** Narrow `/memory/*` to the caller's namespaces; `{}` reviews every namespace. */
  readonly memoryAccessFor: (request: Request) => Promise<{ access?: MemoryAccess }>
  readonly getPermissionsStore: (
    request: Request,
  ) => PermissionsStore | (() => Promise<PermissionsStore>)
  /**
   * Also request-aware, and for the same reason: a request whose stores are
   * disposed on completion must know when the run it started actually ends,
   * which is not when its response does.
   */
  readonly getRunRegistry: (request: Request) => RunRegistry
  readonly getThreadsStore: (request: Request) => ThreadsStore
  readonly liveTurnHub: LiveTurnHub
  readonly middleware: MiddlewareHandler | undefined
  /** The middleware's final-message hook; only the AG-UI route consumes it. */
  readonly middlewareAfter?: MiddlewareAfterHook
  readonly registry: RuntimeRegistry
  /**
   * The boot-resolved policy. `buildRouteTable` runs before any request exists,
   * so the gate itself is built per handler invocation from this.
   */
  readonly threadAccess: ThreadAccessPolicy | undefined
  readonly resumeClaims: PendingResumeClaims
  readonly sandboxManager?: SandboxManager
  /**
   * This request's shutdown signal, minted per request rather than shared.
   *
   * A single handler-scoped AbortSignal cannot work here: on workerd it is an
   * I/O object bound to whichever request constructed it, so every later
   * request throws on touching it. Route handlers call this with their own
   * `request` and forward the result exactly as they forwarded the old one.
   */
  readonly getShutdownSignal: (request: Request) => AbortSignal
  /** `/readyz`'s verdict for this request — built where the store accessors live. */
  readonly probeReadiness: (request: Request) => Promise<ReadinessReport>
  readonly staticModules?: B4StaticModules
}): RouteMatcher[] {
  const {
    appRoot,
    approvalGrants,
    probeReadiness,
    boot,
    bootConfig,
    getClientTools,
    getCheckpointer,
    getMemoryStoreFor,
    getPermissionsStore,
    getRunRegistry,
    getThreadsStore,
    liveTurnHub,
    memoryAccessFor,
    middleware,
    middlewareAfter,
    registry,
    threadAccess,
    getShutdownSignal,
    resumeClaims,
    sandboxManager,
    staticModules,
  } = ctx

  // One workspace upload at a time per process (`PUT /workspace/sources/:digest`): a
  // source costs several times its size in memory while it is decoded, parsed, verified
  // and stored (D3), so a second concurrent upload is told to retry rather than doubling
  // that peak.
  let uploadInFlight = false
  return [
    // ------------------------------------------------------------------
    // GET /healthz — liveness: the process serves HTTP. Touches no store.
    // The body is `{ status: "ready" }` for compatibility with every harness
    // and Dockerfile HEALTHCHECK that already reads it; it says nothing about
    // dependencies — that is /readyz below.
    // ------------------------------------------------------------------
    {
      handle: async () => Response.json({ status: "ready" }, { status: 200 }),
      method: "GET",
      pattern: /^\/healthz(?:\?.*)?$/,
      probe: "liveness",
    },

    // ------------------------------------------------------------------
    // GET /readyz — readiness: every durable store answers a real query.
    // 200 `{ status: "ready", checks }` or 503 `{ status: "not_ready", checks }`,
    // each failing check named, with credentials redacted from its message.
    // ------------------------------------------------------------------
    {
      handle: async (request) => {
        const report = await probeReadiness(request)
        return Response.json(report, {
          headers: { "cache-control": "no-store" },
          status: report.status === "ready" ? 200 : 503,
        })
      },
      method: "GET",
      pattern: /^\/readyz(?:\?.*)?$/,
      probe: "readiness",
    },

    // ------------------------------------------------------------------
    // POST /agui/:routeId — AG-UI protocol endpoint (SSE, or HTTP+protobuf by Accept)
    // ------------------------------------------------------------------
    {
      handle: async (request, params) =>
        handleAgUiFetchRequest({
          ...(ctx.createNative ? { createNative: ctx.createNative } : {}),
          ...(ctx.ownsProtocolThread ? { ownsProtocolThread: ctx.ownsProtocolThread } : {}),
          appRoot,
          approvalGrants,
          boot,
          ...(bootConfig ? { config: bootConfig } : {}),
          checkpointer: getCheckpointer(request),
          clientTools: getClientTools(request),
          getMemoryStore: () => getMemoryStoreFor(request),
          liveTurnHub,
          middleware,
          ...(middlewareAfter ? { middlewareAfter } : {}),
          permissionsStore: getPermissionsStore(request),
          registry,
          resumeClaims,
          runRegistry: getRunRegistry(request),
          threadAccess,
          threadsStore: getThreadsStore(request),
          ...(sandboxManager ? { sandboxManager } : {}),
          signal: getShutdownSignal(request),
          ...(staticModules ? { staticModules } : {}),
          request,
          routeKey: params.routeId ?? "",
        }),
      method: "POST",
      pattern: /^\/agui\/(?<routeId>[^/?#]+)(?:\?.*)?$/,
    },

    // ------------------------------------------------------------------
    // GET /memory/candidates — list memory candidates (all namespaces)
    // ------------------------------------------------------------------
    {
      handle: async (request) =>
        handleMemoryListRequest({
          ...(await memoryAccessFor(request)),
          memoryStore: await getMemoryStoreFor(request),
        }),
      method: "GET",
      pattern: /^\/memory\/candidates(?:\?.*)?$/,
    },

    // ------------------------------------------------------------------
    // POST /memory/candidates/:id/approve — approve with reconciliation
    // ------------------------------------------------------------------
    {
      handle: async (request, params) =>
        handleMemoryApproveRequest({
          appRoot,
          ...(boot.bootFallbacks
            ? { resolveIdentityKeys: boot.bootFallbacks.resolveIdentityKeys }
            : {}),
          id: params.id ?? "",
          ...(await memoryAccessFor(request)),
          memoryStore: await getMemoryStoreFor(request),
        }),
      method: "POST",
      pattern: /^\/memory\/candidates\/(?<id>[^/?#]+)\/approve(?:\?.*)?$/,
    },

    // ------------------------------------------------------------------
    // POST /memory/candidates/:id/reject — delete the record
    // ------------------------------------------------------------------
    {
      handle: async (request, params) =>
        handleMemoryRejectRequest({
          id: params.id ?? "",
          ...(await memoryAccessFor(request)),
          memoryStore: await getMemoryStoreFor(request),
        }),
      method: "POST",
      pattern: /^\/memory\/candidates\/(?<id>[^/?#]+)\/reject(?:\?.*)?$/,
    },

    // ------------------------------------------------------------------
    // POST /threads/:thread_id/workspace/inspect — read a thread's workspace
    // ------------------------------------------------------------------
    // Order: thread lookup, gate, THEN the feature check and the body. An unauthorized
    // caller gets the gate's answer whether the feature is on or off, so the route never
    // tells it which; an authorized caller of an app without `sandbox.workspaceRead`
    // gets the same 404 as a route that does not exist. Nothing is read from the body
    // until the caller is authorized. A `read` of the thread (`thread.workspace`), so a
    // denial defaults to the same 404 a missing thread returns.
    {
      handle: async (request, params) => {
        const threadId = params.thread_id ?? ""
        if (!ctx.protocolWorkspace) return protocolErrorResponse(new ProtocolError("not_found"))
        let workspaceKey: string
        try {
          workspaceKey = await ctx.protocolWorkspace(request, threadId)
        } catch (error) {
          return protocolErrorResponse(error)
        }
        if (!sandboxManager?.workspaceProtocol.read)
          return protocolErrorResponse(new ProtocolError("not_found"))
        let body: unknown = {}
        try {
          const raw = await readBoundedText(request, INSPECT_BODY_MAX_BYTES)
          if (raw.trim()) {
            const parsed = parseJson(raw)
            if (!parsed.ok)
              return Response.json(createRequestErrorBody("Malformed request body"), {
                status: 400,
              })
            body = parsed.value
          }
        } catch (error) {
          if (error instanceof RequestBodyTooLargeError) return payloadTooLarge(error)
          throw error
        }
        // Every option, `root` included, is refused here before a reader is started.
        const parsed = parseThreadWorkspaceRequest(body)
        if (!parsed.ok)
          return Response.json(
            createRequestErrorBody(parsed.message, { code: "invalid_request" }),
            {
              status: 400,
            },
          )
        // The read holds the thread's one run slot for its whole duration (D9): a run
        // started meanwhile is the ordinary 409, a DELETE is refused, a cancel aborts the
        // read, and shutdown drains it. After the gate, so a 409 never tells an
        // unauthorized caller the thread is busy.
        const sharedConflict = await claimRequestRun(request, threadId)
        if (sharedConflict) return sharedConflict
        const slot = getRunRegistry(request).begin(threadId, getShutdownSignal(request))
        if (!slot)
          return Response.json(
            createRequestErrorBody(`A run is already in flight for thread "${threadId}"`, {
              code: "run_in_flight",
            }),
            { status: 409 },
          )
        try {
          // Recheck under the generation lock after acquiring the inspection slot.
          try {
            if ((await ctx.protocolWorkspace(request, threadId)) !== workspaceKey)
              throw new ProtocolError("stale_generation")
          } catch (error) {
            return protocolErrorResponse(error)
          }
          const outcome = await sandboxManager.inspectThread(
            workspaceKey,
            parsed.request,
            AbortSignal.any([slot.signal, slot.stopSignal, request.signal]),
          )
          return threadWorkspaceResponse(threadId, parsed.request, outcome)
        } catch (error) {
          // A cancel, a shutdown and a departed client are answers, not server failures.
          if (slot.cancelled)
            return Response.json(
              createRequestErrorBody(`The workspace read of thread "${threadId}" was cancelled`, {
                code: "read_cancelled",
              }),
              { status: 409 },
            )
          if (slot.signal.aborted)
            return Response.json(
              createRequestErrorBody("The server is shutting down", { code: "shutting_down" }),
              { status: 503 },
            )
          if (request.signal.aborted)
            return Response.json(
              createRequestErrorBody("The client closed the request", { code: "request_aborted" }),
              { status: 499 },
            )
          throw error
        } finally {
          slot.release()
        }
      },
      method: "POST",
      pattern: /^\/threads\/(?<thread_id>[^/?#]+)\/workspace\/inspect(?:\?.*)?$/,
    },

    // ------------------------------------------------------------------
    // PUT /workspace/sources/:digest — stage a workspace's files
    // ------------------------------------------------------------------
    // Order: digest shape (a 400 that reveals nothing), gate, THEN the feature check, the
    // single-flight check and the body. An unauthorized caller gets the gate's answer
    // whether the feature is on or off and never makes this worker buffer a byte; an
    // authorized caller of an app without `sandbox.stagedWorkspaces` gets the 404 of a
    // route that does not exist. Content-addressed and idempotent: 201 for new bytes, 200
    // for bytes already held. A `create` with no thread (`workspace.source.put`).
    {
      handle: async (request, params) => {
        const digest = params.digest ?? ""
        if (!/^[0-9a-f]{64}$/.test(digest))
          return Response.json(
            createRequestErrorBody("The source digest must be 64 lowercase hex characters", {
              code: "invalid_request",
            }),
            { status: 400 },
          )
        const gate = makeThreadGate(threadAccess, request)
        const g = gate({
          action: "create",
          operation: "workspace.source.put",
          requestedWorkspace: Object.freeze({ sourceDigest: digest }),
        })
        const settled = isThenable(g) ? await g : g
        if (!settled.ok) return settled.response
        const staged = sandboxManager?.workspaceProtocol.staged
        if (!sandboxManager || !staged)
          return Response.json(createRequestErrorBody("Not found"), { status: 404 })
        // The policy's stamp becomes the upload's uploader; one that cannot be kept is
        // refused now, from the policy's answer alone, before any of the body is read.
        const stampProblem = settled.stamp ? uploaderStampProblem(settled.stamp) : undefined
        if (stampProblem)
          return Response.json(
            createRequestErrorBody(stampProblem, { code: "workspace_uploader_invalid" }),
            { status: 422 },
          )
        if (uploadInFlight)
          return Response.json(
            createRequestErrorBody("Another workspace upload is in progress; retry shortly", {
              code: "upload_in_flight",
            }),
            { status: 429, headers: { "retry-after": "1" } },
          )
        uploadInFlight = true
        try {
          let raw: string
          try {
            // A deadline for the whole body: a client that trickles bytes would otherwise
            // hold the one upload slot for as long as it likes.
            raw = await readBoundedText(request, staged.maxUploadBytes, {
              deadlineMs: staged.uploadTimeoutMs,
            })
          } catch (error) {
            if (error instanceof RequestBodyTooLargeError) return payloadTooLarge(error)
            if (error instanceof RequestBodyTimeoutError)
              return Response.json(
                createRequestErrorBody(error.message, {
                  code: "upload_timeout",
                  deadlineMs: error.deadlineMs,
                }),
                { status: 408 },
              )
            throw error
          }
          const parsed = parseJson(raw)
          if (!parsed.ok)
            return Response.json(createRequestErrorBody("Malformed request body"), { status: 400 })
          // The stamp the policy returned for this upload is its uploader: kept with the
          // upload and handed to the create that names it (`uploadedBy`), never a thread's.
          const outcome = sandboxManager.stageSource(parsed.value, digest, settled.stamp)
          if (!outcome.ok)
            return Response.json(createRequestErrorBody(outcome.message, { code: outcome.code }), {
              status:
                outcome.code === "digest_mismatch"
                  ? 400
                  : outcome.code === "staged_quota_exceeded"
                    ? 507
                    : 422,
            })
          return Response.json(
            { digest, status: outcome.status },
            { status: outcome.status === "created" ? 201 : 200 },
          )
        } finally {
          uploadInFlight = false
        }
      },
      method: "PUT",
      pattern: /^\/workspace\/sources\/(?<digest>[^/?#]+)(?:\?.*)?$/,
    },
  ]
}

// ---------------------------------------------------------------------------
// Boot config resolution
// ---------------------------------------------------------------------------

/**
 * The app's `B4Config`, or undefined when this runtime has no config to read.
 *
 * Three callers, three shapes:
 * - An edge runtime (or any caller that injects its own stores) passes
 *   `config` and has no `b4.config.ts` — read it straight off the object.
 * - `b4 dev` / `b4 start` pass none and DO have one on disk; routes read it
 *   lazily through the same memo, so loading here costs nothing extra.
 * - Neither: no config file and none supplied. That is a legal B4.run app, and
 *   `loadB4Config` signals it by throwing (`access` ENOENT). No config means
 *   defaults everywhere — no CORS, and a closed AG-UI envelope — exactly like
 *   an app that omits the blocks, and the same try/catch-to-defaults shape
 *   `resolveMemoryStore` uses for this case.
 *
 * A config that EXISTS but is malformed still throws: the catch here covers
 * only obtaining the config, and `resolveCorsPolicy` validates afterwards.
 */
async function readBootB4Config(options: {
  readonly appRoot: string
  readonly config?: B4Config
}): Promise<B4Config | undefined> {
  if (options.config) return options.config
  try {
    return (await loadB4Config({ appRoot: options.appRoot })).config
  } catch {
    return undefined
  }
}

// ---------------------------------------------------------------------------
// Dispatcher
// ---------------------------------------------------------------------------

interface MatchedRoute {
  readonly route: RouteMatcher
  readonly params: Record<string, string>
}

/** The first route whose method and pattern match, with its named captures decoded. */
function matchRoute(routes: RouteMatcher[], request: Request): MatchedRoute | undefined {
  const method = request.method
  const pathname = new URL(request.url).pathname

  for (const route of routes) {
    if (route.method !== method) continue
    const match = route.pattern.exec(pathname)
    if (!match) continue

    // Collect named capture groups as params
    const params: Record<string, string> = {}
    if (match.groups) {
      for (const [key, value] of Object.entries(match.groups)) {
        if (value !== undefined) {
          params[key] = decodeURIComponent(value)
        }
      }
    }

    return { params, route }
  }

  return undefined
}

async function dispatch(
  routes: RouteMatcher[],
  request: Request,
  matched: MatchedRoute | undefined = matchRoute(routes, request),
): Promise<Response> {
  if (matched) return await matched.route.handle(request, matched.params)
  return Response.json(createRequestErrorBody("Not found"), { status: 404 })
}

function parseJson(
  input: string,
): { readonly ok: true; readonly value: unknown } | { readonly ok: false } {
  try {
    return {
      ok: true,
      value: JSON.parse(input),
    }
  } catch {
    return { ok: false }
  }
}
