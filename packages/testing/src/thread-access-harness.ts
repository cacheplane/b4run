import { normalizeThreadAccessResult } from "@b4run/cli/runtime"
import type {
  B4Principal,
  ThreadAccessPolicy,
  ThreadAccessRequest,
  ThreadAccessRequestedWorkspace,
  ThreadAccessResult,
  ThreadAction,
  ThreadOperation,
  ThreadSubject,
} from "@b4run/sdk"

/** A partial `ThreadAccessRequest`: only `action` is required. */
export interface ThreadAccessCheckSpec {
  readonly action: ThreadAction
  /** Defaults to the canonical operation for the action. */
  readonly operation?: ThreadOperation
  readonly threadId?: string
  readonly thread?: ThreadSubject
  /** Who is calling — what `src/auth.ts` would have resolved. Defaults to anonymous (`undefined`). */
  readonly principal?: B4Principal
  readonly method?: string
  readonly url?: string
  readonly requestedMetadata?: Readonly<Record<string, unknown>>
  /**
   * The workspace the request stages or chooses — see
   * `ThreadAccessRequest.requestedWorkspace`: `{ sourceDigest }` for a
   * `workspace.source.put`, the whole reference for a `thread.create` that
   * names one.
   */
  readonly requestedWorkspace?: ThreadAccessRequestedWorkspace
  /**
   * Whether this request continues a parked turn — see
   * `ThreadAccessRequest.resuming`. Defaults to `false`, the value every
   * endpoint but `input.respond` and a resume-carrying
   * `POST /agui/:routeId` reports.
   */
  readonly resuming?: boolean
}

export interface ThreadAccessHarness {
  /**
   * Run one request through the policy exactly as the runtime would: the same
   * `handler ?? fallback` selection, and the same result normalization — so a
   * handler that returns nothing on some branch denies here too.
   */
  check(spec: ThreadAccessCheckSpec): Promise<ThreadAccessResult>
}

const DEFAULT_OPERATION: Readonly<Record<ThreadAction, ThreadOperation>> = {
  create: "thread.create",
  delete: "thread.delete",
  read: "thread.get",
  update: "thread.patch",
}

function defaultMethod(action: ThreadAction, operation: ThreadOperation): string {
  if (operation === "workspace.source.put") return "PUT"
  if (
    [
      "run.create",
      "run.agui",
      "run.cancel",
      "run.rollback",
      "run.search",
      "run.receipt",
      "thread.search",
      "thread.stream",
      "thread.workspace",
      "thread.copy.source",
      "thread.copy.destination",
    ].includes(operation) ||
    operation.startsWith("input.") ||
    operation.startsWith("state.")
  )
    return "POST"
  if (action === "read") return "GET"
  if (action === "delete") return "DELETE"
  if (action === "update") return "PATCH"
  return "POST"
}

/**
 * Unit-test a thread access policy without booting a server.
 *
 * `createAgentHarness` is blind to policies by construction — it drives
 * `streamResolvedRoute` directly, takes no run slot and writes no threads-store
 * row — so this and `createAgentProtocolInjector({ threadAccess })` are the two
 * surfaces that make a policy testable.
 */
export function createThreadAccessHarness(options: {
  readonly policy: ThreadAccessPolicy
}): ThreadAccessHarness {
  return {
    async check(spec) {
      const operation = spec.operation ?? DEFAULT_OPERATION[spec.action]
      const request: ThreadAccessRequest = {
        action: spec.action,
        method: spec.method ?? defaultMethod(spec.action, operation),
        operation,
        principal: spec.principal,
        requestedMetadata: spec.requestedMetadata,
        requestedWorkspace: spec.requestedWorkspace,
        resuming: spec.resuming ?? operation === "input.respond",
        thread: spec.thread,
        threadId: spec.threadId,
        url: spec.url ?? (spec.threadId ? `/threads/${spec.threadId}` : "/threads"),
      }
      const handler = options.policy[spec.action] ?? options.policy.fallback
      return normalizeThreadAccessResult(await handler(request), operation, spec.threadId)
    },
  }
}
