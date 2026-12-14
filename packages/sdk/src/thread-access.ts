import type { B4Principal, B4PrincipalShape } from "./auth.js"

/**
 * A Thread may contain work from multiple Agents. Thread policies control
 * access to the shared resource. Agent authorization protects each
 * contributor separately. Both must permit a read.
 */

/** Shared thread authorization actions, including standard protocol resources. */
export type ThreadAction = "create" | "read" | "update" | "delete"

/**
 * Which endpoint asked, for policies that need finer grain than `action`.
 *
 * Standard search operations authorize each contributing row before pagination.
 * Source copy/fork reads and destination creates require separate decisions;
 * receipt disclosure always rechecks current authority. `run.rollback` and
 * `run.delete` use `delete`; privileged injection uses `input.inject.system`
 * separately from ordinary `input.inject`. Stored provenance remains protected
 * even after a copied source is deleted.
 *
 * Thread creation asks for `create` and then `update` on the newly stamped
 * subject. A duplicate Thread id requires `read` before disclosing the
 * existing row or reporting a conflict. PATCH asks for `update`. Thread
 * search, GET, history and stream requests ask for `read`.
 *
 * The standard Runs endpoints use `run.create` for admission. This asks for
 * `update` on existing Threads, with a preceding `create` when making a new
 * Thread. Waiting for results and streaming use `run.wait` and `run.stream`
 * read checks. Answering a pending input uses `input.respond`.
 *
 * Native AG-UI turns use `run.agui` and may also create a new Thread. The
 * managed workspace extensions authorize inspection with `thread.workspace`
 * and staging with `workspace.source.put`.
 */
export type ThreadOperation =
  | "thread.search"
  | "thread.patch"
  | "thread.history"
  | "thread.stream"
  | "thread.copy.source"
  | "thread.copy.destination"
  | "run.create"
  | "run.search"
  | "run.get"
  | "run.cancel"
  | "run.rollback"
  | "run.delete"
  | "run.receipt"
  | "input.respond"
  | "input.inject"
  | "input.inject.system"
  | "state.get"
  | "state.listCheckpoints"
  | "state.fork.source"
  | "state.fork.destination"
  | "state.update"
  | "subscription.subscribe"
  | "subscription.unsubscribe"
  | "subscription.reconnect"
  | "agent.getTree"
  | "thread.create"
  | "thread.get"
  | "thread.delete"
  | "run.stream"
  | "run.wait"
  | "run.agui"
  /**
   * `POST /threads/:id/workspace/inspect`: a read of every file under the
   * requested root of the thread's workspace. A denial defaults to the same
   * 404 a missing thread returns. Served only when the app sets
   * `sandbox.workspaceRead: "http"`, which B4.run refuses without a policy.
   */
  | "thread.workspace"
  /**
   * `PUT /workspace/sources/:digest`: an upload of a workspace's files, which a
   * later `thread.create` may name. Arrives as a `create` with no thread and
   * `requestedWorkspace: { sourceDigest }`, so a policy's `create` handler
   * decides it. A stamp returned here is not a thread's: it is kept with the
   * upload as its uploader, and handed to the policy as
   * `requestedWorkspace.uploadedBy` on a create that names it. Served only when the app sets
   * `sandbox.stagedWorkspaces`, which B4.run refuses without a policy.
   */
  | "workspace.source.put"

/** A workspace a request stages or chooses: see `ThreadAccessRequest.requestedWorkspace`. */
export type ThreadAccessRequestedWorkspace = Readonly<{
  sourceDigest: string
  environmentLinks?: readonly Readonly<{ path: string; target: string }>[]
  baseline?: "git"
  /**
   * On a `thread.create` only: who uploaded the named source. Each entry is the
   * stamp a `workspace.source.put` allow returned for one upload of these bytes
   * (unstamped uploads add nothing), in the order they first uploaded it, at most
   * 64. Empty when the source was never uploaded with a stamp, or is not held.
   * A policy that must keep one caller from choosing another's upload stamps
   * uploads with the caller's identity and checks it here.
   */
  uploadedBy?: readonly Readonly<Record<string, unknown>>[]
}>

/**
 * The persisted thread as the policy sees it: the stored row, plus the server
 * stamp lifted out of the reserved metadata key.
 */
export interface ThreadSubject {
  readonly thread_id: string
  readonly created_at: string
  readonly updated_at: string
  readonly status: "idle" | "busy" | "interrupted" | "error"
  /**
   * Client-supplied metadata, verbatim and UNTRUSTED — anyone who can create a
   * thread can put anything here. Never contains the reserved key — B4.run lifts
   * it into `access` before building this object. Do not authorize against this
   * field.
   */
  readonly metadata: Readonly<Record<string, unknown>>
  /**
   * The stamp this thread's own `create` decision returned. Unforgeable.
   * `undefined` for a thread created before the policy existed, or by a
   * `permit()` with no stamp. Authorize against THIS.
   */
  readonly access: Readonly<Record<string, unknown>> | undefined
}

