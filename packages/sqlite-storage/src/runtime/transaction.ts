import { randomUUID } from "node:crypto"
import { DatabaseSync } from "node:sqlite"
import type {
  RuntimeExecutionLease,
  RuntimeRecords,
  RuntimeRetainedSubject,
  RuntimeSnapshot,
  RuntimeStorageScope,
  RuntimeStore,
  RuntimeTemporaryCleanupPlan,
  RuntimeTransaction,
} from "@b4run/sdk/agent-protocol"
import { isProtectedSource } from "@b4run/sdk/internal/runtime-identity"
import { checkpointSpec } from "./checkpoints.js"
import { expireWebhooks, inboxSpec, reserveWebhook } from "./inbox.js"
import { installationContext, type RuntimeInstallation } from "./index.js"
import { makeJournal, retainJournal } from "./journal.js"
import { maintenanceSpec } from "./maintenance.js"
import { makeNamespaces } from "./namespaces.js"
import { makeProtectedSources } from "./protected-sources.js"
import {
  grantSpec,
  pendingKey,
  pendingSpec,
  receiptSpec,
  retainReceipts,
  retireRunReceipts,
} from "./receipts.js"
import { rollbackRun } from "./rollback.js"
import { runSpec } from "./runs.js"
import { deleteRecoveryScope } from "./schema-recovery.js"
import { makeThread } from "./threads.js"

export interface RecordFields {
  readonly id: string
  readonly ownerRunId?: string | null
  readonly namespace?: readonly string[]
  readonly parentCheckpointId?: string | null
  readonly inputId?: string
  readonly pausedGeneration?: string
  readonly consumedByRunId?: string | null
  readonly turnId?: string | null
  readonly previousRunId?: string | null
  readonly preRunCheckpointId?: string | null
  readonly status?: string
}
export interface RecordSpec<Row> {
  readonly table: string
  fields(row: Row, access: Access): RecordFields
  afterPut?(row: Row, access: Access): void
}
export interface Access {
  readonly db: DatabaseSync
  readonly scope: RuntimeStorageScope
  readonly now: () => string
  check(): void
  reference(table: string, id: string | null): void
  failJournal(error: unknown): void
}
export function diagnostic(code: string, message: string): Error & { code: string } {
  return Object.assign(new Error(message), { code })
}
export function requireSame(actual: unknown, expected: unknown): void {
  if (JSON.stringify(actual) !== JSON.stringify(expected))
    throw diagnostic("scope_mismatch", "Runtime record belongs to a different scope")
}
export function makeRecords<Row>(access: Access, spec: RecordSpec<Row>): RuntimeRecords<Row> {
  const { db, scope } = access
  return {
    async get(id) {
      access.check()
      access.reference(spec.table, id)
      const row = db
        .prepare(`SELECT payload FROM ${spec.table} WHERE id=? AND thread_id=? AND generation=?`)
        .get(id, scope.threadId, scope.generation)
      return row ? (JSON.parse(String(row.payload)) as Row) : undefined
    },
    async list() {
      access.check()
      return db
        .prepare(`SELECT payload FROM ${spec.table} WHERE thread_id=? AND generation=? ORDER BY id`)
        .all(scope.threadId, scope.generation)
        .map((row) => JSON.parse(String(row.payload)) as Row)
    },
    async put(record) {
      access.check()
      const fields = spec.fields(record, access)
      access.reference(spec.table, fields.id)
      const payload = JSON.stringify(record)
      if (payload === undefined) throw new Error("Runtime record must be serializable")
      db.prepare(
        `INSERT INTO ${spec.table}(id,thread_id,generation,owner_run_id,namespace,parent_checkpoint_id,input_id,paused_generation,consumed_by_run_id,turn_id,previous_run_id,pre_run_checkpoint_id,status,payload) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET owner_run_id=excluded.owner_run_id,namespace=excluded.namespace,parent_checkpoint_id=excluded.parent_checkpoint_id,input_id=excluded.input_id,paused_generation=excluded.paused_generation,consumed_by_run_id=excluded.consumed_by_run_id,turn_id=excluded.turn_id,previous_run_id=excluded.previous_run_id,pre_run_checkpoint_id=excluded.pre_run_checkpoint_id,status=excluded.status,payload=excluded.payload`,
      ).run(
        fields.id,
        scope.threadId,
        scope.generation,
        fields.ownerRunId ?? null,
        JSON.stringify(fields.namespace ?? []),
        fields.parentCheckpointId ?? null,
        fields.inputId ?? null,
        fields.pausedGeneration ?? null,
        fields.consumedByRunId ?? null,
        fields.turnId ?? null,
        fields.previousRunId ?? null,
        fields.preRunCheckpointId ?? null,
        fields.status ?? null,
        payload,
      )
      spec.afterPut?.(record, access)
    },
  }
}

