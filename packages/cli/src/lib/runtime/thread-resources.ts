import { THREAD_ACCESS_METADATA_KEY, type ThreadOperation } from "@b4run/sdk"
import type {
  B4ThreadCreate,
  B4ThreadHistoryQuery,
  B4ThreadPatch,
  RuntimeSnapshot,
  RuntimeThreadRecord,
  RuntimeTransaction,
  Thread,
  ThreadSearchRequest,
  ThreadState,
} from "@b4run/sdk/agent-protocol"
import { requestPrincipal } from "../dev/auth.js"
import { ProtocolError } from "../dev/protocol/errors.js"
import { parsePublicMessages } from "../dev/protocol/messages.js"
import { matchesLiteralFilters } from "../dev/protocol/metadata.js"
import { assertRequestGeneration } from "../dev/protocol/request-generation.js"
import { safeProtocolCatalogCode } from "../dev/server-errors.js"
import { authorizeProtocolCopy, type GateSpec, makeProtocolThreadGate } from "../dev/thread-gate.js"
import { stripReservedThreadMetadata } from "../dev/thread-metadata.js"
import { stagedWorkspaceField } from "../dev/thread-workspace-http.js"
import type { AdmissionServiceOptions } from "./admission.js"
import {
  exactRunPermissionAgents,
  indexRunAuthorityFacts,
  knownRunPermissionAgents,
  runAuthorityFacts,
  subject,
} from "./operation-ledger.js"
import { checkProtocolOutput } from "./protocol-limits.js"
import type { SandboxManager } from "./sandbox-manager.js"
import {
  appendState,
  authorizeInheritedAgents,
  checkpointAgentId,
  copiedActivity,
  hasProtectedTask,
  patchState,
  publicRevision,
  requireSafeMessages,
} from "./state.js"
import { runtimeAdmissionOpen, runtimeStorageRegistration } from "./storage-host.js"
import {
  activities,
  ancestry,
  checkJournalOutputs,
  projectThread,
  projectThreadHistory,
} from "./thread-projection.js"
import { webhookInFlight } from "./webhooks.js"
import { STAGED_CREATES_MAX_IN_FLIGHT } from "./workspace-protocol.js"

export type ProtocolThreadOptions = Pick<
  AdmissionServiceOptions,
  "storage" | "deploymentId" | "policy" | "authorizeAgent" | "protocolLimits"
> & {
  readonly supportsStateTransfer?: AdmissionServiceOptions["supportsStateTransfer"]
  readonly isInspecting?: AdmissionServiceOptions["isInspecting"]
  readonly ensureAvailable?: AdmissionServiceOptions["ensureAvailable"]
  readonly sandboxManager?: SandboxManager
  readonly historyKey?: CryptoKey
  readonly catalog?: AdmissionServiceOptions["catalog"]
  readonly stateFields?: (
    agentId: string,
  ) => Promise<readonly import("@b4run/core").ResolvedStateField[]>
  readonly onDeleted?: () => void
  readonly deleteThread?: (tx: RuntimeTransaction, snapshot: RuntimeSnapshot) => Promise<void>
}

export interface ProtocolThreadService {
  create(request: Request, body: B4ThreadCreate): Promise<Thread>
  get(request: Request, id: string): Promise<Thread>
  search(request: Request, body: ThreadSearchRequest): Promise<readonly Thread[]>
  history(
    request: Request,
    id: string,
    query: B4ThreadHistoryQuery,
  ): Promise<readonly ThreadState[]>
  patch(request: Request, id: string, body: B4ThreadPatch): Promise<Thread>
  copy(request: Request, id: string): Promise<Thread>
  delete(request: Request, id: string): Promise<void>
}

type Cut = RuntimeSnapshot & { readonly thread: RuntimeThreadRecord }
type Read<T> = (tx: RuntimeTransaction, snapshot: Cut) => Promise<T>

function absent(): never {
  throw new ProtocolError("not_found", { resource: "thread" })
}

/** All contributors are protected, including previous turns, paused children,
 * and permission/injection targets. Never take an Agent ID from annotations. */
