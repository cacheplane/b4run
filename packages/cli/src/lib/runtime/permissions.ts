import {
  createPermissionContinuationContext,
  PERMISSION_CONTINUATION_KEY,
} from "@b4run/core/internal/permission-continuation"
import type { PermissionsStore, RememberedRuleIntent } from "@b4run/permissions"
import {
  permissionCandidateForRequest,
  permissionRuleForRequest,
  RuleIntentConflictError,
} from "@b4run/permissions/internal/rule-coordinator"
import { createApprovalGrant } from "@b4run/sdk"
import type {
  AspInputRespondParams,
  B4RunStream,
  PermissionPayloadV1,
  PermissionResponseV1,
  RuntimeOperationContext,
  RuntimePendingRecord,
  RuntimeRunRecord,
  RuntimeSnapshot,
  RuntimeStore,
  RuntimeThreadRecord,
  RuntimeTransaction,
} from "@b4run/sdk/agent-protocol"
import { runtimePermissionProposalHash } from "@b4run/sdk/internal/runtime-identity"
import { Command } from "@langchain/langgraph"
import type { BaseCheckpointSaver } from "@langchain/langgraph-checkpoint"
import { checkRuntimeApprovalGrant } from "../dev/approval-grants.js"
import { requestPrincipal } from "../dev/auth.js"
import { resumeParams } from "../dev/protocol/command-target.js"
import { ProtocolError } from "../dev/protocol/errors.js"
import { canonicalProtocolId, parseRequestMetadata } from "../dev/protocol/metadata.js"
import { assertRequestGeneration } from "../dev/protocol/request-generation.js"
import { frameEncoder } from "../dev/protocol/rest-frame.js"
import { parseProtocolRequest } from "../dev/protocol/validate.js"
import { createThreadAccessContext } from "../dev/thread-access.js"
import { makeProtocolThreadGate } from "../dev/thread-gate.js"
import type { AdmissionServiceOptions } from "./admission.js"
import {
  bindRuntimePermissionContinuation,
  bindRuntimeStoppedContinuation,
  createRuntimeNativeParkMinter,
  runtimeNativeParkGrant,
  runtimePermissionResolver,
  verifyRuntimeNativePermission,
} from "./checkpoint-saver.js"
import { retireActiveInputs } from "./inputs.js"
import { appendLifecycle } from "./lifecycle.js"
import { acceptClientTools } from "./native-client-tools.js"
import { type NativeSubmission, nativeReceiptId } from "./native-submission.js"
import {
  type AdmissionResult,
  authorizeCurrentOperation,
  authorizeRetainedOperation,
  authorizeSavedPermissionAgents,
  canonical,
  exactRunPermissionAgents,
  hash,
  knownRunPermissionAgents,
  operationAuthorityFacts,
  operationPayload,
  operationRunAgents,
  rememberAdmissionBinding,
  replayOperationReceipt,
  replayRetainedOperation,
  runAuthorityFacts,
  subject,
  validateOperationRunAuthority,
} from "./operation-ledger.js"
import {
  completePermissionResponses,
  permissionResponseEntries as entries,
  permissionAddress as key,
  permissionResponse as response,
} from "./pending-interrupts.js"
import { defaultProtocolLimits, type ProtocolLimits } from "./protocol-limits.js"
import { authorizeInheritedAgents } from "./state.js"
import { runtimeAdmissionOpen, runtimeStorageRegistration } from "./storage-host.js"
import { checkAdmissionOutputs } from "./thread-projection.js"
import { prepareWebhook, putSettledRun } from "./webhooks.js"

export interface PermissionServiceOptions
  extends Pick<
    AdmissionServiceOptions,
    | "storage"
    | "deploymentId"
    | "policy"
    | "authorizeAgent"
    | "webhooks"
    | "protocolLimits"
    | "historyKey"
  > {
  readonly authorizeExecution?: (
    request: Request,
    agentId: string,
  ) => Promise<Readonly<Record<string, unknown>> | undefined>
  readonly grants?: "off" | "optional" | "required"
  readonly resolvePermissions?: (context: {
    readonly thread: RuntimeThreadRecord
    readonly run: RuntimeRunRecord
    readonly pending: RuntimePendingRecord
  }) => Promise<PermissionsStore | undefined>
  readonly failpoint?: (
    point: "afterConsume" | "beforeCommit" | "afterCommit" | "afterRuleApply",
  ) => void | Promise<void>
}
export interface PermissionProposal {
  readonly agentId?: string
  readonly interruptId: string
  readonly namespace: readonly string[]
  readonly request: Readonly<Record<string, unknown>>
  readonly protectedProposal: unknown
  readonly allowAlways?: boolean
  readonly expiresAt?: string
  readonly nativeBinding?: NonNullable<
    NonNullable<RuntimePendingRecord["proposal"]>["nativeBinding"]
  >
}

const protectedProposalHash = runtimePermissionProposalHash
export function verifyStoppedNativePermissionSource(
  store: RuntimeStore,
  checkpointer: BaseCheckpointSaver,
  runId: string,
  tx: RuntimeTransaction,
) {
  return bindRuntimeStoppedContinuation({
    store,
    checkpointer,
    runId,
    tx,
    proposalHash: protectedProposalHash,
  })
}
/** Safe-boundary hook for the adapter. The caller enlists its native checkpoint
 * in this same fenced transaction; this hook never invokes or owns a graph. */
