import { CooperativeStopError, isCooperativeStop } from "@b4run/sdk"
import type {
  RunReason,
  RunStatus,
  RuntimeInboxRecord,
  RuntimeRetainedSubject,
  RuntimeRunAuthorityFacts,
  RuntimeRunRecord,
  RuntimeStore,
  RuntimeTransaction,
  RunWaitResponse,
} from "@b4run/sdk/agent-protocol"
import { AnsweredRunError } from "../dev/middleware-after.js"
import { ProtocolError } from "../dev/protocol/errors.js"
import { canonicalProtocolId } from "../dev/protocol/metadata.js"
import { parseProtocolRequest } from "../dev/protocol/validate.js"
import { makeProtocolThreadGate } from "../dev/thread-gate.js"
import {
  type AdmissionService,
  type AdmissionServiceOptions,
  isAdmissionService,
} from "./admission.js"
import { retireActiveInputs } from "./inputs.js"
import { appendLifecycle } from "./lifecycle.js"
import {
  type AdmissionResult,
  admissionBinding,
  exactRunPermissionAgents,
  foregroundAdmission,
  knownRunPermissionAgents,
  runAuthorityFacts,
  subject,
  validateRetainedPermissionMap,
} from "./operation-ledger.js"
import {
  EXECUTION_HEARTBEAT_MS,
  EXECUTION_POLL_MS,
  type ExecutionClock,
  executionClock,
  executionStorage,
  type LiveExecution,
  retireSupersededControls,
  staleOwnership,
  thrownMatches,
} from "./ownership.js"
import {
  isPermissionService,
  type PermissionExecutionPreparation,
  type PermissionService,
  retirePermissionPause,
} from "./permissions.js"
import { finishRollback, prepareRollback } from "./rollback.js"
import {
  type FailedRun,
  failedRun,
  logLostRun,
  logRunFailure,
  logStuckRoute,
} from "./run-failure-log.js"
import { authorizeInheritedAgents } from "./state.js"
import {
  closeRuntimeAdmission,
  type RuntimeStorageHost,
  runtimeStorageRegistration,
  temporaryCleanupPreparation,
} from "./storage-host.js"

import { createWebhookWorker, putSettledRun } from "./webhooks.js"

/** How long a route has to return once shutdown has aborted its signal. */
const DEFAULT_UNWIND_MS = 5_000

type StopReason = "user_stop" | "client_disconnect" | "server_shutdown" | "deadline"

interface StopPayload {
  readonly generation: string
  readonly reason: StopReason
}
function stopPayload(entry: RuntimeInboxRecord): StopPayload {
  return entry.payload as StopPayload
}
/** Exact-target selection and retirement share the same native Thread lock as
 * resume. No graph invocation, grant consumption or synthetic permission answer. */
async function acceptStop(
  tx: RuntimeTransaction,
  runId: string,
  reason: StopReason,
  timestamp: string,
) {
  const run = await tx.runs.get(runId),
    thread = await tx.thread.get()
  if (!run || !thread) throw new ProtocolError("not_found", { resource: "run" })
  const existing = (await tx.inbox.list()).find(
    (entry) => entry.kind === "control" && entry.runId === runId,
  )
  // An earlier active Stop can lose to a durable permission park. An exact
  // Stop submitted after the park must close that continuation, even when
  // the original control already has an acknowledgement.
  const retiring =
    thread.currentRunId === runId &&
    (reason === "user_stop" || reason === "client_disconnect") &&
    run.metadata.continuation === "waiting" &&
    thread.pausedGeneration !== null
  if (retiring) await retirePermissionPause(tx, runId, timestamp)
  if (existing) return existing.entryId
  const entryId = crypto.randomUUID()
  let status: RuntimeInboxRecord["status"] = "accepted"
  if (
    thread.currentRunId !== runId ||
    (run.metadata.phase === "settled" && run.metadata.continuation !== "waiting")
  )
    status = "not_applied"
  else if (run.metadata.phase === "accepted" && run.metadata.startedAt === undefined) {
    for (const entry of await tx.inbox.list())
      if (
        entry.kind !== "inject" &&
        entry.kind !== "webhook" &&
        entry.runId === runId &&
        entry.status === "accepted"
      )
        await tx.inbox.put({ ...entry, status: "not_applied" })
    await settleExecution(
      tx,
      runId,
      { status: reason === "deadline" ? "timeout" : "interrupted", reason },
      timestamp,
    )
    const retired = await tx.runs.get(runId)
    if (retired) await tx.runs.put({ ...retired, unwoundAt: timestamp })
    status = "applied"
  } else if (retiring && (run.unwoundAt || !run.metadata.startedAt)) status = "applied"
  await tx.inbox.put({
    entryId,
    kind: "control",
    runId,
    namespace: run.namespace,
    status,
    payload: { generation: tx.scope.generation, reason } satisfies StopPayload,
    createdAt: timestamp,
  })
  return entryId
}

