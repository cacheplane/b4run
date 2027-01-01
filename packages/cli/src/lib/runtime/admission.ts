import { THREAD_ACCESS_METADATA_KEY, type ThreadAccessPolicy } from "@b4run/sdk"
import type {
  B4Command,
  B4RunStream,
  ReceiptV1,
  Run,
  RunReason,
  RuntimeCheckpointRecord,
  RuntimeOperationContext,
  RuntimeReceiptRecord,
  RuntimeRetainedOperation,
  RuntimeRunRecord,
  RuntimeStore,
  RuntimeThreadRecord,
  RuntimeTransaction,
} from "@b4run/sdk/agent-protocol"
import { retainedOperationAt } from "@b4run/sdk/internal/runtime-identity"
import { requestPrincipal } from "../dev/auth.js"
import type { AgentCatalog } from "../dev/protocol/catalog.js"
import { ProtocolError } from "../dev/protocol/errors.js"
import {
  normalizeProtocolInput,
  normalizeProtocolInputIdentity,
  type ProtocolBoundaryOptions,
} from "../dev/protocol/input.js"
import { mergePublicMessages, parsePublicMessages } from "../dev/protocol/messages.js"
import {
  matchesLiteralFilters,
  type ProtocolConfigPolicy,
  parseRequestMetadata,
  parseRunSearchMetadata,
  protocolRecord,
} from "../dev/protocol/metadata.js"
import { assertRequestGeneration, requestGeneration } from "../dev/protocol/request-generation.js"
import { frameEncoder } from "../dev/protocol/rest-frame.js"
import { parseProtocolRequest } from "../dev/protocol/validate.js"
import type { RuntimeRegistryEntry } from "../dev/runtime-registry-core.js"
import { createThreadAccessContext } from "../dev/thread-access.js"
import { makeProtocolThreadGate } from "../dev/thread-gate.js"
import { settleExecution } from "./executor.js"
import { appendLifecycle } from "./lifecycle.js"
import {
  acceptClientTools,
  awaitsClientTools,
  dropConsumedClientTools,
} from "./native-client-tools.js"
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
  liveReceiptAtRead,
  operationAuthorityFacts,
  operationPayload,
  operationRunAgents,
  rememberAdmissionBinding,
  replayOperationReceipt,
  replayRetainedOperation,
  runAuthorityFacts,
  sameOperationAuthority,
  subject,
  validateOperationRunAuthority,
  validateRetainedOperationCut,
  validateRetainedPermissionMap,
} from "./operation-ledger.js"
import { retireSupersededControls } from "./ownership.js"
import { captureProtectedSource } from "./protected-source.js"
import { publicRun } from "./public-run.js"
import { authorizeInheritedAgents, isPublicRevision } from "./state.js"
import {
  closeRuntimeAdmission,
  type RuntimeStorageHost,
  runtimeAdmissionOpen,
  runtimeStorageRegistration,
  temporaryCleanupPreparation,
} from "./storage-host.js"
import { checkAdmissionOutputs } from "./thread-projection.js"
import {
  checkpointAgentId,
  copyProtocolThread,
  createProtocolThreadReader,
} from "./thread-resources.js"
import { prepareWebhook, type WebhookService } from "./webhooks.js"

export type { AdmissionResult } from "./operation-ledger.js"

const services = new WeakSet<AdmissionService>()
/** Internal boot/request bridge; structural request objects are never services. */
export function isAdmissionService(value: AdmissionService): boolean {
  return services.has(value)
}

function isReboundHead(head: RuntimeCheckpointRecord | null | undefined, runId: string) {
  const payload = head?.payload as {
    kind?: unknown
    safeHead?: unknown
    reboundFrom?: { runId?: unknown }
  } | null
  return (
    head?.ownerRunId === null &&
    !head.namespace.length &&
    payload?.kind === "langgraph" &&
    payload.safeHead === true &&
    payload.reboundFrom?.runId === runId
  )
}

// Each of these ends was recorded by the process that ran the turn, after it stopped running
// it. The unfinished tasks can be retired, so the next message starts fresh from what was
// saved and no interrupted tool runs again. A lost owner (`execution_lost`) recorded nothing.
const resumableEnds: ReadonlySet<RunReason | undefined> = new Set<RunReason>([
  "user_stop",
  "client_disconnect",
  "server_shutdown",
  "execution_error",
])

/** The thread-policy operation a new turn is checked as, here and while preparing its source. */
export interface StoppedTurnAdmission {
  readonly operation: "run.create" | "run.agui"
  readonly resuming?: boolean
}

// Leave the transaction before loading an adapter. The second pass repeats every fence
// and receipt check against the original head before using this preparation.
class NeedsStoppedCheckpoint extends Error {
  constructor(readonly run: RuntimeRunRecord) {
    super("Stopped checkpoint requires preparation")
  }
}

export interface AdmissionServiceOptions {
  readonly prepareStoppedTurn?: (
    request: Request,
    store: RuntimeStore,
    threadId: string,
    run: RuntimeRunRecord,
    admission: StoppedTurnAdmission,
  ) => Promise<(tx: RuntimeTransaction) => Promise<unknown>>
  readonly webhooks?: WebhookService
  readonly historyKey?: CryptoKey
  readonly protocolLimits?: import("./protocol-limits.js").ProtocolLimits
  readonly isInspecting?: (threadId: string) => boolean
  readonly ensureAvailable?: (threadId: string, request: Request) => Promise<void>
  readonly storage: RuntimeStorageHost
  readonly deploymentId: string
  readonly policy?: ThreadAccessPolicy
  readonly catalog: (request: Request, agentId?: string) => Promise<AgentCatalog>
  readonly authorizeAgent: (request: Request, originalAgentId: string) => Promise<void>
  readonly supportsStateTransfer?: (agentId: string) => Promise<boolean>
  readonly resolveAgent: (route: RuntimeRegistryEntry) => Promise<{
    readonly boundary: ProtocolBoundaryOptions
    readonly config?: ProtocolConfigPolicy
    readonly defaults?: Readonly<Record<string, unknown>>
  }>
  readonly now?: () => string
  /** Internal failure injection at the actual transaction/ack boundary. */
  readonly failpoint?: (point: "beforeCommit" | "afterCommit") => void | Promise<void>
}
interface ForkSelection {
  readonly sourceThreadId: string
  readonly checkpointId: string
  readonly generation: string
  readonly revision: number
  readonly currentRunId: string | null
  readonly pausedGeneration: string | null
}
export interface AdmissionService {
  admitFork(
    request: Request,
    sourceThreadId: string,
    command: Extract<B4Command, { method: "state.fork" }>,
  ): Promise<AdmissionResult>
  admit(request: Request, body: unknown): Promise<AdmissionResult>
  /** Server-selected creation entrypoints; current HTTP/native assembly is B1. */
  admitRestCreation(request: Request, body: unknown): Promise<AdmissionResult>
  admitNativeCreation(
    request: Request,
    body: unknown,
    native?: NativeSubmission,
  ): Promise<AdmissionResult>
  searchRuns(request: Request, query: unknown): Promise<readonly Run[]>
  /** Stop accepting new work; exact already-committed receipts remain readable. */
  close(): void
}
function deterministicThread(key: string): string {
  const bytes = hash(key).slice(0, 32).split("")
  bytes[12] = "4"
  bytes[16] = "8"
  const h = bytes.join("")
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}
const mechanicalKeys = ["on_disconnect", "on_completion", "if_not_exists", "stream_mode"] as const
/** Compare protocol semantics before adapter/schema processing, using the
 * original target and defaults. The separate resolved execution input remains
 * immutable but is never used as a substitute for normalizing this candidate. */
