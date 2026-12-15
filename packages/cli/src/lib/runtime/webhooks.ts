import type { B4Config } from "@b4run/core"
import type {
  RuntimeInboxRecord,
  RuntimeRunRecord,
  RuntimeStorageRegistrationOptions,
  RuntimeTransaction,
} from "@b4run/sdk/agent-protocol"
import { requestPrincipal } from "../dev/auth.js"
import { ProtocolError } from "../dev/protocol/errors.js"
import { publicRun } from "./public-run.js"
import type { createWebhookTransport } from "./webhook-transport.js"

type Policy = NonNullable<NonNullable<NonNullable<B4Config["server"]>["agentProtocol"]>["webhooks"]>
export interface WebhookService {
  readonly authorize: Policy["authorize"]
  readonly maxPending: number
  readonly transport: ReturnType<typeof createWebhookTransport>
}

export function webhookService(
  factory: typeof createWebhookTransport,
  policy?: Policy,
): WebhookService {
  const maxPending = policy?.maxPending ?? 128
  if (!Number.isSafeInteger(maxPending) || maxPending <= 0)
    throw new Error("Webhook maxPending must be a positive integer")
  return { maxPending, authorize: policy?.authorize ?? (() => false), transport: factory(policy) }
}

const budgetMs = 600_000
const delays = [0, 2000, 10000, 60000, 300000]
const attemptMs = 10_000
type Payload = { destination: string; body?: string; nextAttemptAt?: string; inFlight?: boolean }

/** Explicit deletion can discard queued work, but cannot revoke a POST
 * between reservation and socket creation. A crashed claim is recovered
 * through its normal attempt deadline. */
export function webhookInFlight(entry: RuntimeInboxRecord) {
  return (
    entry.kind === "webhook" &&
    entry.status === "accepted" &&
    (entry.payload as Payload).inFlight === true
  )
}

export async function prepareWebhook(
  service: WebhookService | undefined,
  request: Request,
  destination: string | undefined,
) {
  if (destination === undefined) return
  if (!service) throw new ProtocolError("not_supported")
  if ((await service.authorize({ principal: requestPrincipal(request), destination })) !== true)
    throw new ProtocolError("permission_denied")
  try {
    await service.transport.validate(destination)
  } catch {
    throw new ProtocolError("invalid_argument")
  }
  return {
    summary: { state: "pending" as const, attempts: 0 },
    async reserve(
      tx: RuntimeTransaction,
      runId: string,
      createdAt: string,
      namespace: RuntimeInboxRecord["namespace"],
    ) {
      if (!tx.reserveWebhook) throw new ProtocolError("not_supported")
      if (
        !(await tx.reserveWebhook(
          {
            entryId: runId,
            runId,
            kind: "webhook",
            namespace,
            status: "accepted",
            createdAt,
            payload: { destination },
          },
          service.maxPending,
        ))
      )
        throw new ProtocolError("capacity_exceeded")
    },
  }
}

/** Capture exactly the segment that settled. Later resume, Stop and delivery
 * updates must never change a retried POST, even after process recovery. */
export async function putSettledRun(tx: RuntimeTransaction, row: RuntimeRunRecord) {
  await tx.runs.put(row)
  if (row.metadata.webhook?.state !== "pending") return
  const entry = await tx.inbox.get(row.run.run_id)
  if (entry?.kind !== "webhook" || entry.status !== "accepted" || !row.result)
    throw new ProtocolError("storage_unavailable")
  const payload = entry.payload as Payload
  await tx.inbox.put({
    ...entry,
    payload: { ...payload, body: JSON.stringify({ ...row.result, run: publicRun(row) }) },
  })
}

type Candidate = Awaited<
  ReturnType<NonNullable<RuntimeStorageRegistrationOptions["webhookCandidates"]>>
>[number]
type Outcome = Awaited<ReturnType<WebhookService["transport"]["send"]>>