export interface ExecutionOutcome {
  readonly status: Exclude<RunStatus, "pending">
  readonly reason: RunReason
  readonly result?: RunWaitResponse
  readonly effectsUncertain?: boolean
}
async function appendRunEvent(
  tx: RuntimeTransaction,
  row: Pick<RuntimeRunRecord, "run" | "metadata" | "namespace">,
  timestamp: string,
) {
  await tx.journal.append({
    namespace: row.namespace,
    ownerRunId: row.run.run_id,
    event: {
      type: "event",
      method: "custom",
      params: {
        namespace: row.namespace,
        timestamp: Date.parse(timestamp),
        data: {
          name: "b4.run",
          payload: {
            ...row.metadata,
            runId: row.run.run_id,
            agentId: row.run.agent_id,
            status: row.run.status,
          },
        },
      },
    },
  })
}
/** One terminal service for normal completion and recovery. A committed winner
 * keeps its outcome; its current owner can monotonically record uncertain
 * effects before invocation settlement. Stale handles fail the backend fence. */
export async function settleExecution(
  tx: RuntimeTransaction,
  runId: string,
  outcome: ExecutionOutcome,
  timestamp = new Date().toISOString(),
): Promise<void> {
  const row = await tx.runs.get(runId)
  if (!row) return
  if (row.metadata.phase === "settled") {
    if (
      outcome.effectsUncertain !== true ||
      row.metadata.effectsUncertain === true ||
      row.metadata.startedAt === undefined
    )
      return
    const thread = await tx.thread.get()
    if (
      !thread ||
      thread.currentRunId !== runId ||
      thread.generation !== tx.scope.generation ||
      row.metadata.generation !== tx.scope.generation ||
      row.unwoundAt !== undefined ||
      row.execution?.fence !== tx.scope.fence ||
      row.execution.ownerId !== (await tx.executionOwner())
    )
      throw Object.assign(new Error("Uncertainty update has no current invocation owner"), {
        code: "stale_fence",
      })
    const metadata = { ...row.metadata, effectsUncertain: true }
    const resultRun = row.result?.run ?? row.run
    await tx.runs.put({
      ...row,
      metadata,
      result: row.result
        ? {
            ...row.result,
            run: { ...resultRun, metadata: { ...resultRun.metadata, b4: metadata } },
          }
        : null,
    })
    await tx.thread.put({ ...thread, revision: thread.revision + 1 })
    await appendRunEvent(tx, { ...row, metadata }, timestamp)
    return
  }
  await retireActiveInputs(tx, { runId, metadata: row.metadata }, outcome.reason)
  if (
    (row.execution && row.execution.fence !== tx.scope.fence) ||
    (!row.execution && row.metadata.startedAt !== undefined)
  )
    throw Object.assign(new Error("Execution settlement has a stale owner fence"), {
      code: "stale_fence",
    })
  const metadata = {
    ...row.metadata,
    phase: "settled" as const,
    reason: outcome.reason,
    continuation: "closed" as const,
    settledAt: timestamp,
    effectsUncertain: outcome.effectsUncertain ?? false,
  }
  const run = { ...row.run, status: outcome.status, updated_at: timestamp }
  await putSettledRun(tx, {
    ...row,
    run,
    metadata,
    result: {
      ...row.result,
      ...outcome.result,
      run: { ...run, metadata: { ...run.metadata, b4: metadata } },
    },
  })
  const thread = await tx.thread.get()
  if (thread?.currentRunId === runId)
    await tx.thread.put({
      ...thread,
      revision: thread.revision + 1,
      pausedGeneration: null,
      thread: {
        ...thread.thread,
        updated_at: timestamp,
        status: (await tx.maintenance.list()).some(
          (job) => job.kind === "rollback" && job.status !== "complete",
        )
          ? "busy"
          : outcome.status === "error"
            ? "error"
            : "idle",
      },
    })
  await appendLifecycle(
    tx,
    run,
    row.namespace,
    outcome.status === "success"
      ? "completed"
      : outcome.status === "interrupted"
        ? "interrupted"
        : "failed",
    timestamp,
  )
  await appendRunEvent(tx, { ...row, run, metadata }, timestamp)
}
export interface ExecutionHostOptions {
  readonly webhooks?: AdmissionServiceOptions["webhooks"]
  readonly admission?: AdmissionService
  /** Host-configured execution deadline; never inferred from caller metadata. */
  readonly deadlineMs?: number
  readonly deploymentId?: AdmissionServiceOptions["deploymentId"]
  readonly policy?: AdmissionServiceOptions["policy"]
  readonly authorizeAgent?: AdmissionServiceOptions["authorizeAgent"]
  readonly permissions?: PermissionService
  readonly storage: RuntimeStorageHost
  /** R8 binds the shared adapter here only after retiring the legacy owners. */
  readonly invoke: (context: {
    readonly run: RuntimeRunRecord
    readonly store: RuntimeStore
    readonly signal: AbortSignal
    readonly stopSignal: AbortSignal
    /** Aborts when shutdown stops waiting for this call. Its Run is settled
     * without it, so whatever it still holds for the Run must be let go. */
    readonly abandoned: AbortSignal
  }) => Promise<RunWaitResponse>
  readonly clock?: ExecutionClock
}
export interface ExecutionHost {
  readonly ownerId: string
  start(): Promise<void>
  tick(foreground?: AdmissionResult): Promise<void>
  idle(): Promise<void>
  cancel(request: Request, threadId: string, runId: string, query: unknown): Promise<void>
  bindRestCreation(
    result: AdmissionResult,
    signal: AbortSignal,
  ): Promise<{ readonly closed: Promise<void>; dispose(): void }>
  bindNativeCreation(
    result: AdmissionResult,
    signal: AbortSignal,
  ): Promise<{ readonly closed: Promise<void>; dispose(): void }>
  /** Wait `drainMs` for running work, abort it, then wait `unwindMs` more for
   * routes to return. A route that still has not is abandoned. */
  close(options?: { readonly drainMs: number; readonly unwindMs?: number }): Promise<void>
}
/** Staged shared execution service. It does not activate HTTP/AG-UI bindings or
 * infer execution ownership from transports, registries or an empty live map. */