function protocolOperationIdentity(
  incoming: B4RunStream,
  raw: Record<string, unknown>,
  original: Readonly<Record<string, unknown>>,
  facts: RuntimeOperationContext["normalization"],
): Record<string, unknown> {
  const { input: _input, messages: _messages, config: _config, ...fields } = incoming
  return operationPayload({
    ...fields,
    ...Object.fromEntries(
      mechanicalKeys.map((key) => [
        key,
        Object.hasOwn(raw, key) ? incoming[key] : facts.mechanicalDefaults[key],
      ]),
    ),
    agent_id: incoming.agent_id ?? original.agent_id,
    thread_id: incoming.thread_id ?? original.thread_id,
    input: normalizeProtocolInputIdentity(incoming.input, {
      messagesSupported: facts.messages,
      ...(incoming.messages !== undefined ? { messages: incoming.messages } : {}),
    }),
    config: { ...facts.configDefaults, ...(incoming.config ?? {}) },
  })
}
async function replayReceipt(
  tx: RuntimeTransaction,
  record: RuntimeReceiptRecord,
  incoming: B4RunStream,
  raw: Record<string, unknown>,
  ownerKey: string,
  storage: RuntimeStorageHost,
  authorize: (agentId: string) => Promise<void>,
): Promise<AdmissionResult> {
  // The caller has already authorized its Agent and actual Thread. A record
  // without private operation context cannot yield any Run/result or replay.
  if (!record.operation) throw new ProtocolError("receipt_expired")
  const owner = await tx.thread.get()
  if (!owner) throw new ProtocolError("not_found")
  await authorizeInheritedAgents(owner, authorize)
  await authorizeCurrentOperation(tx, record, authorize)
  return rememberAdmissionBinding(
    await replayOperationReceipt(tx, record, ownerKey, (operation) =>
      protocolOperationIdentity(incoming, raw, operation.resolved, operation.normalization),
    ),
    storage,
    tx.scope.generation,
    record.operation?.binding,
  )
}
/** All accepted work is durable before acknowledgement. No model, graph,
 * provider or transport publication runs inside this service. */