/** Immutable host-selected operation scope. A token is correlation, never
 * authority. Anonymous and authenticated identities cannot share a scope. */
export interface ThreadAccessContext {
  readonly deploymentId: string
  readonly scope:
    | { readonly kind: "anonymous" }
    | { readonly kind: "principal"; readonly id: string }
}
/** Stored source lineage supplied by the host, never caller metadata/config.
 * Copies retain it even after the source Thread is deleted. */
export interface ThreadAccessProvenance {
  readonly deploymentId?: string
  readonly principalId?: string
  readonly tenantId?: string
  readonly agentId?: string
  readonly namespace?: readonly string[]
  readonly sourceThreadId?: string
  readonly sourceCheckpointId?: string
  readonly sourceRunId?: string
}
export interface ThreadAccessRequest {
  readonly context?: ThreadAccessContext
  readonly provenance?: ThreadAccessProvenance

  readonly action: ThreadAction
  readonly operation: ThreadOperation
  /**
   * The requested or allocated id. Workspace source uploads have no Thread
   * yet, so the policy receives `undefined` when authorizing them.
   */
  readonly threadId: string | undefined
  /**
   * The persisted subject, absent on the first create check and on a
   * lookup that finds no row. Deny missing subjects outside create to
   * keep unauthorized and missing resources indistinguishable.
   */
  readonly thread: ThreadSubject | undefined
  /**
   * Who is calling, as `src/auth.ts` resolved it for this request. `undefined`
   * when the app has no auth file or the request is anonymous. There is no
   * `headers` field: identity comes from the one resolver, so a policy cannot
   * grow a second header parser that disagrees with it.
   */
  readonly principal: B4Principal | undefined
  readonly method: string
  /** Request path and query string, e.g. `"/threads/search"`. */
  readonly url: string
  /**
   * Public Thread metadata supplied for creation or PATCH. The standard
   * endpoints reject reserved keys before policy evaluation. The create
   * recheck receives the stored metadata on `thread` instead.
   */
  readonly requestedMetadata: Readonly<Record<string, unknown>> | undefined
  /**
   * The workspace this request stages or chooses (`sandbox.stagedWorkspaces`):
   * on `workspace.source.put`, `{ sourceDigest }` of the upload; on a
   * `thread.create` whose body names a `workspace`, the whole reference it names
   * (digest, links, baseline) and `uploadedBy`, who uploaded that source. `undefined` on every other request, on a create
   * without one, and on the create's `update` recheck. One rule in a policy
   * (`if (req.requestedWorkspace)`) therefore covers both staging a workspace
   * and choosing one, and lets a caller create threads without choosing what
   * they run on. Shape-checked, not yet verified against held bytes. Enabling
   * `stagedWorkspaces` means auditing your `create` handler: one written
   * before it admits both unless it checks this field.
   */
  readonly requestedWorkspace: ThreadAccessRequestedWorkspace | undefined
  /**
   * True when the caller is attempting to continue a parked turn. Use
   * this to require extra approval for `input.respond` and for `run.agui`
   * requests carrying a resume. An ordinary turn has `resuming: false`.
   */
  readonly resuming: boolean
}

export interface ThreadAccessAllow {
  readonly decision: "allow"
  /**
   * Server-side stamp, honored on `create` ONLY (ignored elsewhere; the runtime
   * logs once per process when a non-create allow carries one). Stored under a
   * reserved metadata key the client cannot write, surfaced as
   * `ThreadSubject.access` on every later request. Must be JSON-serializable.
   *
   * Standard Thread responses omit the stamp. Store identifiers here and
   * keep secrets in a dedicated secret store.
   */
  readonly stamp?: Record<string, unknown>
}

export interface ThreadAccessDeny {
  readonly decision: "deny"
  /** Native status override. Standard endpoints conceal policy denials as 404. */
  readonly status?: 403 | 404
  /**
   * Native response body. Standard endpoints ignore it to conceal denials.
   * There is deliberately no present-but-undefined distinction: `undefined`
   * cannot be serialized (`Response.json(undefined)` throws), so the only thing
   * such a distinction could express is a 500.
   */
  readonly body?: unknown
}

export type ThreadAccessResult = ThreadAccessAllow | ThreadAccessDeny

/**
 * One action's handler. Sync-or-async on purpose: a handler that returns a
 * plain object is resolved by the runtime with no microtask boundary, so a
 * header-only policy costs nothing on the hot path. An `async` handler is
 * equally correct — the runtime awaits it — and every gated endpoint is
 * ordered so that awaiting here is safe.
 */
export type B4ThreadAccess = (
  req: ThreadAccessRequest,
) => Promise<ThreadAccessResult> | ThreadAccessResult

/**
 * The policy object. Per-action handlers mirror LangGraph's `@auth.on.threads.*`
 * split; `fallback` is REQUIRED so "I forgot to handle delete" is a type error
 * rather than a silent allow or a silent deny on every request of that action.
 */