export async function parkPermissions(
  tx: RuntimeTransaction,
  runId: string,
  proposals: readonly PermissionProposal[],
  grants: "off" | "optional" | "required" = "off",
  checkpointer?: BaseCheckpointSaver,
  options: { readonly protocolLimits?: ProtocolLimits; readonly historyKey?: CryptoKey } = {},
): Promise<void> {
  const row = await tx.runs.get(runId),
    thread = await tx.thread.get()
  if (
    !row?.run.agent_id ||
    !thread ||
    thread.currentRunId !== runId ||
    row.metadata.phase !== "running" ||
    row.execution?.fence !== tx.scope.fence ||
    proposals.length === 0 ||
    new Set(proposals.map(key)).size !== proposals.length
  )
    throw new ProtocolError("stale_generation")
  const limits = options.protocolLimits ?? defaultProtocolLimits
  if (proposals.length > limits.pendingPrompts) throw new ProtocolError("capacity_exceeded")
  const nativeGrants = new Map<
    PermissionProposal,
    Awaited<ReturnType<typeof createApprovalGrant>>
  >()
  for (const proposal of proposals)
    if (proposal.nativeBinding) {
      await verifyRuntimeNativePermission(checkpointer, tx, runId, proposal)
      if (grants !== "off")
        nativeGrants.set(
          proposal,
          runtimeNativeParkGrant(checkpointer, proposal.nativeBinding, proposal.interruptId),
        )
    }
  const pausedGeneration = crypto.randomUUID(),
    timestamp = new Date().toISOString()
  await retireActiveInputs(tx, runId, "permission")
  let firstSeq: number | undefined
  const responseSchema = {
    type: "object",
    additionalProperties: false,
    properties: {
      decision: { enum: ["once", "always", "deny"] },
      grant: { type: "string" },
    },
    required: ["decision"],
  }
  for (const proposal of proposals) {
    const expired =
      proposal.expiresAt !== undefined && Date.parse(proposal.expiresAt) <= Date.parse(timestamp)
    const minted =
      grants === "off"
        ? undefined
        : proposal.nativeBinding
          ? nativeGrants.get(proposal)!
          : await createApprovalGrant()
    const payload: PermissionPayloadV1 = {
      type: "b4.permission",
      v: 1,
      request: proposal.request,
      responseSchema,
      allowedDecisions:
        proposal.allowAlways === false ? ["once", "deny"] : ["once", "always", "deny"],
      allowAlways: proposal.allowAlways !== false,
    }
    const pending: RuntimePendingRecord = {
      ownerRunId: runId,
      namespace: proposal.namespace,
      disposition: "pending",
      decision: null,
      proposal: {
        agentId: proposal.agentId ?? row.run.agent_id,
        value: proposal.protectedProposal,
        rule: permissionRuleForRequest(proposal.request),
        ...(proposal.nativeBinding ? { nativeBinding: proposal.nativeBinding } : {}),
      },
      input: {
        namespace: proposal.namespace,
        runId,
        turnId: row.metadata.turnId,
        data: {
          interruptId: proposal.interruptId,
          payload,
          b4: {
            v: 1,
            pausedGeneration,
            proposalHash: "",
            status: expired ? "expired" : "waiting",
            ...(proposal.expiresAt ? { expiresAt: proposal.expiresAt } : {}),
            ...(minted ? { grant: minted.grant } : {}),
          },
        },
      },
    }
    const proposalHash = protectedProposalHash(pending)
    await tx.pending.put({
      ...pending,
      input: {
        ...pending.input,
        data: {
          ...pending.input.data,
          b4: { ...pending.input.data.b4, proposalHash },
        },
      },
    })
    const prompt = await tx.journal.append({
      ownerRunId: runId,
      namespace: proposal.namespace,
      event: {
        type: "event",
        method: "input.requested",
        params: {
          namespace: proposal.namespace,
          timestamp: Date.parse(timestamp),
          data: {
            interruptId: proposal.interruptId,
            payload,
            b4: {
              v: 1,
              pausedGeneration,
              proposalHash,
              status: expired ? "expired" : "waiting",
              ...(proposal.expiresAt ? { expiresAt: proposal.expiresAt } : {}),
            },
          },
        },
      },
    })
    firstSeq ??= prompt.seq
    if (minted)
      await tx.grants.put({
        grantId: crypto.randomUUID(),
        tokenHash: minted.tokenHash,
        proposalHash,
        inputId: proposal.interruptId,
        ownerRunId: runId,
        pausedGeneration,
        namespace: proposal.namespace,
        expiresAt: proposal.expiresAt ?? null,
        consumedByRunId: null,
      })
  }
  const metadata = {
    ...row.metadata,
    phase: "settled" as const,
    reason: "permission" as const,
    continuation: "waiting" as const,
    settledAt: timestamp,
  }
  const run = {
    ...row.run,
    status: "interrupted" as const,
    updated_at: timestamp,
  }
  await putSettledRun(tx, {
    ...row,
    run,
    metadata,
    result: {
      ...row.result,
      run: {
        ...run,
        metadata: { ...run.metadata, b4: metadata },
      },
    },
  })
  await tx.thread.put({
    ...thread,
    pausedGeneration,
    revision: thread.revision + 1,
    thread: { ...thread.thread, updated_at: timestamp, status: "interrupted" },
  })
  await appendLifecycle(tx, run, row.namespace, "interrupted", timestamp)
  await tx.journal.append({
    ownerRunId: runId,
    namespace: row.namespace,
    event: {
      type: "event",
      method: "custom",
      params: {
        namespace: row.namespace,
        timestamp: Date.parse(timestamp),
        data: {
          name: "b4.run",
          payload: {
            ...metadata,
            runId,
            agentId: run.agent_id,
            status: run.status,
          },
        },
      },
    },
  })
  // Check the complete, grant-bearing recovery payload in this transaction.
  // Failure rolls back the entire pause and its grants.
  if (firstSeq !== undefined) await checkAdmissionOutputs(tx, options, firstSeq)
}
/** Retire only the exact current pause, preserving the historical permission
 * settlement. Stop/loss never answer a prompt, consume a grant or invoke a graph. */