async function update(
  tx: RuntimeTransaction,
  row: RuntimeRunRecord,
  entry: RuntimeInboxRecord,
  attempts: number,
  state: "delivered" | "failed" | "pending",
  due?: number,
  inFlight = false,
) {
  const metadata = { ...row.metadata, webhook: { state, attempts } }
  await tx.runs.put({ ...row, metadata })
  await tx.inbox.put({
    ...entry,
    status: state === "pending" ? "accepted" : state === "delivered" ? "applied" : "not_applied",
    payload:
      due === undefined
        ? {}
        : { ...(entry.payload as Payload), inFlight, nextAttemptAt: new Date(due).toISOString() },
  })
}

/** Both reservation and completion lock the exact generation. The monotonic
 * attempt number fences late responses, without holding a writer across I/O. */
async function deliver(
  registration: RuntimeStorageRegistrationOptions,
  service: WebhookService,
  candidate: Candidate,
  now: () => number,
  signal: AbortSignal,
) {
  const { threadId, generation, runId, entryId } = candidate
  const open = () => registration.openThread(threadId, false, generation)
  const store = await open()
  const claim = await store?.transaction(async (tx) => {
    const row = await tx.runs.get(runId)
    const entry = await tx.inbox.get(entryId)
    if (
      signal.aborted ||
      !row?.metadata.settledAt ||
      row.metadata.webhook?.state !== "pending" ||
      entry?.kind !== "webhook" ||
      entry.runId !== runId ||
      entry.status !== "accepted"
    )
      return
    const { destination, body, nextAttemptAt } = entry.payload as Payload
    const deadline = Date.parse(row.metadata.settledAt) + budgetMs
    const time = now()
    if (time < deadline && nextAttemptAt && Date.parse(nextAttemptAt) > time) return
    const count = row.metadata.webhook.attempts
    if (time >= deadline || count >= delays.length || !body) {
      await update(tx, row, entry, count, "failed")
      return
    }
    const attempts = count + 1
    const expires = Math.min(deadline, time + attemptMs)
    // If this worker dies, count the reserved attempt and wait its backoff.
    await update(
      tx,
      row,
      entry,
      attempts,
      "pending",
      Math.min(deadline, expires + (delays[attempts] ?? 0)),
      true,
    )
    return { destination, body, attempts, deadline, expires }
  })
  if (!claim || signal.aborted) return
  const timeout = claim.expires - now()
  const result: Outcome =
    timeout <= 0
      ? { state: "retry" }
      : await service.transport
          .send(claim.destination, runId, claim.body, timeout, signal)
          .catch(() => ({ state: "retry" as const }))
  const current = await open()
  await current?.transaction(async (tx) => {
    const row = await tx.runs.get(runId)
    const entry = await tx.inbox.get(entryId)
    if (
      row?.metadata.webhook?.state !== "pending" ||
      row.metadata.webhook.attempts !== claim.attempts ||
      entry?.status !== "accepted" ||
      entry.kind !== "webhook"
    )
      return
    const delay = delays[claim.attempts]
    const time = now()
    if (result.state === "retry" && delay !== undefined && time < claim.deadline) {
      const due = Math.min(claim.deadline, time + Math.max(delay, result.retryAfterMs ?? 0))
      await update(tx, row, entry, claim.attempts, "pending", due)
    } else
      await update(
        tx,
        row,
        entry,
        claim.attempts,
        result.state === "delivered" ? "delivered" : "failed",
      )
  })
}

export function createWebhookWorker(
  registration: RuntimeStorageRegistrationOptions,
  service: WebhookService,
  clock: { now(): string },
  report: (error: unknown) => void,
) {
  const controller = new AbortController()
  const active = new Map<string, Promise<void>>()
  return {
    async poll() {
      if (active.size >= 8 || controller.signal.aborted) return
      for (const candidate of (await registration.webhookCandidates?.(clock.now())) ?? []) {
        if (controller.signal.aborted || active.size >= 8) break
        if (active.has(candidate.runId)) continue
        const work = deliver(
          registration,
          service,
          candidate,
          () => Date.parse(clock.now()),
          controller.signal,
        )
          .catch(report)
          .finally(() => active.delete(candidate.runId))
        active.set(candidate.runId, work)
      }
    },
    async idle() {
      await Promise.all(active.values())
    },
    close() {
      controller.abort()
    },
  }
}