async function authorizedCut(
  options: ProtocolThreadOptions,
  request: Request,
  tx: RuntimeTransaction,
  contributors = new Set<string>(),
): Promise<Cut> {
  const snapshot = await tx.snapshot()
  const row = snapshot.thread
  if (!row) absent()
  const namespaces = await tx.nativeNamespaces.list()
  const sources = await tx.protectedSources.list()

  const authorize = async (agent: string) => {
    if (contributors.has(agent)) return
    try {
      await options.authorizeAgent(request, agent)
    } catch (error) {
      if (safeProtocolCatalogCode(error) === "not_found") absent()
      throw error
    }
    contributors.add(agent)
  }
  await authorizeInheritedAgents(row, authorize)
  for (const cp of snapshot.checkpoints) {
    if (cp.projection?.agentId) await authorize(cp.projection.agentId)
  }
  const origin = subject(row).provenance?.agentId
  if (origin) await authorize(origin)
  for (const pending of snapshot.pending) {
    if (pending.proposal) await authorize(pending.proposal.agentId)
  }
  // Streaming repeats this authorization on every pull. Group rows only
  // within this snapshot, after the first Run passes its Agent check.
  let indexed: ReturnType<typeof indexRunAuthorityFacts> | undefined
  for (const run of snapshot.runs) {
    if (
      !run.run.agent_id ||
      run.metadata.generation !== tx.scope.generation ||
      run.run.thread_id !== tx.scope.threadId
    )
      throw new ProtocolError("storage_unavailable")
    await authorize(run.run.agent_id)
    if (snapshot.runs.length > 1) {
      indexed ??= indexRunAuthorityFacts(snapshot.receipts, namespaces, sources)
    }
    const authority = indexed
      ? indexed(run)
      : runAuthorityFacts(run, snapshot.receipts, namespaces, sources)
    for (const agent of knownRunPermissionAgents(authority)) await authorize(agent)
    exactRunPermissionAgents(tx.scope.threadId, run.run.run_id, authority)
  }
  return { ...snapshot, thread: row }
}

/** Gate before binding and recheck the same generation under the lock. The
 * read callback cannot observe a successor generation or mix commit cuts. */
async function withThread<T>(
  options: ProtocolThreadOptions,
  request: Request,
  threadId: string,
  spec: Pick<GateSpec, "action" | "operation" | "requestedMetadata">,
  callback: Read<T>,
  candidate?: RuntimeThreadRecord,
): Promise<T> {
  const backend = runtimeStorageRegistration(options.storage)
  const gate = makeProtocolThreadGate(options.policy, request, options)
  const current = candidate ?? (await backend.readThread(threadId))
  if (!(await gate({ ...spec, threadId, ...subject(current) })).ok || !current) absent()
  const store = await backend.openThread(threadId, false, current.generation)
  if (!store) absent()
  return store.transaction(async (tx) => {
    assertRequestGeneration(request, tx.scope)
    const row = await tx.thread.get()
    if (
      !row ||
      row.generation !== current.generation ||
      !(await gate({ ...spec, threadId, ...subject(row) })).ok
    )
      absent()
    return callback(tx, await authorizedCut(options, request, tx))
  })
}

export function createProtocolThreadReader(options: ProtocolThreadOptions) {
  return <T>(
    request: Request,
    threadId: string,
    operation: ThreadOperation,
    read: Read<T>,
  ): Promise<T> => withThread(options, request, threadId, { action: "read", operation }, read)
}

async function checkIdle(tx: RuntimeTransaction, snapshot: Cut): Promise<void> {
  if (
    snapshot.thread.thread.status === "busy" ||
    snapshot.maintenance.some((job) => job.status !== "complete") ||
    (await tx.executionOwner()) !== null
  )
    throw new ProtocolError("thread_busy")
}

export { checkpointAgentId } from "./state.js"

interface ForkSelection {
  readonly checkpointId: string
  readonly namespace: readonly string[]
  readonly generation: string
  readonly revision: number
  readonly destinationThreadId: string
}

/** The two decisions are repeated under the storage lock. No prepared row,
 * transferred authority or Run is visible before the destination commits. */
