import type {
  Run,
  RuntimeRetainedSubject,
  RuntimeRunAuthorityFacts,
  RuntimeRunRecord,
  RuntimeThreadRecord,
  RuntimeTransaction,
} from "@b4run/sdk/agent-protocol"
import { retainJournalAuthority } from "../../runtime/journal-authority.js"
import {
  exactRunPermissionAgents,
  knownRunPermissionAgents,
  runAuthorityFacts,
  subject,
  validateRetainedPermissionMap,
} from "../../runtime/operation-ledger.js"
import { staleOwnership } from "../../runtime/ownership.js"
import { authorizeInheritedAgents } from "../../runtime/state.js"
import { runtimeStorageRegistration } from "../../runtime/storage-host.js"
import { makeProtocolThreadGate } from "../thread-gate.js"
import { ProtocolError } from "./errors.js"
import { assertRequestGeneration } from "./request-generation.js"
import type { ProtocolRunService } from "./routes-runs.js"

type RunOperation =
  | "run.get"
  | "run.wait"
  | "run.stream"
  | "run.delete"
  | "run.rollback"
  | "input.respond"
  | "input.inject"

export function publicRun(row: RuntimeRunRecord): Run {
  const { lookup: _lookup, ...metadata } = row.metadata
  return { ...row.run, metadata: { ...row.run.metadata, b4: metadata } }
}

interface RunAccess {
  readonly row: RuntimeRunRecord
  readonly live?: {
    readonly tx: RuntimeTransaction
    readonly thread: RuntimeThreadRecord
  }
}

/** Discovery contains authority facts only. Recheck those facts on the actual
 * generation and payload before disclosing any Run, result or journal frame.
 * Never retry a mutation after an ambiguous commit. */
export async function withRun<T>(
  service: Pick<ProtocolRunService, "storage" | "policy" | "deploymentId" | "authorizeAgent">,
  request: Request,
  runId: string,
  operation: RunOperation,
  read: (access: RunAccess) => T | Promise<T>,
): Promise<T> {
  const backend = runtimeStorageRegistration(service.storage)
  const gate = makeProtocolThreadGate(service.policy, request, service)
  const destructive = operation === "run.delete" || operation === "run.rollback"
  if (!backend.findRun) throw new ProtocolError("not_supported")
  // A waiting observer can lose three successive live bindings to execution
  // claim, release, then temporary cleanup. Allow a final discovery of the
  // independent Run. Never replay a destructive callback on a new fence.
  const attempts = destructive ? 3 : 4
  let originalScope: { threadId: string; generation: string } | undefined
  for (let attempt = 0; attempt < attempts; attempt++) {
    request.signal.throwIfAborted()
    const candidate = await backend.findRun(runId)
    if (!candidate) throw new ProtocolError("not_found")
    originalScope ??= candidate.scope
    if (
      candidate.scope.threadId !== originalScope.threadId ||
      candidate.scope.generation !== originalScope.generation
    )
      throw new ProtocolError("not_found")
    assertRequestGeneration(request, candidate.scope)
    const { threadId, generation } = candidate.scope
    const authorize = async (
      value: RuntimeRetainedSubject,
      facts: RuntimeRunAuthorityFacts,
      agentId: string,
    ) => {
      if (value.thread.thread_id !== threadId || agentId !== candidate.agentId)
        throw new ProtocolError("not_found")
      const allowed = await gate({
        action: destructive
          ? "delete"
          : operation === "input.respond" || operation === "input.inject"
            ? "update"
            : "read",
        operation,
        resuming: operation === "input.respond",
        threadId,
        ...subject(value),
      })
      if (!allowed.ok) throw new ProtocolError("not_found")
      await service.authorizeAgent(request, agentId)
      await authorizeInheritedAgents(value, (agent) => service.authorizeAgent(request, agent))
      for (const child of knownRunPermissionAgents(facts))
        await service.authorizeAgent(request, child)
      const agents = exactRunPermissionAgents(threadId, runId, facts)
      if (candidate.location === "retained")
        validateRetainedPermissionMap(threadId, runId, agents, value)
    }
    await authorize(candidate.subject, candidate.authority, candidate.agentId)
    if (candidate.location === "retained") {
      // Only a fully authorized discovery cut can disclose a pruned result.
      if (candidate.expired) throw new ProtocolError("result_expired")
      const retained = await backend.temporary?.readRun(runId)
      // Cleanup or the deadline may have won while policy was running.
      if (!retained && attempt + 1 < attempts) continue
      if (
        !retained ||
        retained.record.deleted ||
        retained.scope.threadId !== threadId ||
        retained.scope.generation !== generation ||
        retained.record.metadata.generation !== generation ||
        retained.record.run.run_id !== runId ||
        retained.record.run.thread_id !== threadId ||
        !retained.record.run.agent_id
      )
        throw new ProtocolError("not_found")
      const row = retained.record
      await authorize(
        retained.subject,
        {
          ...candidate.authority,
          turnId: row.metadata.turnId,
          previousRunId: row.metadata.previousRunId ?? null,
        },
        retained.record.run.agent_id,
      )
      if (Date.parse(retained.retainedUntil) <= Date.now())
        throw new ProtocolError("result_expired")
      return read({ row })
    }
    try {
      const store = await backend.openThread(threadId, false, generation)
      // Temporary cleanup can move the payload while we authorize discovery.
      if (!store) continue
      return await store.transaction(async (tx) => {
        const thread = await tx.thread.get()
        const row = await tx.runs.get(runId)
        if (
          !thread ||
          thread.generation !== generation ||
          !row?.run.agent_id ||
          row.deleted ||
          row.run.run_id !== runId ||
          row.run.thread_id !== threadId ||
          row.metadata.generation !== generation
        )
          throw new ProtocolError("not_found")
        await authorize(
          thread,
          runAuthorityFacts(
            row,
            await tx.receipts.list(),
            await tx.nativeNamespaces.list(),
            await tx.protectedSources.list(),
          ),
          row.run.agent_id,
        )
        return read({ row, live: { tx, thread } })
      })
    } catch (error) {
      if (!staleOwnership(error)) throw error
      if (destructive) break
    }
  }
  throw new ProtocolError("storage_unavailable")
}