export async function retirePermissionPause(
  tx: RuntimeTransaction,
  runId: string,
  timestamp: string,
): Promise<void> {
  const thread = await tx.thread.get(),
    run = await tx.runs.get(runId)
  if (
    !thread?.pausedGeneration ||
    thread.currentRunId !== runId ||
    !run ||
    run.metadata.continuation !== "waiting"
  )
    return
  const pause = thread.pausedGeneration
  for (const pending of await tx.pending.list())
    if (
      pending.ownerRunId === runId &&
      pending.input.data.b4.pausedGeneration === pause &&
      pending.disposition === "pending"
    ) {
      const { grant: _grant, ...metadata } = pending.input.data.b4
      await tx.pending.put({
        ...pending,
        disposition: "retired",
        input: {
          ...pending.input,
          data: {
            ...pending.input.data,
            b4: { ...metadata, status: "abandoned" },
          },
        },
      })
    }
  const metadata = { ...run.metadata, continuation: "closed" as const }
  await tx.runs.put({
    ...run,
    metadata,
    result: run.result
      ? {
          ...run.result,
          run: { ...run.run, metadata: { ...run.run.metadata, b4: metadata } },
        }
      : null,
  })
  await tx.thread.put({
    ...thread,
    pausedGeneration: null,
    revision: thread.revision + 1,
    thread: { ...thread.thread, status: "idle", updated_at: timestamp },
  })
  await tx.journal.append({
    namespace: run.namespace,
    ownerRunId: runId,
    event: {
      type: "event",
      method: "custom",
      params: {
        namespace: run.namespace,
        timestamp: Date.parse(timestamp),
        data: {
          name: "b4.run",
          payload: {
            ...metadata,
            runId,
            agentId: run.run.agent_id,
            status: run.run.status,
          },
        },
      },
    },
  })
}
function compareCanonical(a: unknown, b: unknown): number {
  const left = canonical(a),
    right = canonical(b)
  return left < right ? -1 : left > right ? 1 : 0
}
type RestContinuation = Pick<
  B4RunStream,
  "agent_id" | "stream_mode" | "on_disconnect" | "if_not_exists" | "on_completion" | "webhook"
>

interface RetainedRestAnswer {
  readonly input: unknown
  readonly metadata: Readonly<Record<string, unknown>>
}

function responseParams(body: unknown): AspInputRespondParams {
  const command = parseProtocolRequest("command", body)
  if (command.method !== "input.respond") throw new ProtocolError("invalid_argument")
  return JSON.parse(JSON.stringify(command.params))
}

/** Only used by the authenticated retained replay evaluator. Reconstruct
 * addresses, never decisions or grants, from the original accepted operation. */
function retainedRestParams(operation: RuntimeOperationContext, answer: RetainedRestAnswer) {
  const saved = operation.resolved.responses
  if (!Array.isArray(saved) || !saved.length) throw new ProtocolError("submission_conflict")
  const addresses = saved.map(({ namespace, interruptId }) => ({ namespace, interruptId }))
  const params = responseParams({
    id: 0,
    method: "input.respond",
    params: { ...resumeParams(addresses, answer.input), metadata: answer.metadata },
  })
  const expected = new Set(addresses.map(key))
  if (
    expected.size !== addresses.length ||
    entries(params).length !== addresses.length ||
    entries(params).some((entry) => !expected.delete(key(entry)))
  )
    throw new ProtocolError("submission_conflict")
  return params
}

function identity(
  params: AspInputRespondParams,
  threadId: string,
  runId: string,
  rest?: RestContinuation,
) {
  const {
    responses: _responses,
    namespace: _namespace,
    interruptId: _interruptId,
    response: _response,
    ...controls
  } = params as Record<string, unknown>
  return operationPayload({
    ...controls,
    ...(rest ? { rest } : {}),
    thread_id: threadId,
    run_id: runId,
    responses: [...entries(params)].sort((a, b) =>
      compareCanonical([a.namespace, a.interruptId], [b.namespace, b.interruptId]),
    ),
  })
}
interface PreparedRuleBatch {
  readonly intent: RememberedRuleIntent
  readonly bindings: readonly { readonly pending: RuntimePendingRecord }[]
}
async function prepareRuleIntents(
  options: PermissionServiceOptions,
  request: Request,
  snapshot: RuntimeSnapshot,
  runId: string,
  params: AspInputRespondParams,
  receiptId: string,
): Promise<readonly PreparedRuleBatch[]> {
  const run = snapshot.runs.find((row) => row.run.run_id === runId),
    thread = snapshot.thread
  if (!run?.run.agent_id || !thread) throw new ProtocolError("not_found")
  await options.authorizeAgent(request, run.run.agent_id)
  for (const item of snapshot.pending.filter((item) => item.disposition === "pending")) {
    if (!item.proposal?.agentId) throw new ProtocolError("approval_changed")
    await options.authorizeAgent(request, item.proposal.agentId)
  }
  const grouped = new Map<
    string,
    { store: PermissionsStore; bindings: { pending: RuntimePendingRecord }[] }
  >()
  for (const answer of entries(params)) {
    const item = snapshot.pending.find(
      (row) =>
        row.disposition === "pending" &&
        key({
          namespace: row.namespace,
          interruptId: row.input.data.interruptId,
        }) === key(answer),
    )
    if (
      !item ||
      response(answer.response).decision !== "always" ||
      (item.input.data.payload as PermissionPayloadV1).allowAlways === false
    )
      continue
    if (!item.proposal || protectedProposalHash(item) !== item.input.data.b4.proposalHash)
      throw new ProtocolError("approval_changed")
    const store = await options.resolvePermissions?.({
      thread,
      run,
      pending: item,
    })
    if (!store?.rememberedRules) throw new ProtocolError("not_supported")
    await store.load()
    const discovery = await store.rememberedRules.prepare(
      hash([receiptId, "discover", key(answer)]),
      [item.proposal.rule],
    )
    const group = grouped.get(discovery.scopeId) ?? { store, bindings: [] }
    group.bindings.push({ pending: item })
    grouped.set(discovery.scopeId, group)
  }
  const batches: PreparedRuleBatch[] = []
  for (const [scopeId, group] of grouped) {
    const rules = [
      ...new Map(
        group.bindings.map(({ pending }) => {
          if (!pending.proposal) throw new ProtocolError("approval_changed")
          return [canonical(pending.proposal.rule), pending.proposal.rule] as const
        }),
      ).values(),
    ].sort(compareCanonical)
    const coordinator = group.store.rememberedRules
    if (!coordinator) throw new ProtocolError("not_supported")
    const intent = await coordinator.prepare(hash([receiptId, "rule", scopeId]), rules)
    if (intent.scopeId !== scopeId) throw new ProtocolError("approval_changed")
    batches.push({ intent, bindings: group.bindings })
  }
  return batches
}