interface JournalWriteState {
  failure?: { readonly error: unknown }
}
function makeAccess(
  installation: RuntimeInstallation,
  db: DatabaseSync,
  scope: RuntimeStorageScope,
  now: () => string,
  alive: () => boolean,
  journal: JournalWriteState = {},
): Access {
  const check = () => {
    if (journal.failure) throw journal.failure.error
    if (!alive())
      throw diagnostic("closed_transaction", "Runtime transaction context is no longer active")
    const context = installationContext(installation)
    const owner = db.prepare("SELECT nonce FROM runtime_owner WHERE singleton=1").get()
    if (owner?.nonce !== context.lock.identity.nonce)
      throw diagnostic("stale_fence", "Runtime execution owner changed")
    const row = db
      .prepare("SELECT fence,deleted FROM scopes WHERE thread_id=? AND generation=?")
      .get(scope.threadId, scope.generation)
    if (row?.fence !== scope.fence || row?.deleted !== 0)
      throw diagnostic("stale_fence", "Runtime generation or ownership fence changed")
  }
  return {
    db,
    scope,
    now,
    check,
    failJournal(error) {
      journal.failure ??= { error }
    },
    reference(table, id) {
      check()
      if (id === null) return
      if (typeof id !== "string" || !id) throw new Error("Runtime record identity is required")
      const identityTable =
        table === "runs"
          ? "run_identities"
          : table === "checkpoints"
            ? "checkpoint_identities"
            : table
      const row = db.prepare(`SELECT thread_id,generation FROM ${identityTable} WHERE id=?`).get(id)
      if (row && (row.thread_id !== scope.threadId || row.generation !== scope.generation))
        throw diagnostic("scope_mismatch", "Runtime reference belongs to a different scope")
    },
  }
}
function makeTransaction(
  access: Access,
  revoke?: (jobId: string) => void,
  dirty?: Set<Access>,
): RuntimeTransaction {
  const { db, scope } = access
  const runs = makeRecords(access, runSpec)
  const grants = makeRecords(access, grantSpec)
  const thread = makeThread(access)
  const tx: RuntimeTransaction = {
    scope,
    async executionOwner() {
      access.check()
      return db
        .prepare("SELECT execution_owner FROM scopes WHERE thread_id=? AND generation=?")
        .get(scope.threadId, scope.generation)?.execution_owner as string | null
    },
    thread,
    runs: {
      ...runs,
      async delete(id) {
        access.check()
        access.reference("runs", id)
        retireRunReceipts(access, id)
        db.prepare(
          "DELETE FROM inbox WHERE owner_run_id=? AND thread_id=? AND generation=? AND json_extract(payload,'$.kind')='webhook'",
        ).run(id, scope.threadId, scope.generation)
        db.prepare("DELETE FROM runs WHERE id=? AND thread_id=? AND generation=?").run(
          id,
          scope.threadId,
          scope.generation,
        )
      },
    },
    checkpoints: makeRecords(access, checkpointSpec),
    nativeNamespaces: makeNamespaces(access),
    protectedSources: makeProtectedSources(access),
    pending: {
      ...makeRecords(access, pendingSpec),
      async get(identity) {
        access.check()
        access.reference("runs", identity.ownerRunId)
        const row = await makeRecords(access, pendingSpec).get(pendingKey(scope, identity))
        // The bounded hash is an index key, not authority. Compare every
        // original identity field against the retained payload as well.
        return row &&
          row.ownerRunId === identity.ownerRunId &&
          row.input.data.b4.pausedGeneration === identity.pausedGeneration &&
          row.input.data.b4.proposalHash === identity.proposalHash &&
          row.input.data.interruptId === identity.inputId &&
          JSON.stringify(row.namespace) === JSON.stringify(identity.namespace)
          ? row
          : undefined
      },
    },
    grants: {
      ...grants,
      async consume(id, continuationRunId, negativeDecision) {
        access.check()
        access.reference("runs", continuationRunId)
        const grant = await grants.get(id)
        if (!grant || grant.consumedByRunId !== null) return false
        const current = await thread.get()
        const pending = await tx.pending.get(grant)
        if (
          !current ||
          current.pausedGeneration !== grant.pausedGeneration ||
          current.currentRunId !== grant.ownerRunId ||
          !pending ||
          pending.disposition !== "pending" ||
          pending.ownerRunId !== grant.ownerRunId ||
          pending.input.data.interruptId !== grant.inputId ||
          pending.input.data.b4?.pausedGeneration !== grant.pausedGeneration ||
          pending.input.data.b4?.proposalHash !== grant.proposalHash ||
          JSON.stringify(pending.namespace) !== JSON.stringify(grant.namespace) ||
          (negativeDecision !== "deny" &&
            grant.expiresAt !== null &&
            Date.parse(grant.expiresAt) <= Date.parse(access.now()))
        )
          return false
        access.check()
        // Awaited reads can interleave even inside this single transaction.
        // Compare the validated records again in the same statement that wins
        // consumption, and keep its canonical column and payload inseparable.
        const result = db
          .prepare(`
          UPDATE grants SET consumed_by_run_id=?,payload=?
          WHERE id=? AND thread_id=? AND generation=?
            AND consumed_by_run_id IS NULL AND payload=?
            AND EXISTS (
              SELECT 1 FROM threads WHERE thread_id=? AND generation=?
                AND current_run_id=? AND paused_generation=? AND payload=?
            )
            AND EXISTS (
              SELECT 1 FROM pending WHERE id=? AND thread_id=? AND generation=?
                AND owner_run_id=? AND status='pending' AND namespace=? AND payload=?
            )
        `)
          .run(
            continuationRunId,
            JSON.stringify({ ...grant, consumedByRunId: continuationRunId }),
            id,
            scope.threadId,
            scope.generation,
            JSON.stringify(grant),
            scope.threadId,
            scope.generation,
            grant.ownerRunId,
            grant.pausedGeneration,
            JSON.stringify(current),
            pendingKey(scope, grant),
            scope.threadId,
            scope.generation,
            grant.ownerRunId,
            JSON.stringify(grant.namespace),
            JSON.stringify(pending),
          )
        return result.changes === 1
      },
    },
    receipts: makeRecords(access, receiptSpec),
    journal: makeJournal(access, () => dirty?.add(access)),
    async retain(now) {
      access.check()
      try {
        await retainJournal(access, now)
        await retainReceipts(access, tx, now)
        await expireWebhooks(access, now)
      } catch (error) {
        access.failJournal(error)
        throw error
      }
    },
    reserveWebhook: (record, maxPending) => reserveWebhook(access, record, maxPending),
    inbox: makeRecords(access, inboxSpec),
    maintenance: makeRecords(access, maintenanceSpec),
    async snapshot() {
      if (dirty?.has(access)) {
        try {
          await retainJournal(access, access.now())
          dirty.delete(access)
        } catch (error) {
          access.failJournal(error)
          throw error
        }
      }
      access.check()
      const row = db
        .prepare(
          "SELECT s.through_seq,json_extract(p.payload,'$.compactedThroughSeq') AS cursor,json_extract(p.payload,'$.missingThroughSeq') AS missing FROM scopes s LEFT JOIN projections p ON p.thread_id=s.thread_id AND p.generation=s.generation WHERE s.thread_id=? AND s.generation=?",
        )
        .get(scope.threadId, scope.generation)
      const record = await thread.get()
      return {
        scope,
        revision: record?.revision ?? 0,
        throughSeq: Number(row?.through_seq ?? 0),
        ...(Number(row?.missing) > 0 ? { missingThroughSeq: Number(row?.missing) } : {}),
        ...(Number(row?.cursor) > 0 ? { compactedThroughSeq: Number(row?.cursor) } : {}),
        thread: record,
        recovery: undefined,
        runs: await tx.runs.list(),
        checkpoints: await tx.checkpoints.list(),
        pending: await tx.pending.list(),
        grants: await tx.grants.list(),
        receipts: await tx.receipts.list(),
        inbox: await tx.inbox.list(),
        maintenance: await tx.maintenance.list(),
      }
    },
    async copy() {
      access.check()
      throw diagnostic(
        "unsupported_operation",
        "Runtime copy requires the coordinated state service and validated destination binding",
      )
    },
    rollback: (plan) => rollbackRun(access, tx, plan),
    async deleteThread(jobId, providerCleanup = false) {
      access.check()
      if (
        !revoke ||
        !jobId ||
        !(await tx.thread.get()) ||
        (await tx.executionOwner()) ||
        (await tx.maintenance.list()).some((job) => job.status !== "complete") ||
        (await tx.runs.list()).some(
          // A lost Run never unwinds. Its recorded loss already fences the dead owner.
          (row) => row.metadata.phase !== "settled" || (!row.unwoundAt && !row.ownershipLoss),
        )
      )
        throw diagnostic("unsupported_operation", "Deletion requires a settled, unowned thread")
      // Generation revocation and the provider obligation commit together.
      await tx.maintenance.put({
        jobId,
        kind: providerCleanup ? "provider_teardown" : "delete_thread",
        runId: null,
        status: providerCleanup ? "pending" : "complete",
        payload: providerCleanup
          ? { createdAt: Date.now(), attempts: 0, nextAttempt: 0 }
          : { generation: scope.generation },
      })
      revoke(jobId)
    },
  }
  return tx
}