export async function deleteRun(service: ProtocolRunService, request: Request, runId: string) {
  await withRun(service, request, runId, "run.delete", async ({ row, live }) => {
    if (
      row.metadata.phase !== "settled" ||
      row.metadata.continuation === "waiting" ||
      !row.unwoundAt
    )
      throw new ProtocolError("thread_busy")
    if (!live) {
      const temporary = runtimeStorageRegistration(service.storage).temporary
      if (!temporary?.deleteRun) throw new ProtocolError("not_supported")
      const threadId = row.run.thread_id
      if (
        !threadId ||
        !(await temporary.deleteRun({ threadId, generation: row.metadata.generation, runId }))
      )
        throw new ProtocolError("not_found")
      return
    }
    const { thread, tx } = live
    if (
      (await tx.executionOwner()) ||
      (await tx.maintenance.list()).some((job) => job.status !== "complete") ||
      (await tx.inbox.list()).some((entry) => entry.runId === runId && entry.status === "accepted")
    )
      throw new ProtocolError("thread_busy")
    const current = thread.currentRunId === runId
    if (current && thread.cleanupIntent?.onCompletion === "delete")
      throw new ProtocolError("thread_busy")
    await tx.thread.put({
      ...thread,
      protectedMetadata: await retainJournalAuthority(tx, thread, row),
      currentRunId: current && !thread.headCheckpointId ? null : thread.currentRunId,
      revision: thread.revision + 1,
    })
    if (
      (current && thread.headCheckpointId) ||
      (await tx.checkpoints.list()).some((cp) => cp.ownerRunId === runId)
    ) {
      // A checkpoint retains its private, generation-scoped authority after
      // its owning Run has disappeared from every public lookup.
      const { run_id, agent_id, thread_id, created_at, updated_at, status } = row.run
      await tx.runs.put({
        deleted: true,
        metadata: row.metadata,
        namespace: row.namespace,
        run: {
          run_id,
          ...(agent_id ? { agent_id } : {}),
          ...(thread_id ? { thread_id } : {}),
          created_at,
          updated_at,
          status,
          metadata: {},
        },
        result: null,
        preRunCheckpointId: row.preRunCheckpointId,
        unwoundAt: row.unwoundAt,
      })
    } else await tx.runs.delete(runId)
  })
}