/** Staged shared service; bindings are activated by R8 after old owners retire. */
export interface PermissionExecutionPreparation {
  readonly kind: "permission_preparation"
}
const services = new WeakSet<PermissionService>()
export function isPermissionService(service: PermissionService): boolean {
  return services.has(service)
}
interface RuleIntentPayload {
  readonly intent: RememberedRuleIntent
  readonly bindings: readonly {
    readonly inputId: string
    readonly ownerRunId: string
    readonly namespace: readonly string[]
    readonly proposalHash: string
  }[]
}
export interface PermissionService {
  createNativeParkMinter(
    store: RuntimeStore,
    checkpointer: BaseCheckpointSaver,
    runId: string,
  ): {
    readonly minter?: import("@b4run/sdk").ApprovalGrantMinter
    readonly configurable: Readonly<Record<string, unknown>>
    dispose(): void
  }
  prepareNativeContinuation(
    store: RuntimeStore,
    checkpointer: BaseCheckpointSaver,
    runId: string,
  ): Promise<{
    readonly input: Command
    readonly configurable: Readonly<Record<string, unknown>>
  }>
  respond(
    request: Request,
    threadId: string,
    runId: string,
    body: unknown,
  ): Promise<AdmissionResult>
  respondRest(
    request: Request,
    threadId: string,
    runId: string,
    answer: { readonly command: unknown } | RetainedRestAnswer,
    controls: RestContinuation,
    owningStream: boolean,
  ): Promise<AdmissionResult>
  respondNativeCreation(
    request: Request,
    threadId: string,
    runId: string,
    body: unknown,
    native?: NativeSubmission,
  ): Promise<AdmissionResult>
  prepareExecution(threadId: string): Promise<PermissionExecutionPreparation>
  completePreparation(
    tx: RuntimeTransaction,
    runId: string,
    preparation: PermissionExecutionPreparation,
  ): Promise<"ready" | "refused" | "deferred">
}
export function createPermissionService(options: PermissionServiceOptions): PermissionService {
  const backend = runtimeStorageRegistration(options.storage)
  const mode = options.grants ?? "off"
  const preparations = new WeakMap<
    PermissionExecutionPreparation,
    {
      threadId: string
      generation: string
      runId: string | null
      entries: ReadonlyMap<string, string>
      pendingFacts: string
      outcome: "ready" | "refused"
    }
  >()
  async function respond(
    request: Request,
    threadId: string,
    runId: string,
    body: unknown,
    bindingKind: NonNullable<RuntimeOperationContext["binding"]>["kind"],
    rest?: RestContinuation,
    native?: NativeSubmission,
    retainedAnswer?: RetainedRestAnswer,
  ): Promise<AdmissionResult> {
    canonicalProtocolId(threadId)
    canonicalProtocolId(runId)
    const params = retainedAnswer ? undefined : responseParams(body)
    const metadata = retainedAnswer?.metadata ?? params?.metadata
    const envelope =
      metadata?.b4 === undefined ? { v: 1 as const } : parseRequestMetadata(metadata.b4)
    if (retainedAnswer && !envelope.submissionId) throw new ProtocolError("receipt_expired")
    const requestIdentity = (operation?: RuntimeOperationContext) => {
      if (native) return { nativeBodyHash: native.bodyHash, threadId, runId }
      if (params) return identity(params, threadId, runId, rest)
      if (!operation || !retainedAnswer || !rest) throw new ProtocolError("receipt_expired")
      return identity(retainedRestParams(operation, retainedAnswer), threadId, runId, rest)
    }
    const token = native?.input.runId ?? envelope.submissionId ?? crypto.randomUUID()
    const submissionKind = native ? ("agui" as const) : ("b4" as const)
    const ownerKey = hash(
      createThreadAccessContext(options.deploymentId, requestPrincipal(request)),
    )
    const receiptKey = (generation: string) =>
      native
        ? nativeReceiptId(ownerKey, threadId, native.agentId, token, generation)
        : hash([ownerKey, "input.respond", threadId, runId, token])
    const gate = makeProtocolThreadGate(options.policy, request, {
      deploymentId: options.deploymentId,
    })
    const reconcile = async (): Promise<AdmissionResult | undefined> => {
      const candidates = await backend.searchOperations({
        scopeKey: ownerKey,
        submissionId: token,
        submissionKind,
        operationThreadId: threadId,
        targetRunId: runId,
        method: "input.respond",
      })
      const candidate = candidates.find(
        (row) => row.receiptId === receiptKey(row.scope.generation) && (!native || row.thread),
      )
      if (!candidate) return undefined
      assertRequestGeneration(request, candidate.scope)
      const receiptId = candidate.receiptId
      const replayRetained = async (minimal: typeof candidate): Promise<AdmissionResult> => {
        if (!minimal.retainedSubject || minimal.scope.threadId !== threadId)
          throw new ProtocolError("not_found")
        const check = (
          value: import("@b4run/sdk/agent-protocol").RuntimeRetainedSubject,
          agentId = minimal.agentId,
          authority = minimal.operationAuthority,
        ) =>
          authorizeRetainedOperation(
            threadId,
            agentId,
            authority,
            value,
            (id) => options.authorizeAgent(request, id),
            async () =>
              (
                await gate({
                  action: "update",
                  operation: native ? "run.agui" : "input.respond",
                  threadId,
                  resuming: true,
                  ...subject(value),
                })
              ).ok,
          )
        await check(minimal.retainedSubject)
        if (
          minimal.operationAuthority.method !== "input.respond" ||
          minimal.operationAuthority.targetRunId !== runId
        )
          throw new ProtocolError("not_found")
        const facts = await backend.temporary?.readOperation({
          threadId,
          generation: minimal.scope.generation,
          receiptId,
        })
        if (!facts) throw new ProtocolError("receipt_expired")
        await check(
          facts.subject,
          typeof facts.receipt.operation?.resolved.agent_id === "string"
            ? facts.receipt.operation.resolved.agent_id
            : undefined,
          operationAuthorityFacts(facts.receipt, facts.runAuthority),
        )
        return rememberAdmissionBinding(
          replayRetainedOperation(minimal, facts, ownerKey, requestIdentity),
          options.storage,
          facts.scope.generation,
          facts.receipt.operation?.binding,
        )
      }
      const origin = candidate.thread ?? candidate.retainedSubject
      if (origin)
        await authorizeInheritedAgents(origin, (id) => options.authorizeAgent(request, id))
      if (candidate.retainedSubject) return replayRetained(candidate)
      if (retainedAnswer) throw new ProtocolError("not_found")
      if (candidate.agentId) await options.authorizeAgent(request, candidate.agentId)
      for (const agent of operationRunAgents(candidate.operationAuthority))
        await options.authorizeAgent(request, agent)
      if (
        !(
          await gate({
            action: "update",
            operation: native ? "run.agui" : "input.respond",
            threadId,
            resuming: true,
            ...subject(candidate.thread, candidate.provenance),
          })
        ).ok
      )
        throw new ProtocolError("not_found")
      validateOperationRunAuthority(threadId, candidate.operationAuthority)
      const store = await backend.openThread(threadId, false, candidate.scope.generation)
      if (!store) {
        const fresh = (
          await backend.searchOperations({
            scopeKey: ownerKey,
            submissionId: token,
            submissionKind,
            operationThreadId: threadId,
            targetRunId: runId,
            method: "input.respond",
          })
        ).find(
          (row) =>
            row.receiptId === receiptId &&
            row.scope.generation === candidate.scope.generation &&
            row.scope.threadId === threadId,
        )
        if (fresh?.retainedSubject) return replayRetained(fresh)
        throw new ProtocolError("submission_target_gone")
      }
      return store.transaction(async (tx) => {
        const thread = await tx.thread.get()
        if (
          !(
            await gate({
              action: "update",
              operation: native ? "run.agui" : "input.respond",
              threadId,
              resuming: true,
              ...subject(thread, candidate.provenance),
            })
          ).ok
        )
          throw new ProtocolError("not_found")
        if (tx.scope.generation !== candidate.scope.generation)
          throw new ProtocolError("submission_target_gone")
        const receipt = await tx.receipts.get(receiptId)
        if (!receipt) throw new ProtocolError("receipt_expired")
        await authorizeSavedPermissionAgents(receipt, (id) => options.authorizeAgent(request, id))
        await authorizeCurrentOperation(tx, receipt, (id) => options.authorizeAgent(request, id))
        return rememberAdmissionBinding(
          await replayOperationReceipt(tx, receipt, ownerKey, () => requestIdentity()),
          options.storage,
          tx.scope.generation,
          receipt.operation?.binding,
        )
      })
    }
    const previousReceipt = await reconcile()
    if (previousReceipt) return previousReceipt
    if (!params) throw new ProtocolError("not_found")
    if (!runtimeAdmissionOpen(options.storage)) throw new ProtocolError("storage_unavailable")
    let result: AdmissionResult
    try {
      const candidate = await backend.findRun?.(runId)
      if (!candidate || candidate.scope.threadId !== threadId || candidate.location !== "live")
        throw new ProtocolError("not_found", { resource: "input" })
      await options.authorizeAgent(request, candidate.agentId)
      for (const agent of knownRunPermissionAgents(candidate.authority))
        await options.authorizeAgent(request, agent)
      const current = await backend.readThread(threadId)
      const decision = await gate({
        action: "update",
        operation: native ? "run.agui" : "input.respond",
        threadId,
        resuming: true,
        ...subject(current),
      })
      if (!decision.ok || !current) throw new ProtocolError("not_found", { resource: "input" })
      await authorizeInheritedAgents(current, (id) => options.authorizeAgent(request, id))
      exactRunPermissionAgents(threadId, runId, candidate.authority)
      const store = await backend.openThread(threadId, false, candidate.scope.generation)
      if (!store) throw new ProtocolError("not_found", { resource: "input" })
      const receiptId = receiptKey(candidate.scope.generation)
      const { webhook: destination, ...publicControls } = rest ?? {}
      const webhook = await prepareWebhook(options.webhooks, request, destination)
      const prepared = await prepareRuleIntents(
        options,
        request,
        await store.snapshot(),
        runId,
        params,
        receiptId,
      )
      result = await store.transaction(async (tx): Promise<AdmissionResult> => {
        assertRequestGeneration(request, tx.scope)
        const thread = await tx.thread.get()
        const access = await gate({
          action: "update",
          operation: native ? "run.agui" : "input.respond",
          threadId,
          resuming: true,
          ...subject(thread),
        })
        if (!access.ok || !thread) throw new ProtocolError("not_found", { resource: "input" })
        await authorizeInheritedAgents(thread, (id) => options.authorizeAgent(request, id))
        const existing = await tx.receipts.get(receiptId)
        if (existing) {
          const agentId = existing.operation?.resolved.agent_id
          if (typeof agentId !== "string") throw new ProtocolError("receipt_expired")
          await options.authorizeAgent(request, agentId)
          await authorizeSavedPermissionAgents(existing, (id) =>
            options.authorizeAgent(request, id),
          )
          await authorizeCurrentOperation(tx, existing, (id) => options.authorizeAgent(request, id))
          return rememberAdmissionBinding(
            await replayOperationReceipt(tx, existing, ownerKey, () => requestIdentity()),
            options.storage,
            tx.scope.generation,
            existing.operation?.binding,
          )
        }
        const previous = await tx.runs.get(runId)
        if (!runtimeAdmissionOpen(options.storage)) throw new ProtocolError("storage_unavailable")
        if (!previous) throw new ProtocolError("not_found", { resource: "input" })
        if (
          native &&
          (previous.run.agent_id !== native.agentId ||
            (native.alias && thread.protectedMetadata.nativeAlias !== native.alias))
        )
          throw new ProtocolError("not_found")
        if (!previous.run.agent_id) throw new ProtocolError("not_found")
        const principal = requestPrincipal(request)
        const middlewareContext = await options.authorizeExecution?.(request, previous.run.agent_id)
        if (!options.authorizeExecution)
          await options.authorizeAgent(request, previous.run.agent_id)
        const priorAuthority = runAuthorityFacts(
          previous,
          await tx.receipts.list(),
          await tx.nativeNamespaces.list(),
          await tx.protectedSources.list(),
        )
        for (const agent of knownRunPermissionAgents(priorAuthority))
          await options.authorizeAgent(request, agent)
        const priorAgents = exactRunPermissionAgents(threadId, runId, priorAuthority)
        if (
          (await tx.executionOwner()) ||
          (await tx.maintenance.list()).some((job) => job.status !== "complete")
        )
          throw new ProtocolError("thread_busy")
        const { submission: acceptedNative } = await acceptClientTools(
          thread,
          native,
          ownerKey,
          "permission",
        )
        const expected = envelope.expected
        if (
          thread.currentRunId !== runId ||
          !thread.pausedGeneration ||
          previous.metadata.reason !== "permission" ||
          previous.metadata.continuation !== "waiting" ||
          (expected?.generation && expected.generation !== tx.scope.generation) ||
          (expected?.runId && expected.runId !== runId) ||
          (expected?.pausedGeneration && expected.pausedGeneration !== thread.pausedGeneration)
        )
          throw new ProtocolError("stale_generation", { resource: "input" })
        const pending = (await tx.pending.list()).filter((entry) => entry.disposition === "pending")
        const byAddress = completePermissionResponses(pending, params)
        if (params.update !== undefined || params.goto !== undefined || params.config !== undefined)
          throw new ProtocolError("approval_changed")
        const verified: {
          pending: RuntimePendingRecord
          decision: PermissionResponseV1["decision"]
          grantId?: string
        }[] = []
        const grants = await tx.grants.list()
        for (const item of pending) {
          if (
            item.ownerRunId !== runId ||
            item.input.data.b4.pausedGeneration !== thread.pausedGeneration
          )
            throw new ProtocolError("stale_generation", { resource: "input" })
          const payload = item.input.data.payload as PermissionPayloadV1
          if (payload?.type !== "b4.permission" || payload.v !== 1)
            throw new ProtocolError("not_supported")
          const answer = response(
            byAddress.get(
              key({
                namespace: item.namespace,
                interruptId: item.input.data.interruptId,
              }),
            )?.response,
          )
          const normalized =
            answer.decision === "always" && !payload.allowAlways ? "once" : answer.decision
          if (
            !item.proposal?.agentId ||
            protectedProposalHash(item) !== item.input.data.b4.proposalHash
          )
            throw new ProtocolError("approval_changed")
          await options.authorizeAgent(request, item.proposal.agentId)
          if (
            normalized === "always" &&
            !prepared.some((batch) =>
              batch.bindings.some((binding) => canonical(binding.pending) === canonical(item)),
            )
          )
            throw new ProtocolError("approval_changed")
          if (
            normalized !== "deny" &&
            item.input.data.b4.expiresAt &&
            Date.parse(item.input.data.b4.expiresAt) <= Date.now()
          )
            throw new ProtocolError("grant_expired")
          const grant = await checkRuntimeApprovalGrant({
            mode,
            pending: item,
            records: grants,
            response: { ...answer, decision: normalized },
          })
          verified.push({
            pending: item,
            decision: normalized,
            ...(grant && mode !== "off" ? { grantId: grant.grantId } : {}),
          })
        }
        const timestamp = new Date().toISOString(),
          continuationRunId = crypto.randomUUID()
        const nativeBinding = verified.some((entry) => entry.pending.proposal?.nativeBinding)
        if (nativeBinding && verified.some((entry) => !entry.pending.proposal?.nativeBinding))
          throw new ProtocolError("not_supported")
        const permissionBindings = nativeBinding
          ? verified.map((entry) => ({
              v: 1 as const,
              ownerRunId: entry.pending.ownerRunId,
              pausedGeneration: entry.pending.input.data.b4.pausedGeneration,
              namespace: entry.pending.namespace,
              inputId: entry.pending.input.data.interruptId,
              proposalHash: entry.pending.input.data.b4.proposalHash,
              nativeBinding: entry.pending.proposal!.nativeBinding!,
              decision: entry.decision,
              grantId: entry.grantId ?? null,
              grantMode: mode,
            }))
          : undefined
        const metadata = {
          v: 1 as const,
          generation: tx.scope.generation,
          turnId: previous.metadata.turnId,
          previousRunId: runId,
          ...(webhook ? { webhook: webhook.summary } : {}),
          phase: "accepted" as const,
          continuation: "none" as const,
          submissionId: token,
          submissionKind,
          acceptedAt: timestamp,
          effectsUncertain: false,
        }
        // A continuation retains the protected Agent and cleanup intent. The
        // new HTTP binding independently owns stream options and annotations.
        if (
          rest &&
          ((rest.agent_id !== undefined && rest.agent_id !== previous.run.agent_id) ||
            (rest.on_completion && rest.on_completion !== previous.run.on_completion))
        )
          throw new ProtocolError("approval_changed")
        const run = {
          ...previous.run,
          ...(rest
            ? {
                ...publicControls,
                metadata: Object.fromEntries(
                  Object.entries(params.metadata ?? {}).filter(([name]) => name !== "b4"),
                ),
              }
            : {}),
          run_id: continuationRunId,
          created_at: timestamp,
          updated_at: timestamp,
          status: "pending" as const,
        }
        // The creation stream must fit its opening frame before accepting
        // the submission, including input and caller metadata absent from ASP.
        if (bindingKind === "rest_creation")
          frameEncoder(options.protocolLimits)("metadata", {
            run: { ...run, metadata: { ...run.metadata, b4: metadata } },
          })
        await tx.runs.put({
          run,
          metadata,
          namespace: previous.namespace,
          ...(principal ? { principal } : {}),
          ...(middlewareContext ? { middlewareContext } : {}),
          preRunCheckpointId: thread.headCheckpointId,
          result: null,
        })
        await webhook?.reserve(tx, continuationRunId, timestamp, previous.namespace)
        for (const entry of verified) {
          if (entry.grantId) {
            if (
              !(await tx.grants.consume(
                entry.grantId,
                continuationRunId,
                entry.decision === "deny" ? "deny" : undefined,
              ))
            )
              throw new ProtocolError("grant_invalid")
            await options.failpoint?.("afterConsume")
          }
        }
        for (const entry of verified) {
          const { grant: _grant, ...pendingMetadata } = entry.pending.input.data.b4
          await tx.pending.put({
            ...entry.pending,
            disposition: "answered",
            decision: entry.decision,
            input: {
              ...entry.pending.input,
              data: {
                ...entry.pending.input.data,
                b4: {
                  ...pendingMetadata,
                  status:
                    entry.decision === "deny"
                      ? entry.pending.input.data.b4.expiresAt &&
                        Date.parse(entry.pending.input.data.b4.expiresAt) <= Date.now()
                        ? "abandoned"
                        : "denied"
                      : "resolved",
                },
              },
            },
          })
        }
        for (const batch of prepared)
          await tx.inbox.put({
            entryId: batch.intent.operationId,
            kind: "rule_intent",
            runId: continuationRunId,
            namespace: previous.namespace,
            status: "accepted",
            payload: {
              intent: batch.intent,
              bindings: batch.bindings.map(({ pending }) => ({
                inputId: pending.input.data.interruptId,
                ownerRunId: pending.ownerRunId,
                namespace: pending.namespace,
                proposalHash: pending.input.data.b4.proposalHash,
              })),
            } satisfies RuleIntentPayload,
            createdAt: timestamp,
          })
        const predecessorMetadata = {
          ...previous.metadata,
          continuation: "closed" as const,
        }
        await tx.runs.put({
          ...previous,
          metadata: predecessorMetadata,
          result: previous.result
            ? {
                ...previous.result,
                run: {
                  ...previous.run,
                  metadata: {
                    ...previous.run.metadata,
                    b4: predecessorMetadata,
                  },
                },
              }
            : null,
        })
        await tx.thread.put({
          ...thread,
          currentRunId: continuationRunId,
          pausedGeneration: null,
          revision: thread.revision + 1,
          thread: { ...thread.thread, status: "busy", updated_at: timestamp },
        })
        const predecessorEvent = await tx.journal.append({
          ownerRunId: runId,
          namespace: previous.namespace,
          event: {
            type: "event",
            method: "custom",
            params: {
              namespace: previous.namespace,
              timestamp: Date.parse(timestamp),
              data: {
                name: "b4.run",
                payload: {
                  ...predecessorMetadata,
                  runId,
                  agentId: previous.run.agent_id,
                  status: previous.run.status,
                },
              },
            },
          },
        })
        const resolved = {
          ...previous.run,
          ...(acceptedNative ? { native: acceptedNative } : {}),
          agent_id: previous.run.agent_id,
          permissionAgents: [
            ...new Set([
              ...priorAgents,
              ...verified.map((entry) => entry.pending.proposal?.agentId),
            ]),
          ].sort(),
          responses: verified.map((entry) => ({
            namespace: entry.pending.namespace,
            interruptId: entry.pending.input.data.interruptId,
            response: entry.decision,
          })),
        }
        await tx.inbox.put({
          entryId: crypto.randomUUID(),
          kind: "dispatch",
          runId: continuationRunId,
          namespace: previous.namespace,
          status: "accepted",
          payload: resolved,
          createdAt: timestamp,
        })
        const acceptedEvent = await tx.journal.append({
          ownerRunId: continuationRunId,
          namespace: previous.namespace,
          event: {
            type: "event",
            method: "custom",
            params: {
              namespace: previous.namespace,
              timestamp: Date.parse(timestamp),
              data: {
                name: "b4.run",
                payload: {
                  ...metadata,
                  runId: continuationRunId,
                  agentId: run.agent_id,
                  status: "pending",
                },
              },
            },
          },
        })
        await appendLifecycle(tx, run, previous.namespace, "started", timestamp)
        // The accepted continuation is observable before execution. Record only
        // IDs, never the decisions or their grants. Exact retries return above.
        const interruptIds = resolved.responses.map(({ interruptId }) => interruptId)
        const [firstId, ...remaining] = interruptIds
        if (firstId === undefined) throw new ProtocolError("storage_unavailable")
        await tx.journal.append({
          ownerRunId: continuationRunId,
          namespace: [],
          event: {
            type: "event",
            method: "input.answered",
            params: {
              namespace: [],
              timestamp: Date.parse(timestamp),
              data: { interruptIds: [firstId, ...remaining] },
            },
          },
        })
        const receipt = {
          submissionId: token,
          submissionKind,
          runId: continuationRunId,
          turnId: previous.metadata.turnId,
          acceptedAt: timestamp,
          replayed: false,
          disposition: "accepted" as const,
        }
        await tx.receipts.put({
          receiptId,
          fingerprint: hash([
            ownerKey,
            "input.respond",
            canonical(requestIdentity()),
            tx.scope.generation,
          ]),
          receipt,
          state: "accepted",
          operation: {
            ...(permissionBindings ? { permissionBindings } : {}),
            binding: {
              kind: bindingKind,
              onDisconnect: run.on_disconnect ?? "cancel",
            },
            scopeKey: ownerKey,
            method: "input.respond",
            operationThreadId: threadId,
            targetRunId: runId,
            normalization: {
              messages: false,
              mechanicalDefaults: {},
              configDefaults: {},
            },
            resolved,
            provenance: thread.protectedMetadata.provenance as Readonly<Record<string, unknown>>,
          },
        })
        await checkAdmissionOutputs(tx, options, predecessorEvent.seq)
        await options.failpoint?.("beforeCommit")
        if (!runtimeAdmissionOpen(options.storage)) throw new ProtocolError("storage_unavailable")
        return rememberAdmissionBinding(
          {
            runId: continuationRunId,
            threadId,
            responseMeta: { b4: { v: 1, receipt } },
            ...(bindingKind === "background" ? {} : { streamStartSeq: acceptedEvent.seq }),
          },
          options.storage,
          tx.scope.generation,
          { kind: bindingKind, onDisconnect: run.on_disconnect ?? "cancel" },
        )
      })
    } catch (error) {
      const accepted = await reconcile()
      if (!accepted) throw error
      result = accepted
    }
    await options.failpoint?.("afterCommit")
    return result
  }
  const service: PermissionService = {
    createNativeParkMinter(store, checkpointer, runId) {
      const invocation = createRuntimeNativeParkMinter(store, checkpointer, runId, mode !== "off")
      const context = createPermissionContinuationContext({
        runId,
        resolve: runtimePermissionResolver(checkpointer),
      })
      return {
        ...invocation,
        configurable: { [PERMISSION_CONTINUATION_KEY]: context },
      }
    },
    async prepareNativeContinuation(store, checkpointer, runId) {
      const proof = await bindRuntimePermissionContinuation({
        store,
        checkpointer,
        runId,
        proposalHash: protectedProposalHash,
      })
      const context = createPermissionContinuationContext({
        runId,
        resolve: proof.resolve,
      })
      return {
        input: new Command({ resume: proof.resume }),
        configurable: { [PERMISSION_CONTINUATION_KEY]: context },
      }
    },
    async prepareExecution(threadId) {
      const store = await backend.openThread(threadId, false)
      if (!store) throw new ProtocolError("storage_unavailable")
      const snapshot = await store.snapshot(),
        thread = snapshot.thread
      const run = snapshot.runs.find((row) => row.run.run_id === thread?.currentRunId)
      const selected = snapshot.inbox.filter(
        (entry) => entry.kind === "rule_intent" && entry.runId === run?.run.run_id,
      )
      let outcome: "ready" | "refused" = "ready"
      const answered = snapshot.pending.filter(
        (item) =>
          item.ownerRunId === run?.metadata.previousRunId && item.disposition === "answered",
      )
      if (thread && run?.metadata.phase === "accepted")
        for (const pending of answered) {
          if (
            !pending.proposal ||
            protectedProposalHash(pending) !== pending.input.data.b4.proposalHash
          ) {
            outcome = "refused"
            break
          }
          if (pending.decision === "deny") continue
          const configured = await options.resolvePermissions?.({
            thread,
            run,
            pending,
          })
          if (configured) {
            await configured.load()
            if (
              configured.mode !== "bypass" &&
              configured.match(
                pending.proposal.rule.tool,
                permissionCandidateForRequest(
                  (pending.input.data.payload as PermissionPayloadV1).request,
                ),
              ) === "deny"
            ) {
              outcome = "refused"
              break
            }
          }
        }
      if (outcome === "ready" && thread && run?.metadata.phase === "accepted")
        for (const entry of selected) {
          const payload = entry.payload as RuleIntentPayload
          if (!payload?.intent || !Array.isArray(payload.bindings) || !payload.bindings.length) {
            outcome = "refused"
            break
          }
          for (const binding of payload.bindings) {
            const pending = snapshot.pending.find(
              (row) =>
                row.input.data.interruptId === binding.inputId &&
                row.ownerRunId === binding.ownerRunId &&
                canonical(row.namespace) === canonical(binding.namespace) &&
                row.input.data.b4.proposalHash === binding.proposalHash,
            )
            if (!pending?.proposal || protectedProposalHash(pending) !== binding.proposalHash) {
              outcome = "refused"
              break
            }
            const configured = await options.resolvePermissions?.({
              thread,
              run,
              pending,
            })
            if (!configured?.rememberedRules) {
              outcome = "refused"
              break
            }
            let applied: "applied" | "superseded"
            try {
              applied = await configured.rememberedRules.apply(payload.intent)
            } catch (error) {
              if (!(error instanceof RuleIntentConflictError)) throw error
              outcome = "refused"
              break
            }
            await options.failpoint?.("afterRuleApply")
            if (
              applied !== "applied" ||
              payload.intent.rules.some(
                (rule) =>
                  configured.mode !== "bypass" &&
                  configured.match(rule.tool, rule.pattern) !== "allow",
              )
            ) {
              outcome = "refused"
              break
            }
          }
          if (outcome === "refused") break
        }
      const proof = Object.freeze({ kind: "permission_preparation" as const })
      preparations.set(proof, {
        threadId,
        generation: snapshot.scope.generation,
        runId: run?.run.run_id ?? null,
        entries: new Map(selected.map((entry) => [entry.entryId, canonical(entry.payload)])),
        pendingFacts: canonical(answered),
        outcome,
      })
      return proof
    },
    async completePreparation(tx, runId, preparation) {
      const proof = preparations.get(preparation)
      if (
        !proof ||
        proof.threadId !== tx.scope.threadId ||
        proof.generation !== tx.scope.generation ||
        proof.runId !== runId
      )
        return "deferred"
      const run = await tx.runs.get(runId)
      const answered = (await tx.pending.list()).filter(
        (item) =>
          item.ownerRunId === run?.metadata.previousRunId && item.disposition === "answered",
      )
      if (proof.pendingFacts !== canonical(answered)) return "deferred"
      const entries = (await tx.inbox.list()).filter(
        (entry) => entry.kind === "rule_intent" && entry.runId === runId,
      )
      if (
        entries.length !== proof.entries.size ||
        entries.some((entry) => proof.entries.get(entry.entryId) !== canonical(entry.payload))
      )
        return "deferred"
      for (const entry of entries)
        await tx.inbox.put({
          ...entry,
          status: proof.outcome === "ready" ? "applied" : "not_applied",
        })
      return proof.outcome
    },
    respond: (request, threadId, runId, body) =>
      respond(request, threadId, runId, body, "background"),
    respondRest: (request, threadId, runId, answer, controls, owningStream) =>
      respond(
        request,
        threadId,
        runId,
        "command" in answer ? answer.command : undefined,
        owningStream ? "rest_creation" : "background",
        controls,
        undefined,
        "command" in answer ? undefined : answer,
      ),
    respondNativeCreation: (request, threadId, runId, body, native) =>
      respond(request, threadId, runId, body, "native_creation", undefined, native),
  }
  services.add(service)
  return service
}