/** Check callback reentry before any host or store waits on a writer/scope
 * queue. This is the established queue policy, not a global busy check. */
export function assertRuntimeQueueEntry(
  installation: RuntimeInstallation,
  scopeKey?: string,
): void {
  const context = installationContext(installation)
  const current = context.activity.getStore()
  if (
    current?.kind === "transaction" ||
    (current?.kind === "lease" && current.scopeKey === scopeKey)
  )
    throw new Error("Nested runtime transaction or lease would deadlock")
  if (
    current?.kind === "lease" &&
    scopeKey !== undefined &&
    (context.leaseRequests.get(scopeKey)?.count ?? 0) > 0
  )
    throw new Error("Lease callback cannot wait behind another scoped lease")
}

/** Reserve the SAME installation writer queue before yielding. A tail read is
 * insufficient: a scoped writer may reserve a new tail while that read awaits.
 * The binding callback is synchronous and never runs inside an active TX. */
export async function runtimeBindingTurn<T>(
  installation: RuntimeInstallation,
  scopeKey: string,
  callback: () => T,
): Promise<T> {
  assertRuntimeQueueEntry(installation, scopeKey)
  const context = installationContext(installation),
    previous = context.tail
  let release!: () => void
  context.tail = new Promise<void>((resolve) => {
    release = resolve
  })
  context.pending++
  await previous
  try {
    installationContext(installation)
    return callback()
  } finally {
    context.pending--
    release()
  }
}