export async function copyProtocolThread<T>(
  options: ProtocolThreadOptions,
  request: Request,
  id: string,
  fork: ForkSelection | undefined,
  afterCopy: (destination: RuntimeTransaction) => Promise<T>,
): Promise<T> {
  const backend = runtimeStorageRegistration(options.storage)
  const source = await backend.readThread(id)
  const destinationId = fork?.destinationThreadId ?? crypto.randomUUID()
  const gate = makeProtocolThreadGate(options.policy, request, options)
  const authorize = async (row: RuntimeThreadRecord | undefined) =>
    authorizeProtocolCopy({
      gate,
      source: { threadId: id, ...subject(row) },
      destination: { threadId: destinationId },
      fork: !!fork,
    })
  await authorize(source)
  if (!source) absent()
  await options.ensureAvailable?.(destinationId, request)
  if (fork && fork.generation !== source.generation) throw new ProtocolError("stale_generation")
  const store = await backend.openThread(id, false, source.generation)
  if (!store) absent()
  if (!store.copyThread)
    throw new ProtocolError("not_supported", { feature: fork ? "fork" : "copy" })
  try {
    return await store.copyThread(destinationId, async (tx, destination) => {
      const current = await tx.thread.get()
      if (!current) absent()
      const decision = await authorize(current)
      const agents = new Set<string>()
      const cut = await authorizedCut(options, request, tx, agents)
      await checkIdle(tx, cut)
      if (!runtimeAdmissionOpen(options.storage)) throw new ProtocolError("storage_unavailable")
      if (fork && (fork.generation !== cut.scope.generation || fork.revision !== cut.revision))
        throw new ProtocolError("stale_generation")
      if (fork?.namespace.length) throw new ProtocolError("not_supported", { feature: "fork" })
      if (current.pausedGeneration || current.protectedMetadata.workspace)
        throw new ProtocolError("not_supported", { feature: fork ? "fork" : "copy" })
      const head = fork?.checkpointId ?? current.headCheckpointId
      const agentId = head ? checkpointAgentId(cut, head, []) : undefined
      const chain = head ? ancestry(cut, head) : []
      if (options.supportsStateTransfer) {
        const agents = new Set(
          chain.map((cp) => checkpointAgentId(cut, cp.state.checkpoint.checkpoint_id, [])),
        )
        for (const agent of agents)
          if (!(await options.supportsStateTransfer(agent)))
            throw new ProtocolError("not_supported", { feature: fork ? "fork" : "copy" })
      }
      if (chain[0] && hasProtectedTask(chain[0]))
        throw new ProtocolError("not_supported", { feature: fork ? "fork" : "copy" })
      const facts = await activities(tx, cut, chain)
      const attached = new Set<string>()
      const records = chain.map((cp) => {
        const origin = cp.ownerRunId ?? cp.projection?.originRunId
        const rows =
          cp.ownerRunId && !attached.has(cp.ownerRunId)
            ? facts.filter((item) => item.runId === cp.ownerRunId)
            : (cp.projection?.activity ?? [])
        if (cp.ownerRunId) attached.add(cp.ownerRunId)
        return { cp, origin, activity: copiedActivity(rows, origin) }
      })
      let parent: string | null = null
      let step = 0
      let throughSeq = 0
      for (const { cp, origin, activity } of records.reverse()) {
        const checkpointId = cp.state.checkpoint.checkpoint_id
        const remapped = crypto.randomUUID()
        const copied = publicRevision(
          remapped,
          parent,
          {
            values: cp.state.values,
            ...(cp.state.messages ? { messages: parsePublicMessages(cp.state.messages) } : {}),
          },
          {
            agentId: checkpointAgentId(cut, checkpointId, []),
            sourceThreadId: cp.projection?.sourceThreadId ?? id,
            sourceCheckpointId: cp.projection?.sourceCheckpointId ?? checkpointId,
            ...(origin ? { originRunId: origin } : {}),
            ...(hasProtectedTask(cp) ? { unresolvedTask: true } : {}),
            activity,
          },
        )
        throughSeq = await appendState(destination, copied, "fork", ++step)
        parent = remapped
      }
      const selected = chain[0]?.state ?? current.thread
      const messages = parsePublicMessages(selected.messages ?? [])
      requireSafeMessages(messages)
      const principal = requestPrincipal(request)
      const timestamp = new Date().toISOString()
      const original = subject(current).provenance
      const copied: RuntimeThreadRecord = {
        thread: {
          thread_id: destinationId,
          created_at: timestamp,
          updated_at: timestamp,
          status: "idle",
          metadata: {
            ...stripReservedThreadMetadata(current.thread.metadata),
            ...(decision.stamp ? { [THREAD_ACCESS_METADATA_KEY]: decision.stamp } : {}),
          },
          ...(selected.values ? { values: selected.values } : {}),
          ...(selected.messages ? { messages } : {}),
        },
        generation: destination.scope.generation,
        revision: 1,
        currentRunId: null,
        headCheckpointId: parent,
        pausedGeneration: null,
        protectedMetadata: {
          inheritedAgents: [...agents].sort(),
          stateHead: parent,
          provenance: {
            ...original,
            deploymentId: options.deploymentId,
            ...(principal ? { principalId: principal.id } : {}),
            sourceThreadId: original?.sourceThreadId ?? id,
            ...(head ? { sourceCheckpointId: original?.sourceCheckpointId ?? head } : {}),
            ...(agentId ? { agentId } : {}),
          },
        },
      }
      await destination.thread.put(copied)
      if (
        !(
          await gate({
            action: "update",
            operation: fork ? "state.fork.destination" : "thread.copy.destination",
            threadId: destinationId,
            ...subject(copied),
          })
        ).ok
      )
        absent()
      // Both copy and fork start a fresh journal. Fork admission adds its own
      // events only after these transferred checkpoints.
      await checkJournalOutputs(destination, 1, throughSeq, options.protocolLimits?.eventBytes)
      return afterCopy(destination)
    })
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "thread_exists")
      throw new ProtocolError("thread_exists")
    throw error
  }
}