export interface ThreadAccessPolicy {
  readonly create?: B4ThreadAccess
  readonly read?: B4ThreadAccess
  readonly update?: B4ThreadAccess
  readonly delete?: B4ThreadAccess
  /** Covers every action with no handler of its own. Required. */
  readonly fallback: B4ThreadAccess
}

/** Identity helper — runtime no-op, exists for inference. Mirrors `defineMiddleware`. */
export function defineThreadAccess(policy: ThreadAccessPolicy): ThreadAccessPolicy {
  return policy
}

/** What {@link ownedThreads} takes. */
export interface OwnedThreadsOptions<P extends B4PrincipalShape = B4Principal> {
  /** The owner id a thread is stamped with and checked against. Default: `principal.id`. */
  readonly owner?: (principal: P) => string
  /**
   * Whether a principal may read every thread, and a thread created before the
   * app had a policy. Default: nobody. Admins never update or delete another
   * caller's thread.
   */
  readonly adminsRead?: (principal: P) => boolean
}

/**
 * The brand {@link ownedThreads} stamps on its policy, with the options it was
 * built from: a build target that cannot run arbitrary policy code (LangSmith,
 * whose handlers never see the stored row) recognizes this one declarative
 * policy and compiles it instead.
 */
const OWNED_THREADS = Symbol.for("b4run.ownedThreads")

/**
 * The common thread policy as a value: each caller reaches only the threads it
 * created, and `adminsRead` principals may also read the rest.
 *
 * - **Create** (`POST /threads`, and a run endpoint naming an id with no row)
 *   permits a caller with a principal and stamps the thread `{ ownerId }`. The
 *   stamp is stored under a reserved key no client can write, and it is what
 *   every later request is checked against — never `thread.metadata`, which is
 *   client-supplied.
 * - **Every other action** denies an anonymous caller, and denies a request for
 *   a thread with no row *before* any admin branch, so "not yours" and "never
 *   existed" stay the same answer. Then: the owner is allowed; an admin may
 *   read; everyone else is denied. A thread with no stamp (created before the
 *   app had a policy) is readable by admins only.
 *
 * Ownership of a client-chosen thread id is first come, first served: a
 * caller can claim an unused id by naming it. Mint standard Thread ids with
 * `POST /threads`. Give AG-UI a fresh client-generated id.
 */
export function ownedThreads<P extends B4PrincipalShape = B4Principal>(
  options: OwnedThreadsOptions<P> = {},
): ThreadAccessPolicy {
  const ownerOf = (principal: P) => (options.owner ? options.owner(principal) : principal.id)
  const isAdmin = (principal: P) => options.adminsRead?.(principal) === true
  const owned: B4ThreadAccess = (req) => {
    const principal = req.principal as P | undefined
    if (!principal) return deny()
    if (req.thread === undefined) return deny()
    const ownerId = req.thread.access?.ownerId
    if (ownerId === undefined) return isAdmin(principal) ? permit() : deny()
    if (ownerId === ownerOf(principal)) return permit()
    if (req.action === "read" && isAdmin(principal)) return permit()
    return deny()
  }
  const policy: ThreadAccessPolicy = {
    create: (req) => {
      const principal = req.principal as P | undefined
      return principal ? permit({ ownerId: ownerOf(principal) }) : deny()
    },
    // Also the `update` recheck after every create: a row just stamped for this
    // caller passes; a row the store handed back on an id collision does not.
    fallback: owned,
  }
  Object.defineProperty(policy, OWNED_THREADS, { value: Object.freeze({ ...options }) })
  return policy
}

/** The options an {@link ownedThreads} policy was built from, or undefined for any other policy. */
export function ownedThreadsOptions(policy: unknown): OwnedThreadsOptions | undefined {
  if (typeof policy !== "object" || policy === null) return undefined
  return (policy as Record<symbol, OwnedThreadsOptions | undefined>)[OWNED_THREADS]
}

export function permit(stamp?: Record<string, unknown>): ThreadAccessAllow {
  return stamp ? { decision: "allow", stamp } : { decision: "allow" }
}

export function deny(options?: {
  readonly status?: 403 | 404
  readonly body?: unknown
}): ThreadAccessDeny {
  const status = options?.status
  const body = options?.body
  return {
    decision: "deny",
    ...(status !== undefined ? { status } : {}),
    // `!== undefined`, NOT `"body" in options`: see ThreadAccessDeny.body.
    ...(body !== undefined ? { body } : {}),
  }
}

/**
 * The reserved thread-metadata key B4.run owns. A colon makes it un-typable as a
 * JS identifier and effectively absent from real app metadata, so stripping it
 * unconditionally on every create path breaks nobody. Exported for store
 * migrations, for the `b4 memory` / inspector surfaces, and for the operator
 * backfill script the docs carry — apps read the stamp through
 * `ThreadSubject.access` and never need this constant.
 */
export const THREAD_ACCESS_METADATA_KEY = "b4:access"