export interface BoundRuntimeStore extends RuntimeStore {
  committedReader(): Pick<RuntimeStore, "snapshot">
  advanceFence(): Promise<BoundRuntimeStore>
  claimExecution(
    ownerId: string,
    callback: (tx: RuntimeTransaction) => Promise<void>,
  ): Promise<RuntimeExecutionLease | undefined>
  releaseExecution(
    ownerId: string,
    callback?: (tx: RuntimeTransaction) => Promise<void>,
  ): Promise<void>
  finalizeTemporary(plan: RuntimeTemporaryCleanupPlan): Promise<boolean>
}
/** Called only by the internal capability binder, never from public config. */
export function makeRuntimeStore(
  installation: RuntimeInstallation,
  inputScope: RuntimeStorageScope,
  now: () => string,
): BoundRuntimeStore {
  const scope = Object.freeze({ ...inputScope })
  const context = installationContext(installation)
  const scopeKey = JSON.stringify([scope.threadId, scope.generation])
  async function scopeExclusive<T>(callback: () => Promise<T>): Promise<T> {
    assertRuntimeQueueEntry(installation, scopeKey)
    const previous = context.scopeTails.get(scopeKey) ?? Promise.resolve()
    let release!: () => void
    const tail = new Promise<void>((resolve) => {
      release = resolve
    })
    context.scopeTails.set(scopeKey, tail)
    await previous
    try {
      return await callback()
    } finally {
      if (context.scopeTails.get(scopeKey) === tail) context.scopeTails.delete(scopeKey)
      release()
    }
  }
  async function exclusive<T>(callback: () => Promise<T>): Promise<T> {
    const previous = context.tail
    let release!: () => void
    context.tail = new Promise<void>((resolve) => {
      release = resolve
    })
    context.pending++
    await previous
    try {
      installationContext(installation)
      context.busy = true
      return await context.activity.run({ kind: "transaction", scopeKey }, callback)
    } finally {
      context.busy = false
      context.pending--
      release()
    }
  }
  async function transaction<T>(
    callback: (tx: RuntimeTransaction, destination?: RuntimeTransaction) => Promise<T>,
    temporary?: RuntimeTemporaryCleanupPlan,
    destinationThreadId?: string,
  ): Promise<T> {
    return scopeExclusive(() =>
      exclusive(async () => {
        let active = true
        const journal: JournalWriteState = {}
        context.db.exec("BEGIN IMMEDIATE")
        try {
          const access = makeAccess(installation, context.db, scope, now, () => active, journal)
          access.check()
          const dirty = new Set<Access>()
          let destination: RuntimeTransaction | undefined
          if (destinationThreadId !== undefined) {
            // BEGIN IMMEDIATE serializes both the collision check and creation
            // against every other scope on this exclusive installation.
            if (
              context.db
                .prepare("SELECT 1 FROM scopes WHERE thread_id=? AND deleted=0")
                .get(destinationThreadId)
            )
              throw diagnostic("thread_exists", "Thread already exists")
            const target = Object.freeze({
              threadId: destinationThreadId,
              generation: randomUUID(),
              fence: 1,
            })
            context.db
              .prepare("INSERT INTO scopes(thread_id,generation,fence) VALUES (?,?,1)")
              .run(target.threadId, target.generation)
            destination = makeTransaction(
              makeAccess(installation, context.db, target, now, () => active, journal),
              undefined,
              dirty,
            )
          }
          let deleted = false
          const tx = makeTransaction(
            access,
            temporary || destination
              ? undefined
              : () => {
                  deleted = true
                },
            dirty,
          )
          await tx.retain?.(now())
          const result = await callback(tx, destination)
          for (const current of dirty) await retainJournal(current, now())
          access.check()
          if (deleted) {
            const db = context.db
            deleteRecoveryScope(db, scope.threadId, scope.generation)
            for (const name of [
              "aliases",
              "checkpoint_writes",
              "projections",
              "journal",
              "checkpoint_lineage",
              "grants",
              "pending",
              "inbox",
              "checkpoints",
              "runs",
              "threads",
            ])
              db.prepare(`DELETE FROM ${name} WHERE thread_id=? AND generation=?`).run(
                scope.threadId,
                scope.generation,
              )
            // Keep only the operation identity so retries cannot recreate work.
            db.prepare(
              "UPDATE receipts SET payload=json_remove(json_set(payload,'$.state','retired'),'$.operation.resolved','$.operation.normalization','$.operation.permissionBindings') WHERE thread_id=? AND generation=?",
            ).run(scope.threadId, scope.generation)
          }
          if (deleted || (temporary && result === true)) {
            const changed = context.db
              .prepare(
                "UPDATE scopes SET deleted=1,fence=fence+1 WHERE thread_id=? AND generation=? AND fence=? AND execution_owner IS NULL AND fence<9007199254740991",
              )
              .run(scope.threadId, scope.generation, scope.fence)
            if (changed.changes !== 1)
              throw diagnostic("stale_fence", "Thread cleanup lost its native fence")
          }
          active = false
          context.db.exec("COMMIT")
          return result
        } catch (error) {
          active = false
          if (context.db.isTransaction) context.db.exec("ROLLBACK")
          throw error
        }
      }),
    )
  }
  // All fence transitions, including execution claim/release, share the same
  // scoped writer queue and physical transaction as ordinary runtime writes.
  async function transitionFence(
    claim?: { ownerId: string; callback: (tx: RuntimeTransaction) => Promise<void> },
    releaseOwner?: string,
    onRelease?: (tx: RuntimeTransaction) => Promise<void>,
  ): Promise<BoundRuntimeStore | undefined> {
    const changed = await scopeExclusive(() =>
      exclusive(async () => {
        const db = context.db
        let active = true
        const journal: JournalWriteState = {}
        db.exec("BEGIN IMMEDIATE")
        try {
          makeAccess(installation, db, scope, now, () => active, journal).check()
          const row = db
            .prepare(
              "SELECT execution_owner,execution_nonce FROM scopes WHERE thread_id=? AND generation=?",
            )
            .get(scope.threadId, scope.generation)
          if (
            claim &&
            row?.execution_owner &&
            row.execution_nonce === context.lock.identity.nonce
          ) {
            db.exec("ROLLBACK")
            return false
          }
          if (
            releaseOwner &&
            (row?.execution_owner !== releaseOwner ||
              row.execution_nonce !== context.lock.identity.nonce)
          )
            throw diagnostic("stale_fence", "Execution owner changed")
          if (releaseOwner && onRelease) {
            const previous = makeAccess(installation, db, scope, now, () => active, journal)
            const tx = makeTransaction(previous)
            await tx.retain?.(now())
            await onRelease(tx)
            await retainJournal(previous, now())
          }
          if (journal.failure) throw journal.failure.error
          const result = db
            .prepare(
              "UPDATE scopes SET fence=fence+1,execution_owner=?,execution_nonce=? WHERE thread_id=? AND generation=? AND fence=? AND fence<9007199254740991",
            )
            .run(
              claim?.ownerId ?? (releaseOwner ? null : (row?.execution_owner ?? null)),
              claim
                ? context.lock.identity.nonce
                : releaseOwner
                  ? null
                  : (row?.execution_nonce ?? null),
              scope.threadId,
              scope.generation,
              scope.fence,
            )
          if (result.changes !== 1) throw diagnostic("stale_fence", "Cannot advance runtime fence")
          const access = makeAccess(
            installation,
            db,
            { ...scope, fence: scope.fence + 1 },
            now,
            () => active,
            journal,
          )
          if (claim) {
            const tx = makeTransaction(access)
            await tx.retain?.(now())
            await claim.callback(tx)
            await retainJournal(access, now())
          }
          access.check()
          active = false
          db.exec("COMMIT")
          return true
        } catch (error) {
          if (db.isTransaction) db.exec("ROLLBACK")
          throw error
        } finally {
          active = false
        }
      }),
    )
    return changed
      ? makeRuntimeStore(installation, { ...scope, fence: scope.fence + 1 }, now)
      : undefined
  }
  const store: BoundRuntimeStore = {
    profile: "coordinated",
    transaction,
    copyThread(destinationThreadId, callback) {
      return transaction(
        async (source, destination) => {
          if (!destination) throw new Error("Missing destination transaction")
          const result = await callback(source, destination)
          if (!(await destination.thread.get())) throw new Error("Copy must persist a Thread")
          return result
        },
        undefined,
        destinationThreadId,
      )
    },
    snapshot: () => transaction((tx) => tx.snapshot()),
    finalizeTemporary(plan) {
      return transaction(async (tx) => {
        const thread = await tx.thread.get(),
          run = await tx.runs.get(plan.runId)
        if (
          plan.threadId !== scope.threadId ||
          plan.generation !== scope.generation ||
          thread?.currentRunId !== plan.runId ||
          thread.headCheckpointId !== plan.headCheckpointId ||
          thread.cleanupIntent?.intentId !== plan.cleanupIntentId ||
          thread.cleanupIntent.onCompletion !== "delete" ||
          (await tx.maintenance.list()).some(
            (job) => job.kind === "rollback" && job.status !== "complete",
          ) ||
          (await tx.inbox.list()).some(
            (row) => row.kind === "webhook" && row.status === "accepted",
          ) ||
          thread.pausedGeneration ||
          !run?.unwoundAt ||
          run.metadata.phase !== "settled" ||
          run.metadata.continuation !== "closed" ||
          (await tx.executionOwner()) !== null
        )
          return false
        if (
          plan.provider.installationId !== installation.installationId ||
          plan.provider.threadId !== scope.threadId ||
          plan.provider.generation !== scope.generation ||
          (plan.provider.kind === "owned" &&
            (!plan.provider.resources.length ||
              plan.provider.resources.some(
                (r) =>
                  !r.associationId || !r.revision || !r.reference || !r.exclusiveOwnershipProof,
              )))
        )
          throw diagnostic(
            "scope_mismatch",
            "Provider cleanup requires exact prepared ownership facts",
          )
        const retainedAt = now(),
          retainedUntil = new Date(Date.parse(retainedAt) + 7 * 24 * 60 * 60 * 1000).toISOString()
        const { thread_id, created_at, updated_at, status, metadata } = thread.thread
        const permissionAgentsByRun: Record<string, string[]> = {}
        for (const proof of await tx.protectedSources.list()) {
          if (!isProtectedSource(proof)) throw new Error("Invalid canonical protected source")
          permissionAgentsByRun[proof.runId] = [...proof.agents]
        }
        for (const receipt of await tx.receipts.list()) {
          if (!["input.respond", "input.inject"].includes(receipt.operation?.method ?? "")) continue
          const children = receipt.operation?.resolved.permissionAgents
          if (!Array.isArray(children)) throw new Error("Missing canonical contributor authority")
          if (!children.length) continue
          const key = receipt.receipt.runId
          permissionAgentsByRun[key] = [
            ...new Set([...(permissionAgentsByRun[key] ?? []), ...children]),
          ]
        }
        for (const binding of await tx.nativeNamespaces.list()) {
          const key = binding.runId
          permissionAgentsByRun[key] = [
            ...new Set([...(permissionAgentsByRun[key] ?? []), binding.agentId]),
          ]
        }
        const db = context.db
        const cut = db
          .prepare(
            "SELECT json_extract(payload,'$.compactedThroughSeq') AS cursor FROM projections WHERE thread_id=? AND generation=?",
          )
          .get(scope.threadId, scope.generation)
        const compactedThroughSeq = Number(cut?.cursor ?? 0)
        const subject: RuntimeRetainedSubject = {
          thread: { thread_id, created_at, updated_at, status, metadata },
          protectedMetadata: {
            ...(thread.protectedMetadata.provenance === undefined
              ? {}
              : { provenance: thread.protectedMetadata.provenance }),
            ...(thread.protectedMetadata.inheritedAgents === undefined
              ? {}
              : {
                  inheritedAgents: thread.protectedMetadata.inheritedAgents,
                }),
            permissionAgentsByRun,
            compactedThroughSeq,
          },
        }
        db.prepare("INSERT INTO retained_subjects VALUES (?,?,?,?)").run(
          scope.threadId,
          scope.generation,
          JSON.stringify(subject),
          retainedAt,
        )
        for (const row of await tx.runs.list()) {
          if (row.deleted) continue
          db.prepare("INSERT INTO retained_runs VALUES (?,?,?,?,?,?)").run(
            row.run.run_id,
            scope.threadId,
            scope.generation,
            JSON.stringify(row),
            retainedAt,
            retainedUntil,
          )
        }
        // Keep only facts owned by retained Runs. A creation stream may
        // still be draining its committed events after Thread finalization.
        db.prepare(
          `DELETE FROM journal AS j WHERE j.thread_id=? AND j.generation=?
             AND (j.seq<=? OR NOT EXISTS (SELECT 1 FROM retained_runs r WHERE r.id=j.owner_run_id
               AND r.thread_id=j.thread_id AND r.generation=j.generation))`,
        ).run(scope.threadId, scope.generation, compactedThroughSeq)
        await tx.maintenance.put({
          jobId: `temporary:${plan.cleanupIntentId}`,
          kind: "provider_teardown",
          runId: plan.runId,
          status: plan.provider.kind === "none" ? "complete" : "pending",
          payload: { provider: plan.provider, retainedAt, escalationAt: retainedUntil },
        })
        deleteRecoveryScope(db, scope.threadId, scope.generation)
        db.prepare(
          "DELETE FROM aliases WHERE thread_id=? AND generation=? AND COALESCE(json_extract(payload,'$.kind'),'') NOT IN ('native_namespace','protected_source')",
        ).run(scope.threadId, scope.generation)
        for (const name of [
          "checkpoint_writes",
          "projections",
          "checkpoint_lineage",
          "grants",
          "pending",
          "inbox",
          "checkpoints",
          "runs",
          "threads",
        ])
          db.prepare(`DELETE FROM ${name} WHERE thread_id=? AND generation=?`).run(
            scope.threadId,
            scope.generation,
          )
        return true
      }, plan)
    },
    committedReader() {
      installationContext(installation)
      return {
        async snapshot(): Promise<RuntimeSnapshot> {
          installationContext(installation)
          const db = new DatabaseSync(installation.path, { readOnly: true })
          context.readers.add(db)
          let active = true
          try {
            db.exec("BEGIN")
            const tx = makeTransaction(makeAccess(installation, db, scope, now, () => active))
            const result = await tx.snapshot()
            active = false
            db.exec("COMMIT")
            return result
          } catch (error) {
            active = false
            if (db.isTransaction) db.exec("ROLLBACK")
            throw error
          } finally {
            active = false
            context.readers.delete(db)
            db.close()
          }
        },
      }
    },
    async advanceFence() {
      const next = await transitionFence()
      if (!next) throw new Error("Runtime fence did not advance")
      return next
    },
    async releaseExecution(ownerId, callback) {
      await transitionFence(undefined, ownerId, callback)
    },
    async claimExecution(ownerId, callback) {
      if (!ownerId) throw new Error("Execution owner identity is required")
      const claimed = await transitionFence({ ownerId, callback })
      if (!claimed) return undefined
      const nextScope = { ...scope, fence: scope.fence + 1 }
      let released = false
      return {
        store: claimed,
        async heartbeat() {
          if (released) throw diagnostic("stale_fence", "Execution lease released")
          await claimed.transaction(async () => {
            const row = context.db
              .prepare(
                "SELECT execution_owner,execution_nonce FROM scopes WHERE thread_id=? AND generation=?",
              )
              .get(scope.threadId, scope.generation)
            if (
              row?.execution_owner !== ownerId ||
              row.execution_nonce !== context.lock.identity.nonce
            )
              throw diagnostic("stale_fence", "Execution owner changed")
          })
        },
        async release(callback) {
          if (released) return
          // Use the same transition algorithm at the newly claimed fence.
          await makeRuntimeStore(installation, nextScope, now).releaseExecution(ownerId, callback)
          released = true
        },
      }
    },
    withReadLease: async (callback) => {
      installationContext(installation)
      // Lease nesting is unsupported. Cross-Thread transactions are allowed
      // only when they cannot wait behind a held or queued scoped lease.
      if (context.activity.getStore())
        throw new Error("Nested runtime read lease acquisition is not supported")
      const requests = context.leaseRequests.get(scopeKey) ?? { count: 0 }
      requests.count++
      context.leaseRequests.set(scopeKey, requests)
      try {
        return await scopeExclusive(async () => {
          const lease = await exclusive(async () => {
            const db = context.db
            let active = true
            db.exec("BEGIN IMMEDIATE")
            try {
              const tx = makeTransaction(makeAccess(installation, db, scope, now, () => active))
              const snapshot = await tx.snapshot()
              const leaseId = randomUUID()
              db.prepare("INSERT INTO leases VALUES (?,?,?,?,?,?,?)").run(
                leaseId,
                scope.threadId,
                scope.generation,
                scope.fence,
                snapshot.revision,
                snapshot.throughSeq,
                context.lock.identity.nonce,
              )
              db.exec("COMMIT")
              return { leaseId, snapshot }
            } finally {
              active = false
              if (db.isTransaction) db.exec("ROLLBACK")
            }
          })
          // Only this generation is excluded during provider/unwind work. The
          // installation writer queue and SQLite transaction have been released.
          try {
            return await context.activity.run({ kind: "lease", scopeKey }, () => callback(lease))
          } finally {
            await exclusive(async () => {
              const access = makeAccess(installation, context.db, scope, now, () => true)
              context.db.exec("BEGIN IMMEDIATE")
              try {
                access.check()
                context.db
                  .prepare("DELETE FROM leases WHERE id=? AND owner_nonce=?")
                  .run(lease.leaseId, context.lock.identity.nonce)
                context.db.exec("COMMIT")
              } finally {
                if (context.db.isTransaction) context.db.exec("ROLLBACK")
              }
            })
          }
        })
      } finally {
        // Count queued and active requests independently: completing one lease
        // must not erase another request's protection against wait cycles.
        requests.count--
        if (requests.count === 0) context.leaseRequests.delete(scopeKey)
      }
    },
  }
  return store
}