export function createProtocolThreadService(options: ProtocolThreadOptions): ProtocolThreadService {
  const backend = runtimeStorageRegistration(options.storage)
  let staging = 0
  const manager = options.sandboxManager
  const read = createProtocolThreadReader(options)
  function checkOpen() {
    if (!runtimeAdmissionOpen(options.storage)) throw new ProtocolError("storage_unavailable")
  }
  return {
    async create(request, body) {
      const id = body.thread_id ?? crypto.randomUUID()
      const gate = makeProtocolThreadGate(options.policy, request, options)
      const existing = await backend.readThread(id)
      const duplicate: Read<Thread> = async (tx, cut) => {
        if (body.if_exists !== "do_nothing") throw new ProtocolError("thread_exists")
        return projectThread(tx, cut, options)
      }
      if (existing) {
        return withThread(
          options,
          request,
          id,
          {
            action: "read",
            operation: "thread.create",
          },
          duplicate,
          existing,
        )
      }
      checkOpen()
      await options.ensureAvailable?.(id, request)
      const staged = body.workspace === undefined ? undefined : stagedWorkspaceField(body.workspace)
      if (staged && !staged.ok) throw new ProtocolError("invalid_request")
      const reference = staged?.reference
      const metadata = body.metadata ?? {}
      const create = await gate({
        action: "create",
        operation: "thread.create",
        threadId: id,
        requestedMetadata: structuredClone(metadata),
        ...(reference
          ? {
              requestedWorkspace: {
                ...reference,
                uploadedBy: manager?.workspaceProtocol.staged
                  ? manager.stagedUploaders(reference.sourceDigest)
                  : [],
              },
            }
          : {}),
      })
      if (!create.ok) absent()
      if (reference && !manager?.workspaceProtocol.staged) throw new ProtocolError("not_supported")
      if (reference && staging >= STAGED_CREATES_MAX_IN_FLIGHT)
        throw new ProtocolError("capacity_exceeded", { retryAfter: 1 })
      if (reference) staging++
      let attached: string | undefined
      try {
        const checked = reference && manager?.checkStagedWorkspace(reference)
        if (checked && !checked.ok) throw new ProtocolError(checked.code)
        const store = await backend.openThread(id, true)
        if (!store) throw new ProtocolError("storage_unavailable")
        return await store.transaction(async (tx) => {
          const winner = await tx.thread.get()
          if (winner) {
            if (
              !(
                await gate({
                  action: "read",
                  operation: "thread.create",
                  threadId: id,
                  ...subject(winner),
                })
              ).ok
            )
              absent()
            return duplicate(tx, await authorizedCut(options, request, tx))
          }
          await options.ensureAvailable?.(id, request)
          checkOpen()
          const now = new Date().toISOString()
          const principal = requestPrincipal(request)
          const row: RuntimeThreadRecord = {
            thread: {
              thread_id: id,
              created_at: now,
              updated_at: now,
              status: "idle",
              metadata: {
                ...metadata,
                ...(create.stamp ? { [THREAD_ACCESS_METADATA_KEY]: create.stamp } : {}),
              },
            },
            generation: tx.scope.generation,
            revision: 1,
            currentRunId: null,
            headCheckpointId: null,
            pausedGeneration: null,
            protectedMetadata: {
              ...(reference ? { workspace: reference } : {}),
              provenance: {
                deploymentId: options.deploymentId,
                ...(principal ? { principalId: principal.id } : {}),
                namespace: [],
              },
            },
          }
          await tx.thread.put(row)
          if (
            !(
              await gate({
                action: "update",
                operation: "thread.create",
                threadId: id,
                ...subject(row),
              })
            ).ok
          )
            absent()
          const result = await projectThread(tx, await authorizedCut(options, request, tx), options)
          if (checked && manager) {
            const key = "protocol-" + tx.scope.generation
            const outcome = manager.attachStagedWorkspace(key, checked.reference)
            if (!outcome.ok)
              throw new ProtocolError(
                outcome.code === "already_staged" ? "workspace_conflict" : outcome.code,
              )
            attached = key
          }
          return result
        })
      } catch (error) {
        if (attached && manager) {
          const current = await backend.readThread(id)
          if (!current || "protocol-" + current.generation !== attached)
            manager.forgetStagedWorkspace(attached)
        }
        throw error
      } finally {
        if (reference) staging--
      }
    },
    get: (request, id) =>
      read(request, id, "thread.get", (tx, cut) => projectThread(tx, cut, options)),
    async search(request, query) {
      const results: Thread[] = []
      for (const row of await backend.listThreads()) {
        let item: Thread
        try {
          item = await withThread(
            options,
            request,
            row.thread.thread_id,
            { action: "read", operation: "thread.search" },
            (tx, cut) => projectThread(tx, cut, options, true),
            row,
          )
        } catch (error) {
          if (error instanceof ProtocolError && error.code === "not_found") continue
          throw error
        }
        if (query.status && item.status !== query.status) continue
        if (query.values && !matchesLiteralFilters(item.values ?? {}, query.values)) continue
        if (query.metadata && !matchesLiteralFilters(item.metadata, query.metadata)) continue
        results.push(item)
      }
      const offset = query.offset ?? 0
      const page = results
        .sort(
          (a, b) =>
            Date.parse(b.created_at) - Date.parse(a.created_at) ||
            a.thread_id.localeCompare(b.thread_id),
        )
        .slice(offset, offset + (query.limit ?? 10))
      // Only returned samples are subject to the output limit. An oversized
      // filtered-out Thread must not prevent unrelated searches.
      for (const sample of page) checkProtocolOutput(sample, options.protocolLimits?.snapshotBytes)
      return page
    },
    history: (request, id, query) =>
      read(request, id, "thread.history", (tx, cut) =>
        projectThreadHistory(tx, cut, query, options),
      ),
    patch(request, id, body) {
      return withThread(
        options,
        request,
        id,
        {
          action: "update",
          operation: "thread.patch",
          ...(body.metadata ? { requestedMetadata: structuredClone(body.metadata) } : {}),
        },
        async (tx, cut) => {
          if (cut.maintenance.some((job) => job.kind === "rollback" && job.status !== "complete"))
            throw new ProtocolError("thread_busy")
          if (body.values !== undefined || body.messages !== undefined) {
            checkOpen()
            if (options.isInspecting?.(id)) throw new ProtocolError("thread_busy")
            await checkIdle(tx, cut)
            const base = body.checkpoint?.checkpoint_id ?? cut.thread.headCheckpointId
            const agentId = base
              ? checkpointAgentId(cut, base, [])
              : (cut.runs.find((row) => row.run.run_id === cut.thread.currentRunId)?.run.agent_id ??
                (await options.catalog?.(request))?.select().assistantId)
            if (!agentId || !options.stateFields)
              throw new ProtocolError("not_supported", { feature: "stateEdit" })
            await options.authorizeAgent(request, agentId)
            if (options.supportsStateTransfer && !(await options.supportsStateTransfer(agentId)))
              throw new ProtocolError("not_supported", { feature: "stateEdit" })
            await patchState(tx, cut, body, agentId, await options.stateFields(agentId))
            const updated = await authorizedCut(options, request, tx)
            await checkJournalOutputs(
              tx,
              cut.throughSeq + 1,
              updated.throughSeq,
              options.protocolLimits?.eventBytes,
            )
            return projectThread(tx, updated, options)
          }
          if (!body.metadata || Object.keys(body.metadata).length === 0)
            return projectThread(tx, cut, options)
          checkOpen()
          // Annotations are independent of the state head. A checkpoint selector
          // on a metadata-only PATCH is deliberately never looked up.
          const row = cut.thread
          const next = {
            ...row,
            revision: row.revision + 1,
            thread: {
              ...row.thread,
              updated_at: new Date().toISOString(),
              metadata: { ...row.thread.metadata, ...body.metadata },
            },
          }
          await tx.thread.put(next)
          return projectThread(tx, await authorizedCut(options, request, tx), options)
        },
      )
    },
    copy: (request, id) =>
      copyProtocolThread(options, request, id, undefined, async (destination) =>
        projectThread(destination, await authorizedCut(options, request, destination), options),
      ),
    async delete(request, id) {
      await withThread(
        options,
        request,
        id,
        { action: "delete", operation: "thread.delete" },
        async (tx, cut) => {
          await checkIdle(tx, cut)
          checkOpen()
          if (options.isInspecting?.(id)) throw new ProtocolError("thread_busy")
          if (cut.inbox.some(webhookInFlight)) throw new ProtocolError("thread_busy")
          if (!options.deleteThread) throw new ProtocolError("not_supported")
          await options.deleteThread(tx, cut)
        },
      )
      options.onDeleted?.()
    },
  }
}
