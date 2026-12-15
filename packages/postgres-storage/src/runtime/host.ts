import { randomUUID } from "node:crypto"
import type {
  RuntimeOperationAuthorityFacts,
  RuntimeRetainedRun,
  RuntimeRetainedSubject,
  RuntimeRunAuthorityFacts,
  RuntimeStorageFactory,
  RuntimeThreadRecord,
} from "@b4run/sdk/agent-protocol"
import {
  expiredRunMarker,
  RECEIPT_WINDOW_MS,
  REPLAY_WINDOW_MS,
  retainedOperationPayload,
} from "@b4run/sdk/internal/runtime-identity"
import { deriveHistorySigningKey } from "@b4run/sdk/internal/runtime-schema"
import { withTransaction } from "../internal/tx.js"
import type { PostgresRuntimeOptions } from "../options.js"
import { installationContext } from "./index.js"
import { openPostgresRuntimeInstallation } from "./node.js"
import { runtimeFields } from "./runtime-fields.js"
import { table } from "./schema.js"
import { expireTemporary, unresolvedTemporary } from "./temporary-retention.js"
import {
  assertRuntimeHostEntry,
  assertRuntimeWriteEntry,
  diagnostic,
  makeRuntimeStore,
} from "./transaction.js"

/** Node-only trusted boot registration; PG's root edge graph never loads it. */
export function postgresRuntimeStorage(options: PostgresRuntimeOptions): RuntimeStorageFactory {
  return async (register) => {
    const installation = await openPostgresRuntimeInstallation(options)
    const context = installationContext(installation)
    const name = (value: string) => table(context.naming, value)
    const permissionResponseFacts = `COALESCE((SELECT jsonb_agg(jsonb_build_object('runId',(a.payload::jsonb)->'receipt'->>'runId','turnId',(a.payload::jsonb)->'receipt'->>'turnId','operationThreadId',(a.payload::jsonb)->'operation'->>'operationThreadId','targetRunId',(a.payload::jsonb)->'operation'->>'targetRunId','permissionAgents',(a.payload::jsonb)->'operation'->'resolved'->'permissionAgents')) FROM ${name("receipts")} a WHERE a.owner_run_id=r.id AND a.thread_id=r.thread_id AND a.generation=r.generation AND (a.payload::jsonb)->'operation'->>'method'='input.respond'),'[]'::jsonb) AS permission_responses, COALESCE((SELECT jsonb_agg(DISTINCT jsonb_build_object('runId',(a.payload::jsonb)->'receipt'->>'runId','turnId',(a.payload::jsonb)->'receipt'->>'turnId','operationThreadId',(a.payload::jsonb)->'operation'->>'operationThreadId','targetRunId',(a.payload::jsonb)->'operation'->>'targetRunId','permissionAgents',(a.payload::jsonb)->'operation'->'resolved'->'permissionAgents','namespace',(a.payload::jsonb)->'operation'->'resolved'->'namespace','namespaceGeneration',(a.payload::jsonb)->'operation'->'resolved'->'namespaceGeneration','injectionAgent',(a.payload::jsonb)->'operation'->'resolved'->'injectionAgent')) FROM ${name("receipts")} a WHERE a.owner_run_id=r.id AND a.thread_id=r.thread_id AND a.generation=r.generation AND (a.payload::jsonb)->'operation'->>'method'='input.inject'),'[]'::jsonb) AS input_injections`
    const namespaceBindings = `COALESCE((SELECT jsonb_agg(n.payload::jsonb) FROM ${name("aliases")} n WHERE n.run_id=r.id AND n.thread_id=r.thread_id AND n.generation=r.generation AND n.id LIKE 'namespace:%'),'[]'::jsonb) AS namespace_bindings`
    const nativeNamespaceProofs = `COALESCE((SELECT jsonb_agg(jsonb_build_object('v',(n.payload::jsonb)->'v','kind',(n.payload::jsonb)->>'kind','runId',n.run_id,'namespace',n.namespace::jsonb,'agentId',(n.payload::jsonb)->>'agentId','namespaceGeneration',(n.payload::jsonb)->>'namespaceGeneration','parentCheckpointId',(n.payload::jsonb)->>'parentCheckpointId','source',(n.payload::jsonb)->'source')) FROM ${name("aliases")} n WHERE n.run_id=r.id AND n.thread_id=r.thread_id AND n.generation=r.generation AND n.id LIKE 'namespace:%'),'[]'::jsonb)`
    const protectedSourceRecords = `COALESCE((SELECT jsonb_agg(p.payload::jsonb) FROM ${name("aliases")} p WHERE p.run_id=r.id AND p.thread_id=r.thread_id AND p.generation=r.generation AND p.id LIKE 'source:%'),'[]'::jsonb)`
    // A fork alias can point to an already-created Run. Only an admission
    // receipt carrying the resolved continuation flag identifies its creator.
    const creator = (alias: "c" | "c2") =>
      `((${alias}.payload::jsonb)->'operation'->>'method' IN ('run.create','input.respond') OR ((${alias}.payload::jsonb)->'operation'->>'method'='state.fork' AND jsonb_typeof((${alias}.payload::jsonb)->'operation'->'resolved'->'forkContinuation')='boolean'))`
    const protectedSourceReference = `(SELECT (c.payload::jsonb)->'operation'->'protectedSource' FROM ${name("receipts")} c WHERE c.owner_run_id=r.id AND c.thread_id=r.thread_id AND c.generation=r.generation AND ${creator("c")} LIMIT 1)`
    const protectedSourceFacts = `jsonb_build_object('reference',${protectedSourceReference},'records',${protectedSourceRecords})`
    const operationSourceRecords = protectedSourceRecords.replace(
      "p.run_id=r.id",
      "p.run_id=(r.payload::jsonb)->'receipt'->>'runId'",
    )
    const operationNamespaceProofs = nativeNamespaceProofs.replace(
      "n.run_id=r.id",
      "n.run_id=(r.payload::jsonb)->'receipt'->>'runId'",
    )
    const canonicalRunAuthority = `(SELECT json_build_object('turnId',(c.payload::jsonb)->'receipt'->>'turnId','previousRunId',CASE WHEN (c.payload::jsonb)->'operation'->>'method'='input.respond' THEN (c.payload::jsonb)->'operation'->>'targetRunId' ELSE NULL END,'protectedSource',jsonb_build_object('reference',(c.payload::jsonb)->'operation'->'protectedSource','records',${operationSourceRecords}),'nativeNamespaces',${operationNamespaceProofs},'permissionResponses',COALESCE((SELECT jsonb_agg(jsonb_build_object('runId',(a.payload::jsonb)->'receipt'->>'runId','turnId',(a.payload::jsonb)->'receipt'->>'turnId','operationThreadId',(a.payload::jsonb)->'operation'->>'operationThreadId','targetRunId',(a.payload::jsonb)->'operation'->>'targetRunId','permissionAgents',(a.payload::jsonb)->'operation'->'resolved'->'permissionAgents')) FROM ${name("receipts")} a WHERE a.owner_run_id=(r.payload::jsonb)->'receipt'->>'runId' AND a.thread_id=r.thread_id AND a.generation=r.generation AND (a.payload::jsonb)->'operation'->>'method'='input.respond'),'[]'::jsonb),'inputInjections',COALESCE((SELECT jsonb_agg(DISTINCT jsonb_build_object('runId',(a.payload::jsonb)->'receipt'->>'runId','turnId',(a.payload::jsonb)->'receipt'->>'turnId','operationThreadId',(a.payload::jsonb)->'operation'->>'operationThreadId','targetRunId',(a.payload::jsonb)->'operation'->>'targetRunId','permissionAgents',(a.payload::jsonb)->'operation'->'resolved'->'permissionAgents','namespace',(a.payload::jsonb)->'operation'->'resolved'->'namespace','namespaceGeneration',(a.payload::jsonb)->'operation'->'resolved'->'namespaceGeneration','injectionAgent',(a.payload::jsonb)->'operation'->'resolved'->'injectionAgent')) FROM ${name("receipts")} a WHERE a.owner_run_id=(r.payload::jsonb)->'receipt'->>'runId' AND a.thread_id=r.thread_id AND a.generation=r.generation AND (a.payload::jsonb)->'operation'->>'method'='input.inject'),'[]'::jsonb)) FROM ${name("receipts")} c WHERE c.owner_run_id=(r.payload::jsonb)->'receipt'->>'runId' AND c.thread_id=r.thread_id AND c.generation=r.generation AND ${creator("c")} AND (SELECT COUNT(DISTINCT jsonb_build_object('method',(c2.payload::jsonb)->'operation'->>'method','turnId',(c2.payload::jsonb)->'receipt'->>'turnId','threadId',(c2.payload::jsonb)->'operation'->>'operationThreadId','targetRunId',(c2.payload::jsonb)->'operation'->>'targetRunId')) FROM ${name("receipts")} c2 WHERE c2.owner_run_id=(r.payload::jsonb)->'receipt'->>'runId' AND c2.thread_id=r.thread_id AND c2.generation=r.generation AND ${creator("c2")})=1 LIMIT 1)`
    const active = async <T>(callback: () => Promise<T>, bindingThreadId?: string): Promise<T> => {
      assertRuntimeHostEntry(installation, bindingThreadId)
      context.pending++
      try {
        return await callback()
      } finally {
        context.pending--
      }
    }
    const readThread = async (id: string): Promise<RuntimeThreadRecord | undefined> => {
      const rows = await context.pool.query<{ payload: string }>(
        `SELECT t.payload FROM ${name("threads")} t JOIN ${name("scopes")} s USING(thread_id,generation) WHERE t.thread_id=$1 AND s.deleted=0`,
        [id],
      )
      return rows.rows[0] ? JSON.parse(rows.rows[0].payload) : undefined
    }
    const authSubject = (row: RuntimeThreadRecord): RuntimeRetainedSubject => {
      const { thread_id, created_at, updated_at, status, metadata } = row.thread
      return {
        thread: { thread_id, created_at, updated_at, status, metadata },
        protectedMetadata: {
          ...(row.protectedMetadata.provenance === undefined
            ? {}
            : { provenance: row.protectedMetadata.provenance }),
          ...(row.protectedMetadata.inheritedAgents === undefined
            ? {}
            : { inheritedAgents: row.protectedMetadata.inheritedAgents }),
        },
      }
    }
    const retainedRun = (row: {
      thread_id: string
      generation: string
      subject: string
      payload: string
      retained_at: string
      retained_until: string
    }): RuntimeRetainedRun => ({
      scope: { threadId: row.thread_id, generation: row.generation },
      subject: JSON.parse(row.subject),
      record: JSON.parse(row.payload),
      retainedAt: row.retained_at,
      retainedUntil: row.retained_until,
    })
    try {
      return register({
        supportsCopy: true,
        webhookCandidates: (now) =>
          active(async () => {
            const rows = await context.pool.query<{
              threadId: string
              generation: string
              runId: string
              entryId: string
            }>(
              `SELECT i.thread_id AS "threadId",i.generation,i.owner_run_id AS "runId",i.id AS "entryId"
               FROM ${name("inbox")} i JOIN ${name("scopes")} s USING(thread_id,generation)
               JOIN ${name("runs")} r ON r.thread_id=i.thread_id AND r.generation=i.generation AND r.id=i.owner_run_id
               WHERE s.deleted=0 AND i.status='accepted' AND ${runtimeFields("i.payload")}->>'kind'='webhook'
                 AND ${runtimeFields("r.payload")}#>>'{metadata,phase}'='settled'
                 AND (COALESCE(${runtimeFields("i.payload")}#>>'{payload,nextAttemptAt}','')<=$1
                   OR ${runtimeFields("r.payload")}#>>'{metadata,settledAt}'<=$2)
               ORDER BY ${runtimeFields("r.payload")}#>>'{metadata,settledAt}',i.id LIMIT 32`,
              [now, new Date(Date.parse(now) - 10 * 60 * 1000).toISOString()],
            )
            return rows.rows
          }),
        retentionCandidates: (now, after) =>
          active(async () => {
            const time = Date.parse(now)
            const rows = await context.pool.query<{ thread_id: string; generation: string }>(
              `SELECT s.thread_id,s.generation FROM ${name("scopes")} s LEFT JOIN ${name("projections")} p USING(thread_id,generation)
 WHERE s.deleted=0 AND s.execution_owner IS NULL AND s.thread_id>$1
 AND (NOT EXISTS(SELECT 1 FROM ${name("leases")} l WHERE l.thread_id=s.thread_id AND l.generation=s.generation)
 OR pg_try_advisory_xact_lock(hashtextextended('['||to_json($4::text)::text||','||to_json(s.thread_id)::text||','||to_json(s.generation)::text||']',1)))
 AND ((s.through_seq>0 AND (p.payload::json->>'rawBytes' IS NULL OR (p.payload::json->>'oldestAt')::bigint<=$2))
 OR EXISTS(SELECT 1 FROM ${name("receipts")} r JOIN ${name("runs")} u ON u.thread_id=r.thread_id AND u.generation=r.generation AND u.id=r.owner_run_id
 WHERE r.thread_id=s.thread_id AND r.generation=s.generation AND r.status='accepted'
 AND (${runtimeFields("u.payload")}#>>'{metadata,settledAt}')::timestamptz<=$3)
 OR EXISTS(SELECT 1 FROM ${name("inbox")} i JOIN ${name("runs")} u ON u.thread_id=i.thread_id AND u.generation=i.generation AND u.id=i.owner_run_id
 WHERE i.thread_id=s.thread_id AND i.generation=s.generation AND i.status<>'accepted' AND ${runtimeFields("i.payload")}->>'kind'='webhook'
 AND (${runtimeFields("u.payload")}#>>'{metadata,settledAt}')::timestamptz<=$3))
 ORDER BY s.thread_id LIMIT 16`,
              [
                after,
                time - REPLAY_WINDOW_MS,
                new Date(time - RECEIPT_WINDOW_MS).toISOString(),
                installation.installationId,
              ],
            )
            return rows.rows.map((row) => ({ threadId: row.thread_id, generation: row.generation }))
          }),
        teardown: {
          due: (now) =>
            active(async () => {
              const rows = await context.pool.query<{
                generation: string
                id: string
                payload: string
              }>(
                `SELECT generation,id,payload FROM ${name("maintenance")} JOIN ${name("scopes")} USING(thread_id,generation) WHERE deleted=1 AND status='pending' AND payload::jsonb->>'kind'='provider_teardown' AND (payload::jsonb#>>'{payload,nextAttempt}')::bigint<=$1 ORDER BY (payload::jsonb#>>'{payload,nextAttempt}')::bigint,id LIMIT 32`,
                [now],
              )
              return rows.rows.map((row) => ({
                generation: row.generation,
                jobId: row.id,
                token: row.payload,
              }))
            }),
          replace: (generation, jobId, token, next) =>
            active(async () => {
              const rows = await context.pool.query(
                `UPDATE ${name("maintenance")} SET status=$1, payload=$2 WHERE generation=$3 AND id=$4 AND status='pending' AND payload=$5 AND payload::jsonb->>'kind'='provider_teardown' RETURNING id`,
                [next.status, JSON.stringify(next), generation, jobId, token],
              )
              return rows.rows.length === 1
            }),
        },
        engine: "postgres",
        probeInstallation: () =>
          active(async () => {
            const result = await context.pool.query(
              `SELECT 1 FROM ${name("runtime_installation")} WHERE singleton=1 AND version=2 AND installation_id=$1`,
              [installation.installationId],
            )
            if (result.rows.length !== 1) throw new Error("Runtime installation unavailable")
          }),
        historySigningKey: () =>
          active(async () => {
            const result = await context.pool.query<{ key_hex: string }>(
              `SELECT key_hex FROM ${name("runtime_recovery_keys")} WHERE singleton=1 AND key_version=1`,
            )
            return deriveHistorySigningKey(installation.installationId, result.rows[0]?.key_hex)
          }),
        installationId: installation.installationId,
        close: () => installation.close(),
        rollback: {
          pending: () =>
            active(async () => {
              const result = await context.pool.query<{
                thread_id: string
                generation: string
                id: string
              }>(
                `SELECT thread_id,generation,id FROM ${name("maintenance")} WHERE status='pending' AND payload::jsonb->>'kind'='rollback'`,
              )
              return result.rows.map(({ thread_id, generation, id }) => ({
                threadId: thread_id,
                generation,
                jobId: id,
              }))
            }),
        },
        findRun: (id) =>
          active(async () => {
            const rows = await context.pool.query<{
              thread_id: string
              generation: string
              subject: string
              payload: string
              retained_until: string | null
              location: "live" | "retained"
              permission_responses: RuntimeRunAuthorityFacts["permissionResponses"]
              input_injections: RuntimeRunAuthorityFacts["inputInjections"]
              native_namespaces: RuntimeRunAuthorityFacts["nativeNamespaces"]
              protected_source: RuntimeRunAuthorityFacts["protectedSource"]
              namespace_bindings: import("@b4run/sdk/agent-protocol").RuntimeNamespaceBinding[]
            }>(
              `SELECT r.thread_id,r.generation,t.payload AS subject,r.payload,'live' AS location,NULL AS retained_until,${permissionResponseFacts},${namespaceBindings},${nativeNamespaceProofs} AS native_namespaces,${protectedSourceFacts} AS protected_source FROM ${name("runs")} r JOIN ${name("scopes")} s USING(thread_id,generation) JOIN ${name("threads")} t USING(thread_id,generation) WHERE r.id=$1 AND s.deleted=0 UNION ALL SELECT r.thread_id,r.generation,s.payload AS subject,r.payload,'retained' AS location,r.retained_until,${permissionResponseFacts},${namespaceBindings},${nativeNamespaceProofs} AS native_namespaces,${protectedSourceFacts} AS protected_source FROM ${name("retained_runs")} r JOIN ${name("retained_subjects")} s USING(thread_id,generation) WHERE r.id=$1`,
              [id],
            )
            const row = rows.rows[0]
            if (!row) return undefined
            const record = JSON.parse(row.payload),
              agentId = record.run.agent_id
            if (row.location === "retained" && record.deleted) return undefined
            return typeof agentId === "string"
              ? {
                  scope: { threadId: row.thread_id, generation: row.generation },
                  subject:
                    row.location === "live"
                      ? authSubject(JSON.parse(row.subject))
                      : JSON.parse(row.subject),
                  agentId,
                  location: row.location,
                  ...(row.location === "retained" &&
                  (record.expired || Date.parse(String(row.retained_until)) <= Date.now())
                    ? { expired: true }
                    : {}),
                  namespaceBindings: row.namespace_bindings,
                  authority: {
                    turnId: record.metadata.turnId,
                    previousRunId: record.metadata.previousRunId ?? null,
                    permissionResponses: row.permission_responses,
                    inputInjections: row.input_injections,
                    nativeNamespaces: row.native_namespaces,
                    protectedSource: row.protected_source,
                  },
                }
              : undefined
          }),
        temporary: {
          expire: (now) =>
            active(() =>
              withTransaction(context.pool, (client) => expireTemporary(client, name, now)),
            ),
          candidates: () =>
            active(async () => {
              const rows = await context.pool.query<{ thread: string; run: string }>(
                `SELECT t.payload AS thread,r.payload AS run FROM ${name("threads")} t JOIN ${name("scopes")} s USING(thread_id,generation) JOIN ${name("runs")} r ON r.id=t.current_run_id WHERE s.deleted=0 AND s.execution_owner IS NULL
                   AND NOT EXISTS(SELECT 1 FROM ${name("inbox")} i WHERE i.thread_id=t.thread_id AND i.generation=t.generation
                     AND i.status='accepted' AND ${runtimeFields("i.payload")}->>'kind'='webhook')`,
              )
              return rows.rows.flatMap((row) => {
                const t = JSON.parse(row.thread) as RuntimeThreadRecord,
                  r = JSON.parse(row.run)
                return t.cleanupIntent?.onCompletion === "delete" &&
                  !t.pausedGeneration &&
                  r.unwoundAt &&
                  r.metadata.phase === "settled" &&
                  r.metadata.continuation === "closed"
                  ? [
                      {
                        threadId: t.thread.thread_id,
                        generation: t.generation,
                        runId: r.run.run_id,
                        headCheckpointId: t.headCheckpointId,
                        cleanupIntentId: t.cleanupIntent.intentId,
                      },
                    ]
                  : []
              })
            }),
          finalize: (plan) =>
            active(async () => {
              const rows = await context.pool.query<{ fence: string }>(
                `SELECT fence FROM ${name("scopes")} WHERE thread_id=$1 AND generation=$2 AND deleted=0`,
                [plan.threadId, plan.generation],
              )
              const row = rows.rows[0]
              if (!row) return false
              try {
                return await makeRuntimeStore(
                  installation,
                  {
                    threadId: plan.threadId,
                    generation: plan.generation,
                    fence: Number(row.fence),
                  },
                  () => new Date().toISOString(),
                ).finalizeTemporary(plan)
              } catch (error) {
                if (error instanceof Error && "code" in error && error.code === "stale_fence")
                  return false
                throw error
              }
            }),
          readJournal: ({ threadId, generation, runId, afterSeq, limit }) =>
            active(async () => {
              if (
                !Number.isSafeInteger(afterSeq) ||
                afterSeq < 0 ||
                !Number.isSafeInteger(limit) ||
                limit < 1
              )
                throw new RangeError("Invalid journal range")
              const { rows } = await context.pool.query<{
                payload: string | null
                cursor: string | null
              }>(
                `SELECT j.payload,s.payload::jsonb#>>'{protectedMetadata,compactedThroughSeq}' AS cursor
                   FROM ${name("retained_runs")} r JOIN ${name("retained_subjects")} s USING(thread_id,generation)
                   LEFT JOIN ${name("journal")} j
                   ON j.thread_id=r.thread_id AND j.generation=r.generation AND j.owner_run_id=r.id AND j.seq>$4
                   WHERE r.id=$1 AND r.thread_id=$2 AND r.generation=$3
                     AND r.retained_until>$6 AND ${runtimeFields("r.payload")}->>'expired' IS NULL ORDER BY j.seq LIMIT $5`,
                [runId, threadId, generation, afterSeq, limit, new Date().toISOString()],
              )
              if (!rows.length) return undefined
              if (Number(rows[0]?.cursor ?? 0) > afterSeq) return null
              const events = rows.flatMap((row) =>
                row.payload === null ? [] : [JSON.parse(row.payload)],
              )
              const cutoff = Date.now() - REPLAY_WINDOW_MS
              return events.some(
                (event) => (event.recordedAt ?? event.event.params.timestamp) <= cutoff,
              )
                ? null
                : events
            }),
          readRun: (id) =>
            active(async () => {
              const rows = await context.pool.query<Parameters<typeof retainedRun>[0]>(
                `SELECT r.*,s.payload AS subject FROM ${name("retained_runs")} r JOIN ${name("retained_subjects")} s USING(thread_id,generation) WHERE r.id=$1 AND r.retained_until>$2 AND ${runtimeFields("r.payload")}->>'expired' IS NULL`,
                [id, new Date().toISOString()],
              )
              return rows.rows[0] ? retainedRun(rows.rows[0]) : undefined
            }),
          deleteRun: ({ threadId, generation, runId }) =>
            active(
              () =>
                withTransaction(context.pool, async (client) => {
                  const target = [runId, threadId, generation]
                  const result = await client.query<{ payload: string }>(
                    `SELECT payload FROM ${name("retained_runs")} WHERE id=$1 AND thread_id=$2 AND generation=$3
                     AND retained_until>$4 AND ${runtimeFields("payload")}->>'expired' IS NULL FOR UPDATE`,
                    [...target, new Date().toISOString()],
                  )
                  const row = result.rows[0]
                  if (!row) return false
                  // Explicit deletion hides discovery. Keep the settlement
                  // clock so delayed cleanup cannot extend receipt retention.
                  const marker = { ...expiredRunMarker(JSON.parse(row.payload)), deleted: true }
                  await client.query(
                    `UPDATE ${name("retained_runs")} SET payload=$4 WHERE id=$1 AND thread_id=$2 AND generation=$3`,
                    [...target, JSON.stringify(marker)],
                  )
                  await client.query(
                    `DELETE FROM ${name("journal")} WHERE owner_run_id=$1 AND thread_id=$2 AND generation=$3`,
                    target,
                  )
                  return true
                }),
              threadId,
            ),
          listRuns: () =>
            active(async () => {
              const rows = await context.pool.query<Parameters<typeof retainedRun>[0]>(
                `SELECT r.*,s.payload AS subject FROM ${name("retained_runs")} r JOIN ${name("retained_subjects")} s USING(thread_id,generation) WHERE r.retained_until>$1 AND ${runtimeFields("r.payload")}->>'expired' IS NULL ORDER BY r.id`,
                [new Date().toISOString()],
              )
              return rows.rows.map(retainedRun)
            }),
          readOperation: (query) =>
            active(async () => {
              const rows = await context.pool.query<{
                receipt: string
                subject: string
                run: string | null
                retained_until: string | null
                retained_at: string
                unresolved: boolean
                run_authority: RuntimeRunAuthorityFacts | null
              }>(
                `SELECT r.payload AS receipt,s.payload AS subject,u.payload AS run,u.retained_until,s.retained_at,${unresolvedTemporary(name)} AS unresolved,${canonicalRunAuthority} AS run_authority FROM ${name("receipts")} r JOIN ${name("retained_subjects")} s USING(thread_id,generation) LEFT JOIN ${name("retained_runs")} u ON u.id=(r.payload::jsonb)->'receipt'->>'runId' AND u.thread_id=r.thread_id AND u.generation=r.generation WHERE r.id=$1 AND r.thread_id=$2 AND r.generation=$3`,
                [query.receiptId, query.threadId, query.generation],
              )
              const row = rows.rows[0]
              return row
                ? {
                    scope: { threadId: query.threadId, generation: query.generation },
                    subject: JSON.parse(row.subject),
                    ...retainedOperationPayload(
                      JSON.parse(row.receipt),
                      row.run ? JSON.parse(row.run) : undefined,
                      row.retained_at,
                      row.retained_until,
                      row.unresolved,
                      new Date().toISOString(),
                    ),
                    runAuthority: row.run_authority,
                  }
                : undefined
            }),
        },
        execution: {
          controlProgress: (scope, id, runId) =>
            active(async () => {
              const rows = await context.pool.query<{
                control: string
                run: string
                thread: string | null
              }>(
                `SELECT i.payload AS control,r.payload AS run,t.payload AS thread FROM ${name("inbox")} i JOIN ${name("runs")} r ON r.id=i.owner_run_id LEFT JOIN ${name("threads")} t ON t.thread_id=i.thread_id AND t.generation=i.generation WHERE i.id=$1 AND i.thread_id=$2 AND i.generation=$3`,
                [id, scope.threadId, scope.generation],
              )
              const row = rows.rows[0]
              if (!row) {
                const retained = await context.pool.query<{ payload: string }>(
                  `SELECT payload FROM ${name("retained_runs")} WHERE id=$1 AND thread_id=$2 AND generation=$3`,
                  [runId, scope.threadId, scope.generation],
                )
                if (!retained.rows[0]) return "uncertain"
                const proof = JSON.parse(retained.rows[0].payload)
                if (proof.ownershipLoss || proof.metadata.reason === "execution_lost")
                  return "execution_lost"
                return proof.unwoundAt ? "completed" : "uncertain"
              }
              const c = JSON.parse(row.control),
                r = JSON.parse(row.run),
                t = row.thread ? JSON.parse(row.thread) : undefined
              if (c.runId !== runId) return "uncertain"
              return r.ownershipLoss || r.metadata.reason === "execution_lost"
                ? "execution_lost"
                : c.status === "accepted" ||
                    (!!r.metadata.startedAt &&
                      !r.unwoundAt &&
                      r.metadata.reason !== "execution_lost") ||
                    (t?.currentRunId === c.runId && t.cleanupIntent?.onCompletion === "delete")
                  ? "pending"
                  : "completed"
            }),
          listCandidates: () =>
            active(async () => {
              const result = await context.pool.query<{ thread_id: string }>(
                `SELECT DISTINCT t.thread_id FROM ${name("threads")} t JOIN ${name("scopes")} s USING(thread_id,generation) JOIN ${name("runs")} r ON r.id=t.current_run_id WHERE s.deleted=0 AND (s.execution_owner IS NOT NULL OR ${runtimeFields("r.payload")}#>>'{metadata,phase}'!='settled') ORDER BY t.thread_id`,
              )
              return result.rows.map((row) => row.thread_id)
            }),
          claim: (id, ownerId, callback) =>
            active(async () => {
              const result = await context.pool.query<{ generation: string; fence: string }>(
                `SELECT generation,fence FROM ${name("scopes")} WHERE thread_id=$1 AND deleted=0`,
                [id],
              )
              const row = result.rows[0]
              if (!row) return undefined
              return makeRuntimeStore(
                installation,
                { threadId: id, generation: row.generation, fence: Number(row.fence) },
                () => new Date().toISOString(),
              ).claimExecution(ownerId, callback)
            }),
        },
        readThread: (id) => active(() => readThread(id)),
        listThreads: () =>
          active(async () => {
            const rows = await context.pool.query<{ payload: string }>(
              `SELECT t.payload FROM ${name("threads")} t JOIN ${name("scopes")} s USING(thread_id,generation) WHERE s.deleted=0 ORDER BY t.thread_id`,
            )
            return rows.rows.map((row) => JSON.parse(row.payload))
          }),
        searchOperations: (query) =>
          active(async () => {
            const values = [query.scopeKey, query.submissionId, query.submissionKind]
            const conditions = [
              "((r.payload::jsonb)->'operation'->>'scopeKey')=$1",
              "((r.payload::jsonb)->'receipt'->>'submissionId')=$2",
              "((r.payload::jsonb)->'receipt'->>'submissionKind')=$3",
            ]
            for (const key of ["operationThreadId", "targetRunId", "method"] as const) {
              const value = query[key]
              if (value !== undefined) {
                values.push(value)
                conditions.push(`((r.payload::jsonb)->'operation'->>'${key}')=$${values.length}`)
              }
            }
            const rows = await context.pool.query<{
              id: string
              thread_id: string
              generation: string
              fence: string
              thread: string | null
              agent_id: string | null
              provenance: Record<string, unknown> | null
              retained_subject: string | null
              operation_authority: RuntimeOperationAuthorityFacts
            }>(
              `SELECT r.id,r.thread_id,r.generation,s.fence,t.payload AS thread,a.payload AS retained_subject,json_build_object('runId',(r.payload::jsonb)->'receipt'->>'runId','turnId',(r.payload::jsonb)->'receipt'->>'turnId','method',(r.payload::jsonb)->'operation'->'method','operationThreadId',(r.payload::jsonb)->'operation'->'operationThreadId','targetRunId',(r.payload::jsonb)->'operation'->'targetRunId','permissionAgents',(r.payload::jsonb)->'operation'->'resolved'->'permissionAgents','namespace',(r.payload::jsonb)->'operation'->'resolved'->'namespace','namespaceGeneration',(r.payload::jsonb)->'operation'->'resolved'->'namespaceGeneration','injectionAgent',(r.payload::jsonb)->'operation'->'resolved'->'injectionAgent','runAuthority',${canonicalRunAuthority}) AS operation_authority,(r.payload::jsonb)->'operation'->'resolved'->>'agent_id' AS agent_id,(r.payload::jsonb)->'operation'->'provenance' AS provenance FROM ${name("receipts")} r JOIN ${name("scopes")} s USING(thread_id,generation) LEFT JOIN ${name("threads")} t USING(thread_id,generation) LEFT JOIN ${name("retained_subjects")} a USING(thread_id,generation) WHERE ${conditions.join(" AND ")} ORDER BY r.id`,
              values,
            )
            return rows.rows.map((row) => ({
              receiptId: row.id,
              operationAuthority: row.operation_authority,
              ...(row.agent_id ? { agentId: row.agent_id } : {}),
              ...(row.provenance ? { provenance: row.provenance } : {}),
              scope: {
                threadId: row.thread_id,
                generation: row.generation,
                fence: Number(row.fence),
              },
              thread: row.thread ? JSON.parse(row.thread) : undefined,
              ...(row.retained_subject
                ? { retainedSubject: JSON.parse(row.retained_subject) }
                : {}),
            }))
          }),
        openThread: (id, create, expectedGeneration) =>
          active(async () => {
            if (expectedGeneration !== undefined && create) return undefined
            const scope = await withTransaction(context.pool, async (client) => {
              await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
                `b4:runtime:bind:${installation.installationId}:${id}`,
              ])
              const rows = await client.query<{
                thread_id: string
                generation: string
                fence: string
                execution_owner: string | null
                live: boolean
              }>(
                `SELECT thread_id,generation,fence,execution_owner,lease_expires_at>clock_timestamp() AS live FROM ${name("scopes")} WHERE thread_id=$1 AND deleted=0 FOR UPDATE`,
                [id],
              )
              const existing = rows.rows[0]
              if (expectedGeneration !== undefined && existing?.generation !== expectedGeneration)
                return undefined
              if (existing) {
                const binding = Object.freeze({
                  threadId: existing.thread_id,
                  generation: existing.generation,
                  fence: Number(existing.fence),
                })
                assertRuntimeWriteEntry(installation, binding)
                if (!existing.live) {
                  if (existing.execution_owner)
                    throw diagnostic(
                      "storage_unavailable",
                      "Expired execution ownership awaits durable reconciliation",
                    )
                  return { ...existing, renewIdle: true as const }
                }
                return {
                  ...existing,
                  store: makeRuntimeStore(installation, binding, () => new Date().toISOString()),
                }
              }
              if (!create) return undefined
              const generation = randomUUID()
              const selected = Object.freeze({ threadId: id, generation, fence: 1 })
              assertRuntimeWriteEntry(installation, selected)
              await client.query(
                `INSERT INTO ${name("scopes")}(thread_id,generation,fence,lease_expires_at) VALUES ($1,$2,1,clock_timestamp()+interval '60 seconds')`,
                [id, generation],
              )
              return {
                store: makeRuntimeStore(installation, selected, () => new Date().toISOString()),
              }
            })
            if (!scope) return undefined
            if ("renewIdle" in scope && scope.renewIdle) {
              // Do not hold the binding transaction/row lock while waiting on
              // inspection unwind. The existing fenced transition owns scope
              // exclusion and rechecks generation/fence/unowned/expired facts.
              try {
                return await makeRuntimeStore(
                  installation,
                  {
                    threadId: scope.thread_id,
                    generation: scope.generation,
                    fence: Number(scope.fence),
                  },
                  () => new Date().toISOString(),
                ).renewIdleScope()
              } catch (error) {
                if (error instanceof Error && "code" in error && error.code === "stale_fence") {
                  if (expectedGeneration !== undefined) {
                    const current = await context.pool.query<{ generation: string }>(
                      `SELECT generation FROM ${name("scopes")} WHERE thread_id=$1 AND deleted=0`,
                      [id],
                    )
                    if (current.rows[0]?.generation !== expectedGeneration) return undefined
                  }
                  throw diagnostic(
                    "storage_unavailable",
                    "Runtime scope changed during idle renewal; retry",
                  )
                }
                throw error
              }
            }
            // Selection, validation and handle construction share the row lock.
            // Only the pool and immutable binding survive COMMIT, never client.
            return "store" in scope ? scope.store : undefined
          }, id),
      })
    } catch (error) {
      await installation.close()
      throw error
    }
  }
}