export function createExecutionHost(options: ExecutionHostOptions): ExecutionHost {
  if (options.admission && !isAdmissionService(options.admission))
    throw new Error("Unrecognized admission service")
  if (
    options.deadlineMs !== undefined &&
    (!Number.isSafeInteger(options.deadlineMs) || options.deadlineMs <= 0)
  )
    throw new Error("Execution deadline must be a positive integer")
  if (options.permissions && !isPermissionService(options.permissions))
    throw new Error("Unrecognized permission service")
  const backend = executionStorage(options.storage),
    clock = options.clock ?? executionClock
  const ownerId = crypto.randomUUID()
  const live = new Map<string, LiveExecution>()
  const failures: unknown[] = []
  let closed = false,
    poll: unknown,
    ticking: Promise<void> | undefined
  let closing: Promise<void> | undefined
  const report = (error: unknown) => {
    if (!staleOwnership(error)) failures.push(error)
  }
  const registration = runtimeStorageRegistration(options.storage)
  const callbacks = options.webhooks
    ? createWebhookWorker(registration, options.webhooks, clock, report)
    : undefined
  let nextRetention = 0,
    afterThreadId = ""
  const stopped = new Map<string, StopReason>()
  const finalizing = new Map<string, Promise<void>>()
  const finalizationFailures = new Map<string, unknown>()
  async function reconcileSuperseded(
    threadId: string,
    runId: string,
    generation: string,
  ): Promise<void> {
    // Never open/create an archived or replacement generation to complete old work.
    const current = await registration.readThread(threadId)
    if (
      current?.generation !== generation ||
      (current.currentRunId === runId &&
        (current.cleanupIntent?.onCompletion === "delete" || current.thread.status === "busy"))
    )
      return
    const store = await registration.openThread(threadId, false, generation)
    if (store) await store.transaction((tx) => retireSupersededControls(tx, runId, generation))
  }
  function finalize(threadId: string, runId: string, generation: string): Promise<void> {
    const key = JSON.stringify([threadId, generation, runId])
    const existing = finalizing.get(key)
    if (existing) return existing
    finalizationFailures.delete(key)
    const work = (async () => {
      const plan = (await registration.temporary?.candidates())?.find(
        (p) => p.threadId === threadId && p.runId === runId && p.generation === generation,
      )
      if (!plan) {
        await reconcileSuperseded(threadId, runId, generation)
        return
      }
      const context = {
        installationId: options.storage.installationId,
        threadId,
        generation: plan.generation,
        cleanupIntentId: plan.cleanupIntentId,
      }
      const prepare = temporaryCleanupPreparation(options.storage)
      if (!prepare) throw new ProtocolError("not_supported")
      const provider = await prepare(context)
      if (!(await registration.temporary?.finalize({ ...plan, provider })))
        await reconcileSuperseded(threadId, runId, generation)
    })()
      .catch((error) => {
        finalizationFailures.set(key, error)
        throw error
      })
      .finally(() => {
        finalizing.delete(key)
      })
    finalizing.set(key, work)
    return work
  }
  async function observeControls() {
    for (const [key, entry] of live) await observeControl(key, entry)
  }
  async function observeControl(key: string, entry: LiveExecution) {
    let control: RuntimeInboxRecord | undefined
    try {
      control = await entry.lease.store.transaction(async (tx) =>
        (await tx.inbox.list()).find(
          (row) =>
            row.kind === "control" &&
            row.runId === key &&
            row.status === "accepted" &&
            stopPayload(row).generation === tx.scope.generation,
        ),
      )
    } catch (error) {
      if (!staleOwnership(error)) throw error
      entry.controller.abort(error)
      return
    }
    if (control && !stopped.has(key)) {
      stopped.set(key, stopPayload(control).reason)
      const reason = stopPayload(control).reason
      if (reason === "server_shutdown" || reason === "deadline") {
        entry.hardReason = reason
        entry.controller.abort(new Error(reason))
      } else entry.stopController.abort(new CooperativeStopError(reason))
    }
  }
  async function bindCreation(
    result: AdmissionResult,
    signal: AbortSignal,
    kind: "rest_creation" | "native_creation",
  ) {
    const proof = admissionBinding(result, options.storage, kind)
    let resolve!: () => void,
      reject!: (error: unknown) => void,
      closed = false
    const completion = new Promise<void>((yes, no) => {
      resolve = yes
      reject = no
    })
    const disconnect = () => {
      if (closed) return
      closed = true
      signal.removeEventListener("abort", disconnect)
      void (async () => {
        if (kind === "native_creation" || proof.binding.onDisconnect === "cancel") {
          const candidate = await registration.findRun?.(proof.runId)
          if (candidate?.location === "live" && candidate.scope.generation === proof.generation) {
            const store = await registration.openThread(proof.threadId, false, proof.generation)
            if (store)
              await store.transaction(async (tx) => {
                if (tx.scope.generation === proof.generation)
                  await acceptStop(tx, proof.runId, "client_disconnect", clock.now())
              })
            await observeControls()
          }
        }
      })().then(resolve, reject)
    }
    if (signal.aborted) disconnect()
    else signal.addEventListener("abort", disconnect, { once: true })
    return {
      closed: completion,
      dispose() {
        if (closed) return
        closed = true
        signal.removeEventListener("abort", disconnect)
        resolve()
      },
    }
  }
  async function stopLive(runId: string, reason: "server_shutdown" | "deadline") {
    const entry = live.get(runId)
    if (!entry) return
    await entry.lease.store.transaction((tx) => acceptStop(tx, runId, reason, clock.now()))
    await observeControls()
    // A committed terminal can precede owned invocation settlement. Shutdown and
    // deadline still signal this same owned promise; settlement keeps its winner.
    entry.hardReason ??= reason
    if (!entry.controller.signal.aborted) entry.controller.abort(new Error(reason))
  }
  // Candidate discovery is a hint. A competing owner can finish and
  // release between the scan and the locked claim. Roll back the stale
  // claim, including its fence increment, without reporting an owner loss.
  class ReleasedCandidate extends Error {}
  async function claimCandidate(...args: Parameters<typeof backend.claim>) {
    try {
      return await backend.claim(...args)
    } catch (error) {
      if (error instanceof ReleasedCandidate) return undefined
      throw error
    }
  }
  const foreground = new Set<Promise<void>>()
  async function dispatch(target?: ReturnType<typeof foregroundAdmission>) {
    if (!target) await observeControls()
    for (const threadId of target ? [target.threadId] : await backend.listCandidates()) {
      if (closed) return
      let selected: RuntimeRunRecord | undefined
      let retiredBeforeStart: { runId: string; generation: string } | undefined
      let lost: FailedRun | undefined
      let preparation: PermissionExecutionPreparation | undefined, preparationError: unknown
      if (options.permissions) {
        try {
          preparation = await options.permissions.prepareExecution(threadId)
        } catch (error) {
          preparationError = error
        }
      }
      const lease = await claimCandidate(threadId, ownerId, async (tx) => {
        const thread = await tx.thread.get()
        if (
          target &&
          (thread?.currentRunId !== target.runId || tx.scope.generation !== target.generation)
        )
          throw new ReleasedCandidate()
        if (!thread?.currentRunId) return
        const run = await tx.runs.get(thread.currentRunId)
        if (!run) return
        if (target && run.metadata.phase !== "accepted") throw new ReleasedCandidate()
        if (run.metadata.phase === "settled" && run.unwoundAt !== undefined)
          throw new ReleasedCandidate()
        const execution = { ownerId, fence: tx.scope.fence }
        if (run.metadata.startedAt !== undefined || run.metadata.phase !== "accepted") {
          if (!run.execution) throw new ProtocolError("storage_unavailable")
          const ownershipLoss = run.ownershipLoss ?? {
            detectedAt: clock.now(),
            ownerId: run.execution.ownerId,
            fence: run.execution.fence,
            effectsUncertain: true as const,
          }
          if (run.metadata.phase === "settled") {
            await retirePermissionPause(tx, run.run.run_id, clock.now())
            const historical = await tx.runs.get(run.run.run_id)
            if (!historical) throw new ProtocolError("storage_unavailable")
            await tx.runs.put({ ...historical, execution, ownershipLoss })
            const current = await tx.thread.get()
            if (current?.currentRunId === run.run.run_id)
              await tx.thread.put({
                ...current,
                revision: current.revision + 1,
                thread: { ...current.thread, status: "error" },
              })
            for (const entry of await tx.inbox.list())
              if (
                entry.kind === "control" &&
                entry.runId === run.run.run_id &&
                entry.status === "accepted"
              )
                await tx.inbox.put({ ...entry, status: "applied" })
            return
          }
          // Fencing was already applied under the same backend row lock. Even
          // a crash before the first actual effect must never replay this Run.
          await tx.runs.put({ ...run, execution, ownershipLoss })
          await settleExecution(
            tx,
            run.run.run_id,
            {
              status: "error",
              reason: "execution_lost",
              effectsUncertain: true,
            },
            clock.now(),
          )
          lost = failedRun(threadId, run)
          for (const entry of await tx.inbox.list())
            if (
              entry.kind === "control" &&
              entry.runId === run.run.run_id &&
              entry.status === "accepted"
            )
              await tx.inbox.put({ ...entry, status: "applied" })
          return
        }
        let inbox = await tx.inbox.list()
        const intents = inbox.filter(
          (entry) => entry.kind === "rule_intent" && entry.runId === run.run.run_id,
        )
        if (intents.length || run.metadata.previousRunId !== undefined) {
          if (preparationError) return
          if (!options.permissions || !preparation)
            throw new Error("Remembered rule execution requires its configured coordinator")
          const outcome = await options.permissions.completePreparation(
            tx,
            run.run.run_id,
            preparation,
          )
          if (outcome === "deferred") return
          if (outcome === "refused") {
            for (const entry of await tx.inbox.list()) {
              if (
                entry.kind === "dispatch" &&
                entry.runId === run.run.run_id &&
                entry.status === "accepted"
              )
                await tx.inbox.put({ ...entry, status: "not_applied" })
            }
            await tx.runs.put({ ...run, execution })
            await settleExecution(
              tx,
              run.run.run_id,
              {
                status: "error",
                reason: "execution_error",
                effectsUncertain: false,
              },
              clock.now(),
            )
            retiredBeforeStart = {
              runId: run.run.run_id,
              generation: tx.scope.generation,
            }
            return
          }
          // Preparation can write to the inbox within this claim.
          inbox = await tx.inbox.list()
        }
        const dispatches = inbox.filter(
          (entry) =>
            entry.kind === "dispatch" &&
            entry.runId === run.run.run_id &&
            entry.status === "accepted",
        )
        if (dispatches.length !== 1) throw new Error("Accepted Run has no unique durable dispatch")
        const startedAt = clock.now()
        selected = {
          ...run,
          execution,
          metadata: {
            ...run.metadata,
            phase: "running",
            startedAt,
          },
        }
        await tx.runs.put(selected)
        await appendLifecycle(tx, selected.run, selected.namespace, "running", startedAt)
        for (const entry of dispatches) await tx.inbox.put({ ...entry, status: "applied" })
      })
      if (!lease) continue
      if (lost) logLostRun(lost)
      if (!selected) {
        if (retiredBeforeStart) {
          const retired = retiredBeforeStart
          await lease.release(async (tx) => {
            const row = await tx.runs.get(retired.runId),
              dispatches = (await tx.inbox.list()).filter(
                (entry) => entry.kind === "dispatch" && entry.runId === retired.runId,
              )
            if (
              tx.scope.generation !== retired.generation ||
              !row ||
              row.metadata.phase !== "settled" ||
              row.metadata.reason !== "execution_error" ||
              row.metadata.continuation !== "closed" ||
              row.metadata.startedAt !== undefined ||
              row.ownershipLoss ||
              row.execution?.ownerId !== ownerId ||
              row.execution.fence !== tx.scope.fence ||
              (await tx.executionOwner()) !== ownerId ||
              dispatches.length !== 1 ||
              dispatches[0]?.status !== "not_applied"
            )
              throw Object.assign(
                new Error("Cannot prove exact never-started permission retirement"),
                { code: "stale_fence" },
              )
            await tx.runs.put({ ...row, unwoundAt: clock.now() })
          })
          await finalize(threadId, retired.runId, retired.generation)
        } else await lease.release()
        if (preparationError) throw preparationError
        continue
      }
      const run = selected,
        controller = new AbortController(),
        stopController = new AbortController(),
        abandonment = new AbortController()
      const key = run.run.run_id
      let invoking = true
      // Rejecting with the abort reason settles the Run as any cut Run is.
      const abandoned = new Promise<never>((_, reject) => {
        abandonment.signal.addEventListener("abort", () => reject(controller.signal.reason), {
          once: true,
        })
      })
      abandoned.catch(() => {})
      // The lease outlives the settlement by the steps in between. An abandoned
      // route still running then must not append after the terminal event. The
      // callback holds the Thread lock, so a write is either before both or refused.
      const routeStore: RuntimeStore = {
        ...lease.store,
        transaction: (callback) =>
          lease.store.transaction((tx) => {
            if (abandonment.signal.aborted)
              throw Object.assign(new Error("Route was abandoned at shutdown"), {
                code: "stale_fence",
              })
            return callback(tx)
          }),
      }
      let heartbeating: Promise<void> | undefined
      const heartbeat = clock.setInterval(() => {
        if (heartbeating) return
        heartbeating = lease
          .heartbeat()
          .catch((error) => {
            controller.abort(error)
            report(error)
          })
          .finally(() => {
            heartbeating = undefined
          })
      }, EXECUTION_HEARTBEAT_MS)
      // A reduced host has no queue poller. For this lease only, honor
      // durable Stop requests accepted by another replica during invocation.
      let checking: Promise<void> | undefined
      const controls = target
        ? clock.setInterval(() => {
            const entry = live.get(key)
            if (!entry || checking || stopped.has(key)) return
            checking = observeControl(key, entry)
              .catch(report)
              .finally(() => {
                checking = undefined
              })
          }, EXECUTION_POLL_MS)
        : undefined
      const deadline =
        options.deadlineMs === undefined
          ? undefined
          : clock.setInterval(() => {
              clock.clearInterval(deadline)
              void stopLive(key, "deadline").catch(report)
            }, options.deadlineMs)
      const serializationFailure = new Error("Invalid Run result")
      // This continuation runs only AFTER the claim/started transaction commits.
      const work = Promise.resolve()
        .then(async () => {
          try {
            // Once abandoned, the route's own late outcome has no reader.
            const rawResult = await Promise.race([
              options.invoke({
                run,
                store: routeStore,
                signal: controller.signal,
                stopSignal: stopController.signal,
                abandoned: abandonment.signal,
              }),
              abandoned,
            ]).finally(() => {
              invoking = false
            })
            // Validate route output before writing any terminal facts. Keep
            // arbitrary exceptions, object contents and stack traces private.
            let result: RunWaitResponse
            try {
              result = JSON.parse(JSON.stringify(rawResult))
            } catch {
              throw serializationFailure
            }
            await lease.store.transaction(async (tx) => {
              const reason = live.get(key)?.hardReason
              await settleExecution(
                tx,
                run.run.run_id,
                reason
                  ? {
                      status: reason === "deadline" ? "timeout" : "interrupted",
                      reason,
                      effectsUncertain: controller.signal.aborted,
                    }
                  : {
                      status: "success",
                      reason: "completed",
                      result,
                      effectsUncertain: controller.signal.aborted,
                    },
                clock.now(),
              )
            })
          } catch (error) {
            if (!staleOwnership(error)) {
              let failed = false
              await lease.store.transaction(async (tx) => {
                const hardReason = live.get(key)?.hardReason
                const observedHardAbort =
                  controller.signal.aborted &&
                  (error === controller.signal.reason ||
                    thrownMatches(() => error instanceof Error && error.name === "AbortError"))
                const reason =
                  isCooperativeStop(error) && stopController.signal.aborted
                    ? (hardReason ?? stopped.get(key))
                    : observedHardAbort
                      ? hardReason
                      : undefined
                failed = reason === undefined
                await settleExecution(
                  tx,
                  run.run.run_id,
                  reason
                    ? {
                        status: reason === "deadline" ? "timeout" : "interrupted",
                        reason,
                        effectsUncertain: controller.signal.aborted,
                      }
                    : {
                        status: "error",
                        // The graph finished, so its checkpoint can start the
                        // next turn like any completed one.
                        reason: thrownMatches(() => error instanceof AnsweredRunError)
                          ? "completed"
                          : "execution_error",
                        ...(error === serializationFailure
                          ? {
                              result: {
                                error: {
                                  code: "execution_error",
                                  message: `Route ${run.run.agent_id} output could not be serialized`,
                                },
                              },
                            }
                          : {}),
                        effectsUncertain: controller.signal.aborted,
                      },
                  clock.now(),
                )
              })
              // Clients learn only that the Run failed; the operator gets the cause.
              if (failed) logRunFailure(failedRun(threadId, run), error)
            }
          } finally {
            clock.clearInterval(heartbeat)
            if (deadline !== undefined) clock.clearInterval(deadline)
            if (controls !== undefined) clock.clearInterval(controls)
            await Promise.all([heartbeating, checking])
            try {
              await lease.release(async (tx) => {
                const row = await tx.runs.get(key)
                if (
                  row?.execution?.ownerId !== ownerId ||
                  row.execution.fence !== tx.scope.fence ||
                  (await tx.executionOwner()) !== ownerId
                )
                  throw Object.assign(
                    new Error("Cannot record invocation settlement for another execution"),
                    { code: "stale_fence" },
                  )
                // This stamps the observed invocation/required-write boundary.
                // Hard abort cannot prove raw primitive or remote quiescence;
                // settlement above conservatively preserves that uncertainty.
                await tx.runs.put({ ...row, unwoundAt: clock.now() })
                const thread = await tx.thread.get()
                if (thread?.cleanupIntent?.onCompletion !== "delete")
                  for (const entry of await tx.inbox.list())
                    if (
                      entry.kind === "control" &&
                      entry.runId === key &&
                      entry.status === "accepted"
                    )
                      await tx.inbox.put({ ...entry, status: "applied" })
              })
              await finalize(threadId, key, run.metadata.generation)
            } catch (error) {
              report(error)
            }
          }
        })
        .catch(report)
        .finally(() => {
          live.delete(key)
          stopped.delete(key)
        })
      live.set(key, {
        lease,
        controller,
        stopController,
        work,
        identity: failedRun(threadId, run),
        abandon() {
          if (!invoking) return false
          abandonment.abort()
          return true
        },
      })
    }
    if (target) return
    await callbacks?.poll()
    for (const job of (await registration.rollback?.pending()) ?? [])
      await finishRollback(registration, job).catch(report)
    for (const plan of (await registration.temporary?.candidates()) ?? [])
      await finalize(plan.threadId, plan.runId, plan.generation)
    const now = clock.now()
    if (Date.parse(now) >= nextRetention) {
      nextRetention = Date.parse(now) + 60_000
      const backlog = await registration.temporary?.expire?.(now)
      const due = await registration.retentionCandidates?.(now, afterThreadId)
      for (const candidate of due ?? []) {
        if (closed) return
        try {
          const store = await registration.openThread(
            candidate.threadId,
            false,
            candidate.generation,
          )
          // Opening the writer transaction rechecks age and outstanding obligations.
          await store?.transaction(async () => {})
        } catch (error) {
          report(error)
        }
      }
      if (backlog || due?.length === 16) nextRetention = Date.parse(now) + 1000
      afterThreadId = due?.length === 16 ? due.at(-1)!.threadId : ""
    }
  }
  const host: ExecutionHost = {
    ownerId,
    bindRestCreation: (result, signal) => bindCreation(result, signal, "rest_creation"),
    bindNativeCreation: (result, signal) => bindCreation(result, signal, "native_creation"),
    async start() {
      if (closed) throw new Error("Execution host is closed")
      if (poll !== undefined) return
      await host.tick()
      if (closed || poll !== undefined) return
      poll = clock.setInterval(() => {
        void host.tick().catch(report)
      }, EXECUTION_POLL_MS)
    },
    tick(accepted) {
      if (closed) return Promise.reject(new Error("Execution host is closed"))
      if (accepted) {
        const work = dispatch(foregroundAdmission(accepted, options.storage))
        foreground.add(work)
        return work.finally(() => foreground.delete(work))
      }
      ticking ??= dispatch().finally(() => {
        ticking = undefined
      })
      return ticking
    },
    async idle() {
      await Promise.all(foreground)
      await ticking
      await Promise.all([...live.values()].map((entry) => entry.work))
      await Promise.all([...finalizing.values()])
      await callbacks?.idle()
      if (failures.length) throw failures.shift()
    },
    async cancel(request, threadId, runId, query) {
      canonicalProtocolId(threadId)
      canonicalProtocolId(runId)
      const command = parseProtocolRequest("cancel", query)
      const rollback = command.action === "rollback"
      if (rollback && !registration.rollback)
        throw new ProtocolError("not_supported", { feature: "rollback" })
      if (!options.deploymentId || !options.authorizeAgent)
        throw new Error("Exact Run control requires trusted authority wiring")
      const authorizeAgent = options.authorizeAgent
      const findRun = registration.findRun
      if (!findRun) throw new ProtocolError("not_supported")
      const candidate = await findRun(runId)
      if (!candidate || candidate.scope.threadId !== threadId) throw new ProtocolError("not_found")
      const gate = makeProtocolThreadGate(options.policy, request, {
        deploymentId: options.deploymentId,
      })
      const authorizeFacts = async (
        agentId: string,
        facts: RuntimeRunAuthorityFacts,
        value: RuntimeRetainedSubject,
        retained: boolean,
      ) => {
        await authorizeAgent(request, agentId)
        await authorizeInheritedAgents(value, (agent) => authorizeAgent(request, agent))
        const hideFactError = async () => {
          if (
            !(
              await gate({
                action: rollback ? "delete" : "update",
                operation: rollback ? "run.rollback" : "run.cancel",
                threadId,
                ...subject(value),
              })
            ).ok
          )
            throw new ProtocolError("not_found")
          throw new ProtocolError("storage_unavailable")
        }
        let children: readonly string[]
        try {
          children = knownRunPermissionAgents(facts)
        } catch {
          return hideFactError()
        }
        for (const child of children) await authorizeAgent(request, child)
        try {
          exactRunPermissionAgents(threadId, runId, facts)
          if (retained) validateRetainedPermissionMap(threadId, runId, children, value)
        } catch (error) {
          if (error instanceof ProtocolError && error.code === "not_found") throw error
          return hideFactError()
        }
        if (
          !(
            await gate({
              action: rollback ? "delete" : "update",
              operation: rollback ? "run.rollback" : "run.cancel",
              threadId,
              ...subject(value),
            })
          ).ok
        )
          throw new ProtocolError("not_found")
        if (rollback && retained) throw new ProtocolError("rollback_conflict")
        if (!rollback && command.wait && !backend.controlProgress)
          throw new ProtocolError("not_supported")
      }
      const exactCandidate = async () => {
        const fresh = await findRun(runId)
        if (
          !fresh ||
          fresh.scope.threadId !== threadId ||
          fresh.scope.generation !== candidate.scope.generation ||
          fresh.agentId !== candidate.agentId
        )
          throw new ProtocolError("not_found")
        return fresh
      }
      const finishRetainedControl = async (
        fresh: NonNullable<Awaited<ReturnType<typeof findRun>>>,
      ) => {
        if (fresh.subject?.thread?.thread_id !== threadId) throw new ProtocolError("not_found")
        // Minimal committed discovery must authorize the explicit full payload
        // capability. Actual stored facts and current policy are checked again.
        await authorizeFacts(fresh.agentId, fresh.authority, fresh.subject, true)
        const retained = await registration.temporary?.readRun(runId)
        if (
          !retained ||
          retained.record.deleted ||
          retained.scope.threadId !== threadId ||
          retained.scope.generation !== candidate.scope.generation ||
          retained.subject?.thread?.thread_id !== threadId ||
          retained.record.run.run_id !== runId ||
          retained.record.run.agent_id !== fresh.agentId
        )
          throw new ProtocolError("not_found")
        await authorizeFacts(
          fresh.agentId,
          {
            ...fresh.authority,
            turnId: retained.record.metadata.turnId,
            previousRunId: retained.record.metadata.previousRunId ?? null,
          },
          retained.subject,
          true,
        )
        if (
          command.wait &&
          (retained.record.ownershipLoss || retained.record.metadata.reason === "execution_lost")
        )
          throw new ProtocolError("storage_unavailable", {
            executionLost: true,
          })
        if (command.wait && !retained.record.unwoundAt)
          throw new ProtocolError("storage_unavailable")
      }
      const acceptExactControl = async (): Promise<string | undefined> => {
        for (let attempt = 0; attempt < 3; attempt++) {
          if (request.signal.aborted) throw request.signal.reason
          const fresh = await exactCandidate()
          if (fresh.location === "retained") {
            await finishRetainedControl(fresh)
            return
          }
          await authorizeFacts(fresh.agentId, fresh.authority, fresh.subject, false)
          try {
            const store = await registration.openThread(threadId, false, candidate.scope.generation)
            if (!store) continue
            return await store.transaction(async (tx) => {
              const thread = await tx.thread.get(),
                run = await tx.runs.get(runId)
              if (
                tx.scope.generation !== candidate.scope.generation ||
                !run?.run.agent_id ||
                run.deleted ||
                !thread
              )
                throw new ProtocolError("not_found")
              await authorizeFacts(
                run.run.agent_id,
                runAuthorityFacts(
                  run,
                  await tx.receipts.list(),
                  await tx.nativeNamespaces.list(),
                  await tx.protectedSources.list(),
                ),
                thread,
                false,
              )
              if (rollback) {
                const jobId = await prepareRollback(tx, thread, run)
                await acceptStop(tx, runId, "user_stop", clock.now())
                // Expose maintenance even while the owner finishes its invocation.
                const current = await tx.thread.get()
                if (current && current.thread.status !== "busy")
                  await tx.thread.put({
                    ...current,
                    revision: current.revision + 1,
                    thread: { ...current.thread, status: "busy" },
                  })
                return jobId
              }
              return acceptStop(tx, runId, "user_stop", clock.now())
            })
          } catch (error) {
            if (!staleOwnership(error)) throw error
            // Only a known rolled-back native stale fence is retryable. Each
            // attempt rediscovers canonical facts and reauthorizes exact scope.
            if (attempt === 2) throw new ProtocolError("storage_unavailable")
          }
        }
        throw new ProtocolError("storage_unavailable")
      }
      const entryId = await acceptExactControl()
      if (entryId === undefined) return
      await observeControls()
      if (rollback) {
        // A nonwaiting request acknowledges the durable job. The host's
        // normal poll retries it independently of this HTTP lifetime.
        if (!command.wait) return
        do {
          request.signal.throwIfAborted()
          if (await finishRollback(registration, { ...candidate.scope, jobId: entryId })) return
          await new Promise<void>((resolve) => setTimeout(resolve, 100))
        } while (!closed)
        throw new ProtocolError("storage_unavailable")
      }
      if (!command.wait) return
      void finalize(threadId, runId, candidate.scope.generation).catch(report)
      for (;;) {
        if (!backend.controlProgress) throw new ProtocolError("not_supported")
        const progress = await backend.controlProgress(candidate.scope, entryId, runId)
        if (progress === "execution_lost")
          throw new ProtocolError("storage_unavailable", {
            executionLost: true,
          })
        if (progress === "uncertain") throw new ProtocolError("storage_unavailable")
        if (progress === "completed") return
        const finalizationFailure = finalizationFailures.get(
          JSON.stringify([threadId, candidate.scope.generation, runId]),
        )
        if (finalizationFailure) throw finalizationFailure
        await new Promise<void>((resolve, reject) => {
          if (request.signal.aborted) {
            reject(request.signal.reason)
            return
          }
          const abort = () => {
            clearTimeout(timer)
            reject(request.signal.reason)
          }
          const timer = setTimeout(() => {
            request.signal.removeEventListener("abort", abort)
            resolve()
          }, EXECUTION_POLL_MS)
          request.signal.addEventListener("abort", abort, { once: true })
        })
      }
    },
    close(configuration) {
      if (closing) return closing
      const drainMs = configuration?.drainMs ?? 0
      const unwindMs = configuration?.unwindMs ?? DEFAULT_UNWIND_MS
      for (const budget of [drainMs, unwindMs])
        if (!Number.isSafeInteger(budget) || budget < 0)
          return Promise.reject(new Error("Shutdown drain budget must be a nonnegative integer"))
      closed = true
      callbacks?.close()
      closeRuntimeAdmission(options.storage)
      options.admission?.close()
      if (poll !== undefined) clock.clearInterval(poll)
      closing = (async () => {
        const errors: unknown[] = []
        const save = (error: unknown) => {
          if (!errors.includes(error)) errors.push(error)
        }
        try {
          await ticking
        } catch (error) {
          save(error)
        }
        await callbacks?.idle()
        for (const result of await Promise.allSettled(foreground))
          if (result.status === "rejected") save(result.reason)
        if (drainMs > 0 && live.size) {
          let timer: unknown
          try {
            await Promise.race([
              host.idle(),
              new Promise<void>((resolve) => {
                timer = clock.setInterval(resolve, drainMs)
              }),
            ])
          } catch (error) {
            save(error)
          } finally {
            if (timer !== undefined) clock.clearInterval(timer)
          }
        }
        const owned = [...live.entries()]
        await Promise.all(
          owned.map(async ([runId, entry]) => {
            try {
              await stopLive(runId, "server_shutdown")
            } catch (error) {
              // A released lease is already fenced while its local promise
              // can still be finishing post-release cleanup below.
              if (!staleOwnership(error)) save(error)
            } finally {
              // A durable control failure cannot leave this process's actual
              // provider promise running or skip another owned execution.
              if (live.get(runId) === entry && !entry.controller.signal.aborted) {
                entry.hardReason ??= "server_shutdown"
                entry.controller.abort(new Error("server_shutdown"))
              }
            }
          }),
        )
        const unwound = Promise.allSettled(owned.map(([, entry]) => entry.work))
        if (owned.length) {
          let timer: unknown
          await Promise.race([
            unwound,
            new Promise<void>((resolve) => {
              timer = clock.setInterval(resolve, unwindMs)
            }),
          ])
          clock.clearInterval(timer)
          // A route that ignores its signal may never return. Its Run is settled
          // now, while this process still owns it and can record how it ended.
          for (const [, entry] of owned) if (entry.abandon()) logStuckRoute(entry.identity)
        }
        for (const result of await unwound) if (result.status === "rejected") save(result.reason)
        for (const result of await Promise.allSettled([...finalizing.values()]))
          if (result.status === "rejected") save(result.reason)
        for (const error of failures.splice(0)) save(error)
        if (errors.length === 1) throw errors[0]
        if (errors.length) throw new AggregateError(errors, "Execution host shutdown failed")
      })()
      return closing
    },
  }
  return Object.freeze(host)
}