export function createAdmissionService(options: AdmissionServiceOptions): AdmissionService {
  const backend = runtimeStorageRegistration(options.storage)
  const now = options.now ?? (() => new Date().toISOString())
  const scopeKey = (request: Request) =>
    hash(createThreadAccessContext(options.deploymentId, requestPrincipal(request)))
  async function admit(
    request: Request,
    body: unknown,
    bindingKind: NonNullable<RuntimeOperationContext["binding"]>["kind"],
    fork?: ForkSelection,
    native?: NativeSubmission,
  ): Promise<AdmissionResult> {
    const raw = protocolRecord(body)
    // Protected config/wire shape is always checked, independently of mutable
    // route schema/defaults. Reconciliation later uses original resolved data.
    const configurable =
      raw.config && typeof raw.config === "object" && !Array.isArray(raw.config)
        ? (raw.config as Record<string, unknown>).configurable
        : undefined
    const safePolicy = {
      allowedKeys:
        configurable && typeof configurable === "object" ? Object.keys(configurable) : [],
    }
    const normalized = parseProtocolRequest("run", body, {
      config: safePolicy,
    })
    // Detached wire facts cannot be changed by new-operation schema/adapter
    // callbacks, including while another request commits its receipt.
    const identityRequest: B4RunStream = JSON.parse(
      JSON.stringify(
        fork
          ? {
              ...normalized,
              fork: {
                sourceThreadId: fork.sourceThreadId,
                generation: fork.generation,
                checkpointId: fork.checkpointId,
              },
            }
          : native
            ? { ...normalized, nativeBodyHash: native.bodyHash }
            : normalized,
      ),
    )
    const rawShape = Object.fromEntries(Object.keys(raw).map((key) => [key, true]))
    const metadata = normalized.metadata ?? {}
    const envelope =
      metadata.b4 === undefined ? { v: 1 as const } : parseRequestMetadata(metadata.b4)
    const token = native?.input.runId ?? envelope.submissionId ?? crypto.randomUUID()
    const submissionKind = native ? ("agui" as const) : ("b4" as const)
    const ownerKey = scopeKey(request)
    const principal = requestPrincipal(request)
    const requestedThread = normalized.thread_id
    const operationId = hash([ownerKey, "run.create", requestedThread ?? null, token])
    const threadId = requestedThread ?? deterministicThread(operationId)
    const method = fork ? "state.fork" : "run.create"
    const operationThreadId = fork?.sourceThreadId ?? threadId
    const receiptKey = (generation: string) =>
      native
        ? nativeReceiptId(ownerKey, threadId, native.agentId, token, generation)
        : hash([ownerKey, method, operationThreadId, token])
    const gate = makeProtocolThreadGate(options.policy, request, {
      deploymentId: options.deploymentId,
    })
    const reconcile = async (): Promise<AdmissionResult | undefined> => {
      const candidates = await backend.searchOperations({
        scopeKey: ownerKey,
        submissionId: token,
        submissionKind,
        operationThreadId,
        method,
      })
      const existing = candidates.find(
        (candidate) =>
          candidate.receiptId === receiptKey(candidate.scope.generation) &&
          (!native || candidate.thread),
      )
      if (!existing) return undefined
      assertRequestGeneration(request, existing.scope)
      const receiptId = existing.receiptId
      const authorizeCandidate = async (minimal: typeof existing) => {
        const subjectRow = minimal.thread ?? minimal.retainedSubject
        if (subjectRow)
          await authorizeInheritedAgents(subjectRow, (id) => options.authorizeAgent(request, id))
        if (minimal.agentId) await options.authorizeAgent(request, minimal.agentId)
        for (const agent of operationRunAgents(minimal.operationAuthority))
          await options.authorizeAgent(request, agent)
        const decision = await gate({
          action: "update",
          operation: native ? "run.agui" : "run.create",
          ...(native ? { resuming: native.input.messages.at(-1)?.role === "tool" } : {}),
          threadId,
          ...subject(minimal.thread ?? minimal.retainedSubject, minimal.provenance),
        })
        if (!decision.ok) throw new ProtocolError("not_found")
        validateOperationRunAuthority(minimal.scope.threadId, minimal.operationAuthority)
      }
      const replayRetained = async (minimal: typeof existing): Promise<AdmissionResult> => {
        if (!minimal.retainedSubject || minimal.scope.threadId !== threadId)
          throw new ProtocolError("not_found")
        await authorizeCandidate(minimal)
        await authorizeRetainedOperation(
          threadId,
          minimal.agentId,
          minimal.operationAuthority,
          minimal.retainedSubject,
          (id) => options.authorizeAgent(request, id),
          async () =>
            (
              await gate({
                action: "update",
                operation: native ? "run.agui" : "run.create",
                ...(native ? { resuming: native.input.messages.at(-1)?.role === "tool" } : {}),
                threadId,
                ...subject(minimal.retainedSubject, minimal.provenance),
              })
            ).ok,
        )
        const facts = await backend.temporary?.readOperation({
          threadId,
          generation: minimal.scope.generation,
          receiptId,
        })
        if (!facts) throw new ProtocolError("receipt_expired")
        if (
          !(
            await gate({
              action: "update",
              operation: native ? "run.agui" : "run.create",
              ...(native ? { resuming: native.input.messages.at(-1)?.role === "tool" } : {}),
              threadId,
              ...subject(facts.subject),
            })
          ).ok
        )
          throw new ProtocolError("not_found")
        await authorizeRetainedOperation(
          threadId,
          typeof facts.receipt.operation?.resolved.agent_id === "string"
            ? facts.receipt.operation.resolved.agent_id
            : undefined,
          operationAuthorityFacts(facts.receipt, facts.runAuthority),
          facts.subject,
          (id) => options.authorizeAgent(request, id),
          async () =>
            (
              await gate({
                action: "update",
                operation: native ? "run.agui" : "run.create",
                ...(native ? { resuming: native.input.messages.at(-1)?.role === "tool" } : {}),
                threadId,
                ...subject(facts.subject),
              })
            ).ok,
        )
        return rememberAdmissionBinding(
          replayRetainedOperation(minimal, facts, ownerKey, (operation) =>
            protocolOperationIdentity(
              identityRequest,
              rawShape,
              operation.resolved,
              operation.normalization,
            ),
          ),
          options.storage,
          facts.scope.generation,
          facts.receipt.operation?.binding,
        )
      }
      if (existing.retainedSubject) return replayRetained(existing)
      await authorizeCandidate(existing)
      // Discovery exposes no receipt. Current C5 and original Agent authority
      // precede the authoritative scope binding and private receipt read.
      const store = await backend.openThread(threadId, false, existing.scope.generation)
      if (!store) {
        const fresh = (
          await backend.searchOperations({
            scopeKey: ownerKey,
            submissionId: token,
            submissionKind,
            operationThreadId,
            method,
          })
        ).find(
          (candidate) =>
            candidate.receiptId === existing.receiptId &&
            candidate.scope.threadId === threadId &&
            candidate.scope.generation === existing.scope.generation,
        )
        if (fresh?.retainedSubject) return replayRetained(fresh)
        throw new ProtocolError("submission_target_gone")
      }
      return store.transaction(async (tx) => {
        const row = await tx.thread.get()
        const auth = await gate({
          action: "update",
          operation: native ? "run.agui" : "run.create",
          ...(native ? { resuming: native.input.messages.at(-1)?.role === "tool" } : {}),
          threadId,
          ...subject(row, existing.provenance),
        })
        if (!auth.ok) throw new ProtocolError("not_found")
        if (tx.scope.generation !== existing.scope.generation)
          throw new ProtocolError("submission_target_gone")
        if (
          fork &&
          !(
            await gate({
              action: "update",
              operation: "state.fork.destination",
              threadId,
              ...subject(row, existing.provenance),
            })
          ).ok
        )
          throw new ProtocolError("not_found", { resource: "thread" })
        const record = await tx.receipts.get(receiptId)
        if (!record) throw new ProtocolError("receipt_expired")
        return replayReceipt(
          tx,
          record,
          identityRequest,
          rawShape,
          ownerKey,
          options.storage,
          (id) => options.authorizeAgent(request, id),
        )
      })
    }
    const previous = await reconcile()
    if (previous) {
      await options.failpoint?.("afterCommit")
      return previous
    }
    let result: AdmissionResult
    try {
      if (!runtimeAdmissionOpen(options.storage)) throw new ProtocolError("storage_unavailable")
      const current = await backend.readThread(threadId)
      if (!current) await options.ensureAvailable?.(threadId, request)
      const decision = await gate({
        action: current ? "update" : "create",
        operation: native ? "run.agui" : "run.create",
        ...(native ? { resuming: native.input.messages.at(-1)?.role === "tool" } : {}),
        threadId,
        ...subject(current),
      })
      if (!decision.ok) throw new ProtocolError("not_found")
      if (fork) {
        const expected = envelope.expected
        if (
          (expected?.generation && expected.generation !== fork.generation) ||
          (expected?.runId && expected.runId !== fork.currentRunId) ||
          (expected?.pausedGeneration && expected.pausedGeneration !== fork.pausedGeneration)
        )
          throw new ProtocolError("stale_generation")
        if (current) throw new ProtocolError("thread_exists")
      }
      if (!fork && !current && requestedThread && normalized.if_not_exists !== "create")
        throw new ProtocolError("not_found")
      if (current)
        await authorizeInheritedAgents(current, (id) => options.authorizeAgent(request, id))
      if (
        current?.headCheckpointId &&
        current.protectedMetadata.stateHead !== current.headCheckpointId
      ) {
        if (!current.currentRunId) throw new ProtocolError("storage_unavailable")
        const source = await backend.findRun?.(current.currentRunId)
        if (!source) throw new ProtocolError("storage_unavailable")
        await options.authorizeAgent(request, source.agentId)
        for (const agent of knownRunPermissionAgents(source.authority))
          await options.authorizeAgent(request, agent)
        if (
          !(
            await gate({
              action: "update",
              operation: native ? "run.agui" : "run.create",
              ...(native ? { resuming: native.input.messages.at(-1)?.role === "tool" } : {}),
              threadId,
              ...subject(source.subject),
            })
          ).ok
        )
          throw new ProtocolError("not_found")
        exactRunPermissionAgents(threadId, current.currentRunId, source.authority)
        if (source.scope.threadId !== threadId || source.scope.generation !== current.generation)
          throw new ProtocolError("stale_generation")
      }
      const webhook = await prepareWebhook(options.webhooks, request, normalized.webhook)
      const catalog = await options.catalog(request, normalized.agent_id)
      const route = catalog.select(normalized.agent_id)
      const middlewareContext = catalog.middlewareContext?.(route.assistantId)
      if (fork && route.mode !== "agent")
        throw new ProtocolError("not_supported", { feature: "fork" })
      const resolvedAgent = await options.resolveAgent(route)
      const originalMechanicalDefaults = parseProtocolRequest(
        "run",
        requestedThread === undefined ? {} : { thread_id: requestedThread },
      )
      const normalization: RuntimeOperationContext["normalization"] = {
        messages: resolvedAgent.boundary.adapter.messages !== undefined,
        mechanicalDefaults: Object.fromEntries(
          mechanicalKeys.map((key) => [key, originalMechanicalDefaults[key]]),
        ),
        configDefaults: JSON.parse(JSON.stringify(resolvedAgent.defaults ?? {})),
      }
      let identity: string
      try {
        identity = canonical(
          protocolOperationIdentity(
            identityRequest,
            rawShape,
            { agent_id: route.assistantId, thread_id: threadId },
            normalization,
          ),
        )
      } catch {
        throw new ProtocolError("invalid_argument")
      }
      if (normalized.config)
        parseProtocolRequest("run", body, {
          ...(resolvedAgent.config ? { config: resolvedAgent.config } : {}),
        })
      let input: unknown
      try {
        if (!fork || Object.hasOwn(normalized, "input"))
          input = normalizeProtocolInput(normalized.input, {
            ...resolvedAgent.boundary,
            ...(normalized.messages ? { messages: normalized.messages } : {}),
          })
      } catch {
        throw new ProtocolError("invalid_argument")
      }
      const durableInput: Exclude<Run["input"], undefined> =
        input === undefined ? null : JSON.parse(JSON.stringify(input))
      const { webhook: _destination, ...fields } = normalized
      const resolved = {
        ...fields,
        agent_id: route.assistantId,
        thread_id: threadId,
        input: durableInput,
        config: {
          ...(resolvedAgent.defaults ?? {}),
          ...(normalized.config ?? {}),
        },
      }
      if (
        resolved.on_completion === "delete" &&
        (!backend.temporary || !temporaryCleanupPreparation(options.storage))
      )
        throw new ProtocolError("not_supported")
      let rebind: ((tx: RuntimeTransaction) => Promise<unknown>) | undefined
      const accept = async (tx: RuntimeTransaction): Promise<AdmissionResult> => {
        assertRequestGeneration(request, tx.scope)
        let row = await tx.thread.get()
        if (!row) await options.ensureAvailable?.(threadId, request)
        if (native?.alias && row && row.protectedMetadata.nativeAlias !== native.alias)
          throw new ProtocolError("not_found")
        const recheck = await gate({
          action: row ? "update" : "create",
          operation: native ? "run.agui" : "run.create",
          ...(native ? { resuming: native.input.messages.at(-1)?.role === "tool" } : {}),
          threadId,
          ...subject(row),
        })
        if (!recheck.ok) throw new ProtocolError("not_found")
        const receiptId = receiptKey(tx.scope.generation)
        const existingReceipt = await tx.receipts.get(receiptId)
        if (existingReceipt) {
          const originalAgent = existingReceipt.operation?.resolved.agent_id
          if (typeof originalAgent === "string")
            await options.authorizeAgent(request, originalAgent)
          return replayReceipt(
            tx,
            existingReceipt,
            identityRequest,
            rawShape,
            ownerKey,
            options.storage,
            (id) => options.authorizeAgent(request, id),
          )
        }
        if (!runtimeAdmissionOpen(options.storage)) throw new ProtocolError("storage_unavailable")
        if (
          options.isInspecting?.(threadId) ||
          (await tx.executionOwner()) ||
          (await tx.maintenance.list()).some((job) => job.status !== "complete")
        )
          throw new ProtocolError("thread_busy")
        if (fork && (!row?.headCheckpointId || row.currentRunId || tx.scope.threadId !== threadId))
          throw new ProtocolError("storage_unavailable")
        if (
          !fork &&
          (row?.headCheckpointId !== current?.headCheckpointId ||
            row?.currentRunId !== current?.currentRunId)
        )
          throw new ProtocolError("stale_generation")
        const expected = fork ? undefined : envelope.expected
        if (
          (expected?.generation && expected.generation !== tx.scope.generation) ||
          (expected?.runId && expected.runId !== row?.currentRunId) ||
          (expected?.pausedGeneration && expected.pausedGeneration !== row?.pausedGeneration)
        )
          throw new ProtocolError("stale_generation")
        if (row?.currentRunId) {
          const active = await tx.runs.get(row.currentRunId)
          if (
            active &&
            (active.metadata.phase !== "settled" || active.metadata.continuation === "waiting")
          )
            throw new ProtocolError("thread_busy")
          if (
            active &&
            active.metadata.reason !== "completed" &&
            row.headCheckpointId &&
            row.protectedMetadata.stateHead !== row.headCheckpointId
          ) {
            const head = await tx.checkpoints.get(row.headCheckpointId)
            const payload = head?.payload as { kind?: unknown } | null
            if (
              payload?.kind === "langgraph" &&
              !isReboundHead(head, active.run.run_id) &&
              !awaitsClientTools(row, active.run.run_id)
            ) {
              if (
                !options.prepareStoppedTurn ||
                !resumableEnds.has(active.metadata.reason) ||
                active.metadata.continuation !== "closed" ||
                active.run.agent_id !== route.assistantId ||
                active.deleted
              )
                throw new ProtocolError("not_supported")
              if (!rebind) throw new NeedsStoppedCheckpoint(active)
              await rebind(tx)
              await dropConsumedClientTools(tx)
              row = await tx.thread.get()
              if (
                !row?.headCheckpointId ||
                row.currentRunId !== active.run.run_id ||
                row.headCheckpointId === current?.headCheckpointId ||
                !isReboundHead(await tx.checkpoints.get(row.headCheckpointId), active.run.run_id)
              )
                throw new ProtocolError("storage_unavailable")
            }
          }
        }
        const timestamp = now(),
          runId = crypto.randomUUID()
        if (row) await authorizeInheritedAgents(row, (id) => options.authorizeAgent(request, id))
        const { submission: acceptedNative, acknowledgement } = await acceptClientTools(
          row,
          native,
          ownerKey,
          "create",
        )
        const publicHead =
          row?.headCheckpointId && row.protectedMetadata.stateHead === row.headCheckpointId
        if (publicHead && row?.headCheckpointId) {
          const head = await tx.checkpoints.get(row.headCheckpointId)
          if (!head || !isPublicRevision(head) || head.projection?.agentId !== route.assistantId)
            throw new ProtocolError("not_supported")
          await options.authorizeAgent(request, route.assistantId)
        }
        if (fork && !publicHead) throw new ProtocolError("storage_unavailable")
        const protectedSource = publicHead
          ? null
          : await captureProtectedSource(tx, row, runId, (id) =>
              options.authorizeAgent(request, id),
            )
        const correlation = {
          ...(webhook ? { webhook: webhook.summary } : {}),
          v: 1 as const,
          generation: tx.scope.generation,
          turnId: runId,
          phase: "accepted" as const,
          continuation: "none" as const,
          submissionId: token,
          submissionKind,
          acceptedAt: timestamp,
          effectsUncertain: false,
        }
        const callerMetadata = Object.fromEntries(
          Object.entries(metadata).filter(([key]) => key !== "b4"),
        )
        const run: Run = {
          ...resolved,
          run_id: runId,
          created_at: timestamp,
          updated_at: timestamp,
          status: "pending",
          metadata: callerMetadata,
        }
        // The creation stream must fit its opening frame before accepting
        // the submission, including input and caller metadata absent from ASP.
        if (bindingKind === "rest_creation")
          frameEncoder(options.protocolLimits)("metadata", {
            run: { ...run, metadata: { ...run.metadata, b4: correlation } },
          })
        await tx.runs.put({
          run,
          ...(principal ? { principal } : {}),
          ...(middlewareContext ? { middlewareContext } : {}),
          metadata: correlation,
          namespace: [],
          preRunCheckpointId: row?.headCheckpointId ?? null,
          preRunState: {
            status: row?.thread.status ?? "idle",
            currentRunId: row?.currentRunId ?? null,
            ...(row?.thread.messages ? { messages: row.thread.messages } : {}),
            ...(row?.thread.values ? { values: row.thread.values } : {}),
            ...(row?.cleanupIntent ? { cleanupIntent: row.cleanupIntent } : {}),
          },
          result: null,
        })
        await webhook?.reserve(tx, runId, timestamp, [])
        if (protectedSource) await tx.protectedSources.put(protectedSource)
        const trustedProvenance = {
          deploymentId: options.deploymentId,
          ...(principal ? { principalId: principal.id } : {}),
          agentId: route.assistantId,
          namespace: [],
        }
        const messages =
          !acknowledgement && resolvedAgent.boundary.adapter.messages
            ? parsePublicMessages(
                Array.isArray((input as Record<string, unknown> | null)?.messages)
                  ? (input as Record<string, unknown>).messages
                  : (normalized.messages ?? []),
              )
            : []
        // An answer-only Run is already complete in this transaction. The
        // parked checkpoint and its owner stay selected for the final answer.
        const thread: RuntimeThreadRecord =
          acknowledgement && row
            ? {
                ...row,
                thread: { ...row.thread, updated_at: timestamp },
                revision: row.revision + 1,
                protectedMetadata: acknowledgement.calls
                  ? { ...row.protectedMetadata, nativeClientCalls: acknowledgement.calls }
                  : row.protectedMetadata,
              }
            : {
                thread: {
                  ...(row?.thread ?? {
                    thread_id: threadId,
                    created_at: timestamp,
                    metadata: decision.stamp
                      ? { [THREAD_ACCESS_METADATA_KEY]: decision.stamp }
                      : {},
                  }),
                  updated_at: timestamp,
                  status: "busy",
                  messages: mergePublicMessages(
                    parsePublicMessages(row?.thread.messages ?? []),
                    messages,
                  ),
                },
                generation: tx.scope.generation,
                revision: (row?.revision ?? 0) + 1,
                headCheckpointId: row?.headCheckpointId ?? null,
                currentRunId: runId,
                pausedGeneration: null,
                protectedMetadata: row?.protectedMetadata ?? {
                  provenance: trustedProvenance,
                  ...(native?.alias ? { nativeAlias: native.alias } : {}),
                },
                cleanupIntent: {
                  intentId: crypto.randomUUID(),
                  onCompletion: resolved.on_completion ?? "keep",
                },
              }
        await tx.thread.put(thread)
        // Recheck the actual stamped subject before committing a create.
        const createdGate = await gate({
          action: "update",
          operation: native ? "run.agui" : "run.create",
          ...(native ? { resuming: native.input.messages.at(-1)?.role === "tool" } : {}),
          threadId,
          ...subject(thread),
        })
        if (!createdGate.ok) throw new ProtocolError("not_found")
        if (!acknowledgement) {
          if (row?.currentRunId)
            await retireSupersededControls(tx, row.currentRunId, tx.scope.generation)
          await tx.inbox.put({
            entryId: crypto.randomUUID(),
            kind: "dispatch",
            runId,
            namespace: [],
            status: "accepted",
            payload: resolved,
            createdAt: timestamp,
          })
        }
        const acceptedEvent = await tx.journal.append({
          ownerRunId: runId,
          namespace: [],
          event: {
            type: "event",
            method: "custom",
            params: {
              namespace: [],
              timestamp: Date.parse(timestamp),
              data: {
                name: "b4.run",
                payload: {
                  ...correlation,
                  runId,
                  agentId: route.assistantId,
                  status: "pending",
                },
              },
            },
          },
        })
        let sourceSeq = acceptedEvent.seq
        for (const message of messages) {
          const next = ++sourceSeq
          await tx.journal.append({
            ownerRunId: runId,
            namespace: [],
            event: {
              type: "event",
              method: "custom",
              params: {
                namespace: [],
                timestamp: Date.parse(timestamp),
                data: {
                  name: "b4.activity",
                  payload: {
                    v: 1,
                    id: message.id ?? crypto.randomUUID(),
                    namespace: [],
                    turnId: runId,
                    runId,
                    type: "message",
                    state: "completed",
                    payload: message,
                    sourceSeq: next,
                    effectsUncertain: false,
                  },
                },
              },
            },
          })
        }
        await appendLifecycle(tx, run, [], "started", timestamp)
        if (acknowledgement) {
          if (acknowledgement.pendingIds.length)
            await tx.journal.append({
              ownerRunId: runId,
              namespace: [],
              event: {
                type: "event",
                method: "custom",
                params: {
                  namespace: [],
                  timestamp: Date.parse(timestamp),
                  data: {
                    name: "b4.agui",
                    payload: { type: "pending_client_tools", data: acknowledgement.pendingIds },
                  },
                },
              },
            })
          await settleExecution(tx, runId, { status: "success", reason: "completed" }, timestamp)
          const settled = await tx.runs.get(runId)
          if (!settled) throw new ProtocolError("storage_unavailable")
          await tx.runs.put({ ...settled, unwoundAt: timestamp })
        }
        const receipt: ReceiptV1 = {
          submissionId: token,
          submissionKind,
          runId,
          turnId: runId,
          acceptedAt: timestamp,
          replayed: false,
          disposition: "accepted",
        }
        await tx.receipts.put({
          receiptId,
          fingerprint: hash([ownerKey, method, identity, tx.scope.generation]),
          receipt,
          state: "accepted",
          operation: {
            protectedSource: protectedSource
              ? {
                  aliasId: protectedSource.aliasId,
                  digest: protectedSource.digest,
                }
              : null,
            binding: {
              kind: bindingKind,
              onDisconnect: resolved.on_disconnect ?? "cancel",
            },
            scopeKey: ownerKey,
            method,
            operationThreadId,
            targetRunId: runId,
            normalization,
            resolved: fork
              ? {
                  ...resolved,
                  forkContinuation: !Object.hasOwn(normalized, "input"),
                }
              : acceptedNative && !acknowledgement
                ? { ...resolved, native: acceptedNative }
                : resolved,
            provenance: fork
              ? { ...trustedProvenance, sourceThreadId: fork.sourceThreadId }
              : trustedProvenance,
          },
        })
        await checkAdmissionOutputs(tx, options, acceptedEvent.seq)
        await options.failpoint?.("beforeCommit")
        if (!runtimeAdmissionOpen(options.storage)) throw new ProtocolError("storage_unavailable")
        return rememberAdmissionBinding(
          {
            runId,
            threadId,
            responseMeta: { b4: { v: 1, receipt } },
            ...(bindingKind === "background" ? {} : { streamStartSeq: acceptedEvent.seq }),
            ...(acknowledgement ? { settledOnAdmission: true as const } : {}),
          },
          options.storage,
          tx.scope.generation,
          {
            kind: bindingKind,
            onDisconnect: resolved.on_disconnect ?? "cancel",
          },
        )
      }
      if (fork) {
        result = await copyProtocolThread(
          options,
          request,
          fork.sourceThreadId,
          {
            destinationThreadId: threadId,
            checkpointId: fork.checkpointId,
            namespace: [],
            generation: fork.generation,
            revision: fork.revision,
          },
          accept,
        )
      } else {
        const bound = requestGeneration(request, threadId)
        const store = await backend.openThread(threadId, bound === undefined, bound)
        if (!store) throw new ProtocolError(bound ? "stale_generation" : "storage_unavailable")
        try {
          result = await store.transaction(accept)
        } catch (error) {
          if (!(error instanceof NeedsStoppedCheckpoint) || !options.prepareStoppedTurn) throw error
          rebind = await options.prepareStoppedTurn(
            request,
            store,
            threadId,
            error.run,
            native
              ? {
                  operation: "run.agui",
                  resuming: native.input.messages.at(-1)?.role === "tool",
                }
              : { operation: "run.create" },
          )
          result = await store.transaction(accept)
        }
      }
    } catch (error) {
      // Another transaction may have accepted the exact request while this
      // one awaited a mutable catalog/schema/default/head preflight. Its
      // receipt takes precedence over that now-obsolete failure.
      const accepted = await reconcile()
      if (!accepted) throw error
      result = accepted
    }
    await options.failpoint?.("afterCommit")
    return result
  }
  const service: AdmissionService = {
    close() {
      closeRuntimeAdmission(options.storage)
    },
    admit: (request, body) => admit(request, body, "background"),
    async admitFork(request, sourceThreadId, command) {
      const { checkpointId, config, input } = command.params
      const source = await createProtocolThreadReader(options)(
        request,
        sourceThreadId,
        "state.fork.source",
        async (_tx, cut) => {
          const selected = cut.checkpoints.find(
            (row) => row.state.checkpoint.checkpoint_id === checkpointId && !row.masked,
          )
          if (!selected) throw new ProtocolError("not_found", { resource: "checkpoint" })
          if (selected.namespace.length)
            throw new ProtocolError("not_supported", { feature: "fork" })
          return {
            agentId: checkpointAgentId(cut, checkpointId, []),
            sourceThreadId,
            checkpointId,
            generation: cut.scope.generation,
            revision: cut.revision,
            currentRunId: cut.thread.currentRunId,
            pausedGeneration: cut.thread.pausedGeneration,
          }
        },
      )
      const submissionId = command.b4?.submissionId ?? crypto.randomUUID()
      const destination = deterministicThread(
        hash([scopeKey(request), "state.fork", sourceThreadId, submissionId]),
      )
      return admit(
        request,
        {
          thread_id: destination,
          agent_id: source.agentId,
          metadata: { b4: { v: 1, ...command.b4, submissionId } },
          ...(Object.hasOwn(command.params, "input") ? { input } : {}),
          ...(config ? { config: { configurable: config } } : {}),
        },
        "background",
        source,
      )
    },
    admitRestCreation: (request, body) => admit(request, body, "rest_creation"),
    admitNativeCreation: (request, body, native) =>
      admit(request, body, "native_creation", undefined, native),
    async searchRuns(request, value) {
      const query = parseProtocolRequest("run.search", value)
      const { lookup, filters } = parseRunSearchMetadata(query.metadata ?? {})
      const gate = makeProtocolThreadGate(options.policy, request, {
        deploymentId: options.deploymentId,
      })
      const rows = new Map<string, Run>()
      const deadlines = new Map<string, number>()
      const matches = (run: Run) =>
        (!query.thread_id || query.thread_id === run.thread_id) &&
        (!query.agent_id || query.agent_id === run.agent_id) &&
        (!query.status || query.status === run.status) &&
        matchesLiteralFilters(run.metadata as Record<string, unknown>, filters)
      if (lookup) {
        const candidates = await backend.searchOperations({
          scopeKey: scopeKey(request),
          ...lookup,
        })
        // Current authorization precedes receipt reads, diagnostics, ambiguity
        // and pagination. Neither private candidate handles nor grants escape.
        const authorized = []
        for (const candidate of candidates) {
          // Native aliases expire with explicit Thread deletion.
          if (lookup.submissionKind === "agui" && !candidate.thread && !candidate.retainedSubject)
            continue
          if (candidate.retainedSubject) {
            try {
              await authorizeInheritedAgents(candidate.retainedSubject, (id) =>
                options.authorizeAgent(request, id),
              )
              await authorizeRetainedOperation(
                candidate.scope.threadId,
                candidate.agentId,
                candidate.operationAuthority,
                candidate.retainedSubject,
                (id) => options.authorizeAgent(request, id),
                async () =>
                  (
                    await gate({
                      action: "read",
                      operation: "run.receipt",
                      threadId: candidate.scope.threadId,
                      ...subject(candidate.retainedSubject, candidate.provenance),
                    })
                  ).ok,
              )
              authorized.push(candidate)
            } catch (error) {
              if (
                !(
                  error &&
                  typeof error === "object" &&
                  "code" in error &&
                  error.code === "not_found"
                )
              )
                throw error
            }
            continue
          }

          if (candidate.agentId) {
            try {
              if (candidate.thread)
                await authorizeInheritedAgents(candidate.thread, (id) =>
                  options.authorizeAgent(request, id),
                )
              await options.authorizeAgent(request, candidate.agentId)
              for (const agent of operationRunAgents(candidate.operationAuthority))
                await options.authorizeAgent(request, agent)
            } catch (error) {
              if (
                error &&
                typeof error === "object" &&
                "code" in error &&
                error.code === "not_found"
              )
                continue
              throw error
            }
          }
          const decision = await gate({
            action: "read",
            operation: "run.receipt",
            threadId: candidate.scope.threadId,
            ...subject(candidate.thread ?? candidate.retainedSubject, candidate.provenance),
          })
          if (decision.ok) {
            validateOperationRunAuthority(candidate.scope.threadId, candidate.operationAuthority)
            authorized.push(candidate)
          }
        }
        type LookupOutcome = {
          readonly identity: string
          readonly facts?: string
          readonly gone?: true
          readonly unavailable?: true
          readonly project?: () => Run
        }
        const operations = new Map<string, LookupOutcome>()
        let inconsistent = false
        for (const candidate of authorized) {
          // The storage scope is the actual Run's Thread, including for forks.
          // It can constrain that standard filter without collapsing distinct
          // original command targets that share this destination scope.
          if (query.thread_id && query.thread_id !== candidate.scope.threadId) continue
          const opaqueGone: LookupOutcome = {
            identity: canonical(["unavailable", candidate.scope, candidate.receiptId]),
            gone: true,
          }
          const lookupFacts = async (
            receipt: RuntimeReceiptRecord,
            actual: import("@b4run/sdk/agent-protocol").RuntimeRunRecord | undefined,
            source: RuntimeRetainedOperation | RuntimeTransaction,
          ): Promise<LookupOutcome | undefined> => {
            const operation = receipt.operation
            if (!operation?.method || !operation.operationThreadId || !operation.targetRunId)
              return { ...opaqueGone, unavailable: true }
            if (
              operation.method === "input.respond" &&
              operation.resolved.permissionAgents !== undefined
            ) {
              try {
                await authorizeSavedPermissionAgents(receipt, (id) =>
                  options.authorizeAgent(request, id),
                )
              } catch (error) {
                if (
                  error &&
                  typeof error === "object" &&
                  "code" in error &&
                  error.code === "not_found"
                )
                  return undefined
                throw error
              }
            }
            const identity = canonical([
              "operation",
              operation.method,
              operation.operationThreadId,
              operation.targetRunId,
            ])
            // The final permission check may have crossed the settlement deadline.
            const retained = "receipts" in source ? undefined : source
            if ("receipts" in source) receipt = await liveReceiptAtRead(source, receipt, actual)
            const { receiptId: _id, ...logicalFacts } = receipt
            // Compare receipt facts only. Two reads of the same Run may
            // legitimately observe different lifecycle projections.
            const facts = canonical(logicalFacts)
            if (!actual || actual.deleted || receipt.state === "retired")
              return { identity, facts, gone: true }
            // Other candidates may still require asynchronous policy checks.
            // Project only the winning operation after the last such await.
            return {
              identity,
              facts,
              project() {
                const current = retained
                  ? retainedOperationAt(retained, Date.now())
                  : { receipt, run: actual }
                if (!current.run) throw new ProtocolError("submission_target_gone")
                const run = publicRun(current.run)
                const state =
                  current.receipt.state === "accepted"
                    ? {
                        state: "accepted" as const,
                        receipt: { ...current.receipt.receipt, replayed: true },
                      }
                    : { state: "expired" as const }
                return {
                  ...run,
                  metadata: {
                    ...run.metadata,
                    b4: {
                      ...run.metadata.b4,
                      lookup: {
                        submissionId: lookup.submissionId,
                        submissionKind: lookup.submissionKind,
                        ...state,
                      },
                    },
                  },
                }
              },
            }
          }
          const readRetained = async (
            minimal: typeof candidate,
          ): Promise<LookupOutcome | undefined> => {
            if (!minimal.retainedSubject) return opaqueGone
            try {
              const check = (
                value: import("@b4run/sdk/agent-protocol").RuntimeRetainedSubject,
                agentId = minimal.agentId,
                authority = minimal.operationAuthority,
              ) =>
                authorizeRetainedOperation(
                  minimal.scope.threadId,
                  agentId,
                  authority,
                  value,
                  (id) => options.authorizeAgent(request, id),
                  async () =>
                    (
                      await gate({
                        action: "read",
                        operation: "run.receipt",
                        threadId: minimal.scope.threadId,
                        ...subject(value),
                      })
                    ).ok,
                )
              await check(minimal.retainedSubject)
              const facts = await backend.temporary?.readOperation({
                threadId: minimal.scope.threadId,
                generation: minimal.scope.generation,
                receiptId: minimal.receiptId,
              })
              if (!facts) return opaqueGone
              await check(
                facts.subject,
                typeof facts.receipt.operation?.resolved.agent_id === "string"
                  ? facts.receipt.operation.resolved.agent_id
                  : undefined,
                operationAuthorityFacts(facts.receipt, facts.runAuthority),
              )
              validateRetainedOperationCut(minimal, facts, scopeKey(request))
              return lookupFacts(facts.receipt, facts.run, facts)
            } catch (error) {
              if (
                error &&
                typeof error === "object" &&
                "code" in error &&
                error.code === "not_found"
              )
                return undefined
              throw error
            }
          }
          let result: LookupOutcome | undefined
          if (candidate.retainedSubject) result = await readRetained(candidate)
          else {
            const store = await backend.openThread(
              candidate.scope.threadId,
              false,
              candidate.scope.generation,
            )
            if (store)
              result = await store.transaction(async (tx): Promise<LookupOutcome | undefined> => {
                const row = await tx.thread.get()
                const decision = await gate({
                  action: "read",
                  operation: "run.receipt",
                  threadId: candidate.scope.threadId,
                  ...subject(row, candidate.provenance),
                })
                if (!decision.ok) return undefined
                if (tx.scope.generation !== candidate.scope.generation) return opaqueGone
                const receipt = await tx.receipts.get(candidate.receiptId)
                if (!receipt) return undefined
                try {
                  const facts = await authorizeCurrentOperation(tx, receipt, (id) =>
                    options.authorizeAgent(request, id),
                  )
                  if (!sameOperationAuthority(facts, candidate.operationAuthority))
                    throw new ProtocolError("storage_unavailable")
                } catch (error) {
                  if (error instanceof ProtocolError && error.code === "not_found") return undefined
                  throw error
                }
                const owner = await tx.runs.get(receipt.receipt.runId)
                return lookupFacts(receipt, owner, tx)
              })
            else {
              const fresh = (
                await backend.searchOperations({
                  scopeKey: scopeKey(request),
                  ...lookup,
                })
              ).find(
                (row) =>
                  row.receiptId === candidate.receiptId &&
                  row.scope.threadId === candidate.scope.threadId &&
                  row.scope.generation === candidate.scope.generation,
              )
              result = fresh?.retainedSubject ? await readRetained(fresh) : opaqueGone
            }
          }
          if (!result) continue
          const previous = operations.get(result.identity)
          if (previous && previous.facts !== result.facts) inconsistent = true
          operations.set(result.identity, {
            ...previous,
            ...result,
            ...(previous?.gone ? { gone: true } : {}),
          })
        }
        // Reconciliation is about logical operations, not display rows. Decide
        // ambiguity before selecting accepted/expired/gone, applying mutable
        // per-Run filters, deduplicating public Runs or paginating.
        if (operations.size > 1) throw new ProtocolError("submission_ambiguous")
        if (inconsistent) throw new ProtocolError("storage_unavailable")
        for (const operation of operations.values()) {
          if (operation.unavailable) throw new ProtocolError("storage_unavailable")
          if (operation.gone) throw new ProtocolError("submission_target_gone")
          const run = operation.project?.()
          if (run && matches(run)) rows.set(run.run_id, run)
        }
      } else {
        for (const thread of await backend.listThreads()) {
          const id = thread.thread.thread_id
          if (query.thread_id && query.thread_id !== id) continue
          const auth = await gate({
            action: "read",
            operation: "run.search",
            threadId: id,
            ...subject(thread),
          })
          if (!auth.ok) continue
          const store = await backend.openThread(id, false)
          if (!store) continue
          await store.transaction(async (tx) => {
            const actual = await tx.thread.get()
            const recheck = await gate({
              action: "read",
              operation: "run.search",
              threadId: id,
              ...subject(actual),
            })
            if (!recheck.ok) return
            const receipts = await tx.receipts.list()
            for (const row of await tx.runs.list()) {
              if (row.deleted || typeof row.run.agent_id !== "string") continue
              try {
                if (!actual) return
                await authorizeInheritedAgents(actual, (id) => options.authorizeAgent(request, id))
                await options.authorizeAgent(request, row.run.agent_id)
                const authority = runAuthorityFacts(
                  row,
                  receipts,
                  await tx.nativeNamespaces.list(),
                  await tx.protectedSources.list(),
                )
                for (const agent of knownRunPermissionAgents(authority))
                  await options.authorizeAgent(request, agent)
                exactRunPermissionAgents(id, row.run.run_id, authority)
              } catch (error) {
                if (
                  error &&
                  typeof error === "object" &&
                  "code" in error &&
                  error.code === "not_found"
                )
                  continue
                throw error
              }
              const run = publicRun(row)
              if (matches(run)) rows.set(run.run_id, run)
            }
          })
        }
      }
      if (!lookup && backend.temporary)
        for (const retained of await backend.temporary.listRuns()) {
          const row = retained.record,
            id = retained.scope.threadId
          if (query.thread_id && query.thread_id !== id) continue
          if (row.deleted || !row.run.agent_id || !backend.findRun) continue
          const candidate = await backend.findRun(row.run.run_id)
          if (
            candidate?.location !== "retained" ||
            candidate.expired ||
            candidate.scope.threadId !== id ||
            candidate.scope.generation !== retained.scope.generation ||
            candidate.agentId !== row.run.agent_id ||
            row.run.thread_id !== id ||
            row.metadata.generation !== retained.scope.generation
          )
            continue
          const allowedThread = async () =>
            (
              await gate({
                action: "read",
                operation: "run.search",
                threadId: id,
                ...subject(candidate.subject),
              })
            ).ok &&
            (
              await gate({
                action: "read",
                operation: "run.search",
                threadId: id,
                ...subject(retained.subject),
              })
            ).ok
          try {
            await authorizeInheritedAgents(candidate.subject, (id) =>
              options.authorizeAgent(request, id),
            )
            await authorizeInheritedAgents(retained.subject, (id) =>
              options.authorizeAgent(request, id),
            )
            await options.authorizeAgent(request, row.run.agent_id)
            let agents: readonly string[]
            try {
              agents = knownRunPermissionAgents(candidate.authority)
            } catch {
              if (!(await allowedThread())) continue
              throw new ProtocolError("storage_unavailable")
            }
            for (const agent of agents) await options.authorizeAgent(request, agent)
            try {
              exactRunPermissionAgents(id, row.run.run_id, candidate.authority)
              exactRunPermissionAgents(id, row.run.run_id, {
                ...candidate.authority,
                turnId: row.metadata.turnId,
                previousRunId: row.metadata.previousRunId ?? null,
              })
              validateRetainedPermissionMap(id, row.run.run_id, agents, candidate.subject)
              validateRetainedPermissionMap(id, row.run.run_id, agents, retained.subject)
            } catch (error) {
              if (error instanceof ProtocolError && error.code === "not_found") continue
              if (!(await allowedThread())) continue
              throw new ProtocolError("storage_unavailable")
            }
            if (!(await allowedThread())) continue
          } catch (error) {
            if (error && typeof error === "object" && "code" in error && error.code === "not_found")
              continue
            throw error
          }
          deadlines.set(row.run.run_id, Date.parse(retained.retainedUntil))
          const run = publicRun(row)
          if (matches(run)) rows.set(run.run_id, run)
        }
      const offset = query.offset ?? 0
      const now = Date.now()
      return [...rows.values()]
        .filter((run) => (deadlines.get(run.run_id) ?? Infinity) > now)
        .sort(
          (a, b) =>
            Date.parse(b.created_at) - Date.parse(a.created_at) || a.run_id.localeCompare(b.run_id),
        )
        .slice(offset, offset + (query.limit ?? 10))
    },
  }
  services.add(service)
  return Object.freeze(service)
}
