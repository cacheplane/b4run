import type {
  RuntimeExecutionLease,
  RuntimeExecutionStorage,
  RuntimeTransaction,
} from "@b4run/sdk/agent-protocol"
import type { FailedRun } from "./run-failure-log.js"
import { type RuntimeStorageHost, runtimeStorageRegistration } from "./storage-host.js"

export const EXECUTION_HEARTBEAT_MS = 15_000
export const EXECUTION_POLL_MS = 1_000

/** Scheduler injection accelerates tests only. Postgres lease decisions always
 * use its authoritative database clock and built-in 60-second lease. */
export interface ExecutionClock {
  now(): string
  setInterval(callback: () => void, milliseconds: number): unknown
  clearInterval(handle: unknown): void
}
export const executionClock: ExecutionClock = {
  now: () => new Date().toISOString(),
  setInterval: (callback, milliseconds) => globalThis.setInterval(callback, milliseconds),
  clearInterval: (handle) => globalThis.clearInterval(handle as ReturnType<typeof setInterval>),
}
export function executionStorage(storage: RuntimeStorageHost): RuntimeExecutionStorage {
  const execution = runtimeStorageRegistration(storage).execution
  if (!execution) throw new Error("Runtime storage does not support durable execution ownership")
  return execution
}
/** A test on something thrown, which may be a hostile getter or a dead Proxy.
 * A test that throws is a no, so that settling a Run never depends on it. */
export function thrownMatches(test: () => boolean): boolean {
  try {
    return test()
  } catch {
    return false
  }
}
export function staleOwnership(error: unknown): boolean {
  return thrownMatches(
    () => error instanceof Error && "code" in error && error.code === "stale_fence",
  )
}
/** Complete only an exact, actually unwound predecessor's accepted controls.
 * Current-target delete cleanup still owns its logical handoff, even when its
 * head/intent ID changes. A successor's cleanup never owns the old cancellation. */
export async function retireSupersededControls(
  tx: RuntimeTransaction,
  runId: string,
  generation: string,
): Promise<void> {
  if (tx.scope.generation !== generation) return
  const row = await tx.runs.get(runId),
    thread = await tx.thread.get()
  if (
    !row?.unwoundAt ||
    row.ownershipLoss ||
    row.metadata.reason === "execution_lost" ||
    row.metadata.phase !== "settled" ||
    row.metadata.continuation !== "closed" ||
    !thread ||
    (thread.currentRunId === runId && thread.cleanupIntent?.onCompletion === "delete")
  )
    return
  for (const entry of await tx.inbox.list())
    if (
      entry.kind === "control" &&
      entry.runId === runId &&
      entry.status === "accepted" &&
      (entry.payload as { generation?: unknown } | null)?.generation === generation
    )
      await tx.inbox.put({ ...entry, status: "applied" })
}
/** Process-local handles join the owned invocation; durable backend
 * ownership is the sole authority for claims, recovery and writes. */
export interface LiveExecution {
  readonly lease: RuntimeExecutionLease
  readonly controller: AbortController
  readonly stopController: AbortController
  hardReason?: "server_shutdown" | "deadline"
  readonly work: Promise<void>
  /** Stop waiting for the route and settle its Run. False once it has returned. */
  abandon(): boolean
  readonly identity: FailedRun
}
