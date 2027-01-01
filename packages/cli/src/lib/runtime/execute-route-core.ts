import {
  bindMaterializedAgentRuntime,
  bindRuntimeChildReplayReader,
} from "@b4run/langchain/internal/runtime"
import type { RuntimeStore, RuntimeTransaction } from "@b4run/sdk/agent-protocol"
import { ProtocolError } from "../dev/protocol/errors.js"
import { makeProtocolThreadGate } from "../dev/thread-gate.js"
import type { AdmissionServiceOptions, StoppedTurnAdmission } from "./admission.js"
import {
  enlistRuntimeAdministrativeSource,
  runtimeCheckpointOwner,
  runtimeChildExecutionConfig,
  withRuntimeCheckpointTransaction,
} from "./checkpoint-saver.js"
import type { ExecutionHost } from "./executor.js"
import { childInputExecution } from "./inputs.js"
import {
  exactRunPermissionAgents,
  hash,
  knownRunPermissionAgents,
  runAuthorityFacts,
  subject,
} from "./operation-ledger.js"
import { verifyStoppedNativePermissionSource } from "./permissions.js"
import { acceptedInitialStoppedSource } from "./protected-source.js"
import type { RuntimeStorageHost } from "./storage-host.js"
import { runtimeStorageRegistration } from "./storage-host.js"
/** Only a currently owned native invocation may bind the original compiled graph. */
export async function bindProtocolAgentExecution(options: {
  readonly store: RuntimeStore
  readonly runId: string
  readonly checkpointer: BaseCheckpointSaver
  readonly entry: unknown
  readonly config: Readonly<Record<string, unknown>>
}): Promise<void> {
  const owner = runtimeCheckpointOwner(options.checkpointer)
  if (!owner || owner.store !== options.store || owner.runId !== options.runId)
    throw new ProtocolError("not_supported")
  await options.store.transaction(async (tx) => {
    const run = await tx.runs.get(options.runId),
      thread = await tx.thread.get()
    const config = options.config.configurable as Record<string, unknown> | undefined
    if (
      !run ||
      thread?.currentRunId !== options.runId ||
      run.metadata.phase !== "running" ||
      run.metadata.generation !== tx.scope.generation ||
      run.execution?.fence !== tx.scope.fence ||
      run.execution.ownerId !== (await tx.executionOwner())
    )
      throw new ProtocolError("stale_generation")
    if (
      !config ||
      config.thread_id !== tx.scope.threadId ||
      config.checkpoint_ns !== owner.namespace.join("|")
    )
      throw new ProtocolError("not_found")
    if (owner.namespace.length === 0) {
      if (thread.headCheckpointId !== run.preRunCheckpointId)
        throw new ProtocolError("stale_generation")
      const map = config.checkpoint_map
      if (map !== undefined) {
        if (
          !map ||
          typeof map !== "object" ||
          Array.isArray(map) ||
          Object.entries(map).some(
            ([namespace, checkpoint]) => namespace !== "" || checkpoint !== thread.headCheckpointId,
          )
        )
          throw new ProtocolError("stale_generation")
      }
    }
    if (config.checkpoint_id !== undefined) {
      const head = owner.namespace.length
        ? (
            await tx.nativeNamespaces.get(
              `namespace:${hash([tx.scope.threadId, tx.scope.generation, options.runId, owner.namespace])}`,
            )
          )?.checkpointId
        : thread.headCheckpointId
      if (config.checkpoint_id !== head) throw new ProtocolError("stale_generation")
    }
    // An accepted Stop does not revoke this still-running owner. Bind its exact
    // scope so the adapter can observe its managed soft signal before dispatch.
    let invocation = options.config
    if (owner.namespace.length === 0) {
      // Execution uses the accepted canonical head implicitly. Explicit native
      // own selectors enable replay and bypass completed-task write matching.
      const { checkpoint_id: _selected, checkpoint_map: _map, ...configurable } = config
      invocation = { ...options.config, configurable }
    }
    bindMaterializedAgentRuntime(options.entry, options.checkpointer, invocation)
  })
}
type RebindOptions = {
  readonly request: Request
  readonly store: RuntimeStore
  readonly runId: string
  readonly checkpointer: BaseCheckpointSaver
  readonly adapter: import("@b4run/sdk").BackendAdapter
  readonly entry: unknown
  readonly config: Readonly<Record<string, unknown>>
  readonly failpoint?: () => void | Promise<void>
  /** How the thread policy sees the new turn. Defaults to a plain `run.create`. */
  readonly admission?: StoppedTurnAdmission
} & Pick<AdmissionServiceOptions, "storage" | "deploymentId" | "policy" | "authorizeAgent">

export async function rebindStoppedCheckpoint(options: RebindOptions) {
  const apply = await prepareStoppedCheckpointRebind(options)
  return options.store.transaction(apply)
}

// Resolve authority before taking the writer lock. Admission can then retire tasks and grants
// in the same transaction as the new Run, or roll back both on any refusal.
export async function prepareStoppedCheckpointRebind(options: RebindOptions) {
  const candidate = await runtimeStorageRegistration(options.storage).findRun?.(options.runId)
  if (!candidate || candidate.location !== "live") throw new ProtocolError("not_found")
  const authorize = (id: string) => options.authorizeAgent(options.request, id)
  const admission = options.admission ?? { operation: "run.create" as const }
  const gate = makeProtocolThreadGate(options.policy, options.request, {
    deploymentId: options.deploymentId,
  })
  await authorize(candidate.agentId)
  for (const agent of knownRunPermissionAgents(candidate.authority)) await authorize(agent)
  if (
    !(
      await gate({
        action: "update",
        ...admission,
        threadId: candidate.scope.threadId,
        ...subject(candidate.subject),
      })
    ).ok
  )
    throw new ProtocolError("not_found")
  exactRunPermissionAgents(candidate.scope.threadId, options.runId, candidate.authority)
  const seen = new Set([options.runId])
  let previous = candidate.authority.previousRunId
  while (previous) {
    if (seen.has(previous)) throw new ProtocolError("storage_unavailable")
    seen.add(previous)
    const source = await runtimeStorageRegistration(options.storage).findRun?.(previous)
    if (
      !source ||
      source.scope.threadId !== candidate.scope.threadId ||
      source.scope.generation !== candidate.scope.generation
    )
      throw new ProtocolError("not_found")
    await authorize(source.agentId)
    for (const agent of knownRunPermissionAgents(source.authority)) await authorize(agent)
    if (
      !(
        await gate({
          action: "update",
          ...admission,
          threadId: source.scope.threadId,
          ...subject(source.subject),
        })
      ).ok
    )
      throw new ProtocolError("not_found")
    exactRunPermissionAgents(source.scope.threadId, previous, source.authority)
    previous = source.authority.previousRunId
  }
  const rebind = options.adapter.protocol?.rebindCheckpoint
  if (!rebind) throw new ProtocolError("not_supported")
  return async (tx: RuntimeTransaction) => {
    if (
      candidate.scope.threadId !== tx.scope.threadId ||
      candidate.scope.generation !== tx.scope.generation
    )
      throw new ProtocolError("not_found")
    const run = await tx.runs.get(options.runId),
      thread = await tx.thread.get()
    if (
      !run ||
      !thread ||
      thread.currentRunId !== options.runId ||
      run.metadata.phase !== "settled" ||
      run.metadata.continuation !== "closed" ||
      (await tx.executionOwner()) !== null ||
      (!run.unwoundAt && !run.ownershipLoss)
    )
      throw new ProtocolError("thread_busy")
    if (!run.run.agent_id) throw new ProtocolError("storage_unavailable")
    await authorize(run.run.agent_id)
    const authority = runAuthorityFacts(
      run,
      await tx.receipts.list(),
      await tx.nativeNamespaces.list(),
      await tx.protectedSources.list(),
    )
    for (const agent of knownRunPermissionAgents(authority)) await authorize(agent)
    if (
      !(
        await gate({
          action: "update",
          ...admission,
          threadId: tx.scope.threadId,
          ...subject(thread),
        })
      ).ok
    )
      throw new ProtocolError("not_found")
    exactRunPermissionAgents(tx.scope.threadId, options.runId, authority)
    for (const sourceId of seen) {
      if (sourceId === options.runId) continue
      const source = await tx.runs.get(sourceId)
      if (!source?.run.agent_id) throw new ProtocolError("not_found")
      await authorize(source.run.agent_id)
      const facts = runAuthorityFacts(
        source,
        await tx.receipts.list(),
        await tx.nativeNamespaces.list(),
        await tx.protectedSources.list(),
      )
      for (const agent of knownRunPermissionAgents(facts)) await authorize(agent)
      exactRunPermissionAgents(tx.scope.threadId, sourceId, facts)
    }
    const runHead = thread.headCheckpointId
      ? await tx.checkpoints.get(thread.headCheckpointId)
      : undefined
    if (!runHead) {
      if (
        run.metadata.startedAt === undefined &&
        run.preRunCheckpointId === null &&
        !run.metadata.previousRunId
      )
        return options.config
      throw new ProtocolError("not_supported")
    }
    if (runHead.namespace.length) throw new ProtocolError("not_supported")
    let origin = {
      checkpointId: runHead.state.checkpoint.checkpoint_id,
      checkpointOwnerRunId: options.runId,
      stoppedSource: null as import("@b4run/sdk/agent-protocol").RuntimeStoppedSourceProof | null,
    }
    const result = await withRuntimeCheckpointTransaction(
      options.checkpointer,
      options.store,
      tx,
      async () => {
        if (runHead.ownerRunId !== options.runId)
          origin = run.metadata.previousRunId
            ? await verifyStoppedNativePermissionSource(
                options.store,
                options.checkpointer,
                options.runId,
                tx,
              )
            : await acceptedInitialStoppedSource(tx, options.runId)
        await enlistRuntimeAdministrativeSource(options.checkpointer, options.store, tx)
        return rebind(options.entry, options.config)
      },
    )
    const head = (await tx.thread.get())?.headCheckpointId
    const safe = head ? await tx.checkpoints.get(head) : undefined
    if (
      !safe ||
      safe.ownerRunId !== null ||
      typeof safe.payload !== "object" ||
      safe.payload === null
    )
      throw new ProtocolError("storage_unavailable")
    await tx.checkpoints.put({
      ...safe,
      payload: {
        ...safe.payload,
        safeHead: true,
        reboundFrom: {
          runId: run.run.run_id,
          ...origin,
          reason: run.metadata.reason,
          effectsUncertain: !!(
            run.ownershipLoss?.effectsUncertain ||
            run.metadata.effectsUncertain ||
            (
              runHead.payload as {
                reboundFrom?: { effectsUncertain?: boolean }
              } | null
            )?.reboundFrom?.effectsUncertain ||
            (await tx.runs.get(origin.checkpointOwnerRunId))?.metadata.effectsUncertain
          ),
        },
      },
    })
    await options.failpoint?.()
    const timestamp = new Date().toISOString()
    const retiredOwners =
      origin.stoppedSource?.creatorMethod === "input.respond"
        ? [
            ...new Set([
              options.runId,
              ...origin.stoppedSource.path.flatMap((entry) =>
                entry.previousRunId ? [entry.previousRunId] : [],
              ),
            ]),
          ]
        : [options.runId]
    for (const pending of await tx.pending.list()) {
      if (pending.ownerRunId !== options.runId || pending.disposition !== "pending") continue
      const { grant: _grant, ...b4 } = pending.input.data.b4
      await tx.pending.put({
        ...pending,
        disposition: "retired",
        input: {
          ...pending.input,
          data: { ...pending.input.data, b4: { ...b4, status: "abandoned" } },
        },
      })
    }
    for (const grant of await tx.grants.list())
      if (
        retiredOwners.includes(grant.ownerRunId) &&
        grant.consumedByRunId === null &&
        (grant.expiresAt === null || grant.expiresAt > timestamp)
      )
        await tx.grants.put({ ...grant, expiresAt: timestamp })
    const current = await tx.thread.get()
    if (!current) throw new ProtocolError("storage_unavailable")
    const namespaces = await tx.nativeNamespaces.list()
    for (const owner of retiredOwners)
      for (const namespace of namespaces)
        if (namespace.runId === owner)
          await tx.nativeNamespaces.put({
            ...namespace,
            status: "retired",
            revision: current.revision + 1,
          })
    await tx.thread.put({ ...current, revision: current.revision + 1 })
    return result
  }
}

import { chainAdapter } from "@b4run/langchain"
import { graphAdapter, workflowAdapter } from "@b4run/langgraph"
import { isCooperativeStop } from "@b4run/sdk"
/**
 * The REQUEST-PATH core of route execution, with no `node:` imports of its
 * own — this is the module the `@b4run/cli/fetch` entry reaches (graph
 * purity is enforced by test/fetch-entry-purity.test.ts).
 *
 * Everything here runs off inputs the caller supplies: seeded route modules,
 * injected stores, a B4Config object, a boot route manifest. The
 * filesystem-backed resolutions those inputs replace (sqlite stores,
 * `.b4/permissions.json`, disk route/tool/state loads, `b4.config.ts`,
 * `AGENTS.md`-style markers) live in `execute-route.ts` and reach this module
 * only as an optional `bootFallbacks` bag. Absent a needed input AND absent
 * `bootFallbacks`, a resolution either fails loudly or degrades to a
 * documented default — which is which is enumerated per input on
 * `requireFallbacks` below, and is never a blanket rule.
 *
 * `execute-route.ts` re-exports this module's surface with
 * `bootFallbacks: nodeBootFallbacks` pre-applied, so every existing node
 * caller (CLI commands, the node HTTP server, the testing harness) keeps its
 * current behavior byte for byte.
 */

import {
  applyCapabilities,
  type B4Config,
  type CapabilityContribution,
  CLIENT_TOOL_PREFIX,
  type ClientToolDefinition,
  type ClientToolResumeValue,
  type CreateWorkspaceFsOptions,
  configureApprovalGrants,
  createAgentsMdMarker,
  createCapabilityRegistry,
  createClientToolStub,
  createMemoryMarker,
  createMemoryMdMarker,
  createPlanningMarker,
  createSkillsMarker,
  createSubagentsMarker,
  createWorkspaceFs,
  createWorkspaceMarker,
  type DescriptorRouteIndex,
  dispatchableSubagents,
  fitToTools,
  type MarkerFs,
  type MemoryStoreLike,
  type MemoryWritesMode,
  type ResolvedStateField,
  type ResolvedSubagent,
  type RouteDefinition,
  type RouteManifest,
  resolveGuardedSubagent,
  resolveSubagentRegistry,
  resolveToolScope,
  staticMarkerFs,
  textForTools,
  toolOrigin,
  wrapToolWithApproval,
  wrapToolWithConstraint,
} from "@b4run/core"
import {
  Command,
  defaultSummarize,
  defaultTokenCounter,
  executeAgentTurn,
  formatDroppedPartsWarning,
  type JsonSchemaResponseFormat,
  type ModalitySupport,
  materializeAgentGraph,
  type OffloadFn,
  OffloadStore,
  offloadToolOutput,
  pickDroppedPartsReport,
  type ResolvedSubagentGraph,
  type ResolvedSummarizationConfig,
  readModelProfile,
  resolveModalitySupport,
  resolveProvider,
  resolveReasoningConfig,
  type SubagentResolver,
  streamAgent,
  supportsJsonSchemaResponseFormat,
  unsupportedResponseFormatMessage,
} from "@b4run/langchain"
import type { FinalizeAnswer } from "@b4run/langchain/internal/runtime"
import { routeNamespaceKey } from "@b4run/memory/namespace"
import {
  createThreadPermissionsStore,
  type PermissionMode,
  type PermissionsStore,
} from "@b4run/permissions"
import type {
  ApprovalGrantMinter,
  AuthDefinition,
  B4Middleware,
  B4Principal,
  BackendActiveInput,
  ClientToolCallStore,
  ClientToolRecorder,
  InterruptGrantStore,
  ThreadAccessPolicy,
} from "@b4run/sdk"
import { type B4Agent, isB4Agent, normalizeApproveEntries, type WorkspaceFs } from "@b4run/sdk"
import type { ThreadsStore } from "@b4run/sqlite-storage"
import type { ExecBackend, FilesystemBackend } from "@b4run/workspace"
import type { RunnableConfig } from "@langchain/core/runnables"
import { isGraphBubbleUp, isGraphInterrupt } from "@langchain/langgraph"
import type { BaseCheckpointSaver } from "@langchain/langgraph-checkpoint"
import {
  normalizeProtocolInput,
  normalizeProtocolOutput,
  type ProtocolBoundaryOptions,
} from "../dev/protocol/input.js"
import { stripReservedThreadMetadata } from "../dev/thread-metadata.js"
import { type ResolvedAgentsMdConfig, resolveAgentsMdConfig } from "./agents-md-config.js"
import { AnswerWithholdingSaver } from "./answer-withholding-saver.js"
import { createB4Context } from "./b4-context.js"
import { checkToolNameUniqueness } from "./check-tool-name-uniqueness.js"
import { routeCheckpointer, routeNativeAgent } from "./checkpoint-route-provenance.js"
import { buildMemoryContext } from "./memory-context.js"
import { pureDirname, pureJoin } from "./pure-path.js"
import {
  extractToolNames,
  extractUserInputText,
  hasPendingInterrupt,
  type ResolvedEpisodesConfig,
  recordEpisode,
  resolveEpisodesFromConfig,
} from "./record-episode.js"
import {
  createRuntimeFailureResult,
  createRuntimeSuccessResult,
  formatErrorMessage,
  type RuntimeExecutionMode,
  type RuntimeExecutionResult,
} from "./result.js"
import { createRouteAssistantId, routeAddress, routeParamNames } from "./route-identity.js"
import type { LoadedRouteMemory } from "./route-memory-shape.js"
import type { NormalizedRouteModule } from "./route-module-shape.js"
import { loggedClass, loggedMessage } from "./run-failure-log.js"
import type { SandboxManager } from "./sandbox-manager.js"
import {
  applyScenarioToolOverrides,
  type ScenarioToolCallJournal,
  type ScenarioToolOverride,
} from "./scenario-tool-overrides.js"
import { type B4StaticModules, staticModulesMarkerFiles } from "./static-modules-core.js"
import type { StreamChunk } from "./stream-types.js"
import type { DiscoveredToolDefinition } from "./tool-shape.js"

/**
 * The filesystem-backed resolutions the request path falls back to when an
 * instance was not supplied. Implemented once, in `execute-route.ts`, as
 * `nodeBootFallbacks`; never imported from here (that would put `node:sqlite`,
 * `tsx` and `node:fs` back in the fetch graph). An edge runtime passes none
 * and supplies instances instead.
 */
export interface RuntimeBootFallbacks {
  /** `loadB4Config` — reads (or returns the memo for) `b4.config.ts`. */
  readonly loadConfig: (appRoot: string) => Promise<B4Config | undefined>
  /** The `src/middleware.ts` probe. */
  readonly loadMiddleware: (appRoot: string) => Promise<B4Middleware | undefined>
  /**
   * The `src/thread-access.ts` probe.
   *
   * OPTIONAL, unlike `loadMiddleware`, because this interface is exported: an
   * external embedder constructing the bag as an object literal would fail to
   * typecheck against a new required member. The cost is a silent-ungating
   * vector — `fallbacks` present, this absent, no disk probe, no manifest and
   * no error — which is paid for by the one boot line naming the resolution
   * source.
   */
  readonly loadThreadAccess?: (appRoot: string) => Promise<ThreadAccessPolicy | undefined>
  /**
   * Dynamic `src/auth.ts` probe. Optional for the same reason as
   * `loadThreadAccess`; an absent auth file resolves to undefined, and a
   * present one that cannot be bound throws B4_E3005.
   */
  readonly loadAuth?: (appRoot: string) => Promise<AuthDefinition | undefined>
  /** Per-route disk load: route module, tools, state fields, memory.ts. */
  readonly loadRouteModules: (options: {
    readonly appRoot: string
    readonly routeFile: string
    readonly routeId: string
  }) => Promise<PreparedRouteModules>
  /** `discoverRoutes` walk, memoized per appRoot. */
  readonly discoverRouteManifest: (appRoot: string) => Promise<RouteManifest>
  /** Canonical descriptor→routeIds multimap built from every route entry file. */
  readonly descriptorRouteIndex: (manifest: RouteManifest) => Promise<DescriptorRouteIndex>
  /** Loads a child route's model-facing description from its entry module. */
  readonly loadSubagentDescription: (route: RouteDefinition) => Promise<string>
  /** Default sqlite checkpointer at `<appRoot>/.b4/checkpoints.sqlite`. */
  readonly defaultCheckpointer: (appRoot: string) => BaseCheckpointSaver
  /** Default sqlite threads store at `<appRoot>/.b4/threads.sqlite`. */
  readonly defaultThreadsStore: (appRoot: string) => ThreadsStore
  /** Config checkpointer, else the default sqlite saver (boot-level resolution). */
  readonly resolveCheckpointer: (appRoot: string) => Promise<BaseCheckpointSaver>
  /**
   * Where approval grants record that they were consumed.
   *
   * OPTIONAL, like `loadThreadAccess` and for the same reason: this interface
   * is exported, and an external embedder constructing the bag as an object
   * literal must not fail to typecheck against a new required member. Absence
   * is NOT a silent ungating here — the park site fails closed under
   * `approvals.grants: "required"` whatever this returns, and the resume
   * endpoint answers `409 grant_unavailable` rather than falling through to
   * the pre-grant path.
   */
  readonly resolveInterruptGrantStore?: (
    appRoot: string,
  ) => Promise<InterruptGrantStore | undefined>
  /**
   * Where outstanding client tool calls are recorded (cacheplane/b4run#743).
   *
   * OPTIONAL for the same exported-interface reason as
   * `resolveInterruptGrantStore`. Absence is not an ungating: the AG-UI
   * handler answers `503 client_tool_store_unavailable` to any run that sends
   * client tools or answers a parked one, rather than parking a call nobody
   * could match. Returns `undefined` when no route opts in to client tools.
   */
  readonly resolveClientToolCallStore?: (
    appRoot: string,
  ) => Promise<ClientToolCallStore | undefined>
  /** Config threads store, else the default sqlite store (boot-level resolution). */
  readonly resolveThreadsStore: (appRoot: string) => Promise<ThreadsStore>
  /** Config permissions + `.b4/permissions.json` (boot-level resolution). */
  readonly resolvePermissionsStore: (appRoot: string) => Promise<PermissionsStore>
  /** Config + env mode + one `.b4/permissions.json` `load()`. */
  readonly buildPermissionsStore: (
    appRoot: string,
    permissions: B4Config["permissions"] | undefined,
  ) => Promise<PermissionsStore>
  /** Config store, else the default sqlite store at `<appRoot>/.b4/memory.sqlite`. */
  readonly resolveMemoryStore: (appRoot: string) => Promise<MemoryStoreLike>
  /** Memory write-governance mode from `b4.config.ts`. */
  readonly resolveMemoryWrites: (appRoot: string) => Promise<MemoryWritesMode>
  /** The per-server SandboxManager built from `config.sandbox`. */
  readonly resolveSandboxManager: (
    appRoot: string,
    options?: { built?: boolean; artifact?: unknown },
  ) => Promise<SandboxManager | undefined>
  /** Process-shared `localFilesystem()`. */
  readonly defaultFilesystem: () => FilesystemBackend
  /** Process-shared `localExec()` — the workspace capability's `runBash`. */
  readonly defaultExec: () => ExecBackend
  /** `<appRoot>/workspace` existence probe (gates tool-output offloading). */
  readonly hasWorkspaceDir: (appRoot: string) => boolean
  /** Node `MarkerFs` for the capability markers (AGENTS.md, skills, …). */
  readonly markerFs: MarkerFs
}

/**
 * Absent `bootFallbacks`, a resolution either THROWS or DEGRADES. Which is
 * which is a deliberate, per-input decision, not a blanket rule — this is the
 * complete list for both this module and `runtime-fetch-core.ts`.
 *
 * THROWS (via `requireFallbacks` here / `requireBoot` there) — the run cannot
 * be correct without it, so an edge deployment must inject it:
 *   - route modules for <routeId>   (this module; only on a cache miss, i.e.
 *                                    a route absent from the seeded manifest)
 *   - checkpointer                  (both modules)
 *   - threadsStore                  (both modules)
 *   - permissionsStore              (both modules)
 *   - memoryStore                   (both modules; only for a route with a
 *                                    memory.ts and no config `memory.store`)
 *   - workspace filesystem backend  (this module; no sandbox/config backend —
 *                                    thrown at the first `ctx.fs` operation,
 *                                    not at route preparation, so a route that
 *                                    never touches the workspace runs)
 *   - routeManifest                 (this module; no boot manifest threaded)
 *   - subagent descriptor map       (this module; no static modules threaded)
 *
 * DEGRADES to a documented default — each is optional by contract, so failing
 * the boot would be wrong:
 *   - `loadConfig`            → no B4Config; every config-derived setting
 *                               takes its documented default
 *   - `resolveMemoryWrites`   → "candidate" (the same default an app with no
 *                               `memory.writes` gets)
 *   - `markerFs`              → the manifest's bundled marker files when it
 *                               carries any (`staticMarkerFs`), else omitted
 *                               from `applyCapabilities`; an absent MarkerFs
 *                               means "no filesystem" by contract, so the
 *                               disk-backed markers contribute nothing
 *   - `hasWorkspaceDir`       → false ⇒ tool-output offloading stays off; it
 *                               is an optimization, not a capability the route
 *                               asked for (this also makes the offload store's
 *                               `defaultFilesystem` unreachable). Degrades only
 *                               when nothing ASKED for it: an app that set
 *                               `toolOutput` on a fallback-less runtime is
 *                               rejected at boot with B4_E1005 instead — see
 *                               `collectRuntimeCapabilityGaps`
 *   - `defaultFilesystem`/`defaultExec` AS `backendFactories` → omitted from
 *                               `applyCapabilities`; the workspace capability
 *                               then throws at TOOL-INVOCATION time unless a
 *                               sandbox/config backend was supplied. (The
 *                               `ctx.fs` handle above now behaves the same way
 *                               — see `resolveWorkspaceFsBackend`; it is
 *                               constructed unconditionally but resolves its
 *                               backend, or throws, at first USE.)
 *   - `loadMiddleware`        → no middleware (fetch-core)
 *   - `resolveSandboxManager` → no sandbox provider (fetch-core). Again only
 *                               when nothing asked: a `sandbox` block on a
 *                               fallback-less runtime with no injected
 *                               `sandboxManager` is B4_E1005 at boot
 *   - route `skills/`         → contribute nothing without a `markerFs`. The
 *                               edge manifest supplies one when the build
 *                               bundled the skill bodies, so those skills serve
 *                               normally. A route the BUILD recorded skills for
 *                               but bundled no bodies for is B4_E1005 at boot
 *                               (the manifest carries the names precisely
 *                               because nothing else at request time can tell
 *                               "had skills" from "had none")
 *
 * CONDITIONAL — one input, two answers, because the difference is the security
 * property rather than a preference:
 *   - `loadThreadAccess`      → absent policy file: degrades to "no gate", so an
 *                               app that never had one keeps today's behavior
 *                               exactly. Present policy file that cannot be
 *                               bound: THROWS B4_E3003 and fails the boot.
 *                               There is no path on which a policy the author
 *                               wrote resolves to "allow all".
 */
function requireFallbacks(
  fallbacks: RuntimeBootFallbacks | undefined,
  what: string,
): RuntimeBootFallbacks {
  if (fallbacks) return fallbacks
  throw new Error(
    `${what}: no instance provided and this runtime has no filesystem fallback — pass one via options (see the edge deployment docs).`,
  )
}

/**
 * The backend behind `ctx.fs`, resolved as late as it can be WITHOUT changing
 * what the node lane does.
 *
 * `ctx.fs` is built for every route execution, but the overwhelming majority of
 * routes never touch it. On node that costs nothing: `defaultFilesystem()` is a
 * process-wide memo that cannot fail, so it stays eager there and every
 * observable — including the one-construction-per-process guarantee
 * `lazy-node-backends.test.ts` pins — is unchanged.
 *
 * On a runtime with NO filesystem fallback the eager call was fatal. It threw
 * during route PREPARATION, i.e. a 500 on every agent turn of every deployed
 * worker, over a handle the turn never used — and `assertEdgeCapabilities`
 * rejects `backends.filesystem` (a live object cannot cross a build boundary),
 * so the emitted entry had no way to satisfy it either. Returning a thunk moves
 * the SAME throw with the SAME message from preparation to the first `ctx.fs`
 * operation: a route that genuinely reads the workspace still fails loudly and
 * by name, a route that does not now serves its turn. Nothing becomes a silent
 * no-op. (The agent-facing workspace TOOLS already defer exactly this way — see
 * `backendResolver` in core's workspace marker.)
 */
function resolveWorkspaceFsBackend(
  instance: FilesystemBackend | undefined,
  fallbacks: RuntimeBootFallbacks | undefined,
): FilesystemBackend | (() => FilesystemBackend) {
  if (instance) return instance
  if (fallbacks) return fallbacks.defaultFilesystem()
  // `fallbacks` is undefined here, so this thunk always throws — deliberately,
  // and through `requireFallbacks` so the message stays single-sourced.
  return () => requireFallbacks(fallbacks, "workspace filesystem backend").defaultFilesystem()
}

/**
 * What `Command({ resume })` delivers, keyed by interrupt id: a permission
 * decision, or a client tool's result. Internal only — the HTTP resume body
 * (`isB4ResumeBody`) still admits decisions alone; a client tool result
 * reaches a park only through the AG-UI handler's own resume.
 */
export type RouteResumePayload = Readonly<
  Record<string, "once" | "always" | "deny" | ClientToolResumeValue>
>

export function toAgentInput(input: unknown, resume?: RouteResumePayload): unknown {
  return resume === undefined ? input : new Command({ resume })
}

/**
 * Boot-resolved instances (optional, additive). When the HTTP layer passes
 * them, `prepareRouteExecution` skips its per-request fallback constructions
 * (sqlite opens) and its per-request permissions `load()`. When absent,
 * behavior is exactly as before — the testing harness drives
 * `streamResolvedRoute` directly with no stores and must stay unchanged.
 *
 * `permissionsStore` accepts either a loaded store (production: one boot-time
 * read) or an async factory (dev: re-load `.b4/permissions.json` on every
 * request so HITL "Always" grants written mid-process still apply — the one
 * deliberate per-request read kept).
 *
 * `memoryStore` is a lazy, memoized thunk (not an instance): the fetch
 * handler builds one `getMemoryStore()` at boot, shared by the
 * `/store/items*` HTTP routes and, when threaded down here, by the
 * memory capability — so the store opens at most once per process, on first
 * use, instead of once at boot (unconditionally) plus once per request.
 *
 * `routeManifest` is the boot-time manifest (the runtime registry's). When
 * threaded, no request re-walks the route tree, and the manifest's stable
 * object identity keeps the descriptor-route-map WeakMap warm. When absent
 * (harness direct-call path), a per-appRoot process-lifetime memo performs
 * the walk once instead of once per request.
 *
 * `staticModules` is the build-time module manifest, when the server booted
 * from one. When threaded, the subagents descriptor maps are derived from it
 * with zero entry-file imports (`getCachedStaticDescriptorMaps`) — the
 * static path's replacement for `buildDescriptorRouteMap`'s per-route
 * dynamic imports.
 *
 * Subagent turns inherit these instances from the dispatching turn: whatever
 * the HTTP layer resolved at boot is what every child preparation uses too. In particular,
 * under `permissionsMode: "boot"` the parent and its subagents share ONE
 * mutable PermissionsStore — a child's `addAllow` ("Always" grant) is
 * immediately visible to the parent and its later turns. That sharing is
 * deliberate: it matches the process-wide `.b4/permissions.json` semantics
 * the per-request path has always had, without the per-child re-read.
 * A thread whose sandbox carries its own permissions is the exception: each
 * preparation (the parent's and every child's) builds its own thread-scoped
 * store over the app's, so a child's "Always" goes to the thread's record and
 * the parent sees it at its next preparation, not immediately.
 *
 * `config` is an already-constructed B4Config. When present it IS the
 * config — `b4.config.ts` is never read (and no memo consulted).
 *
 * `bootFallbacks` is the node filesystem fallback bag. `execute-route.ts`
 * supplies it on every node call path; an edge runtime supplies none and gets
 * a clear error instead of a silent disk/sqlite access. It rides in this
 * interface so subagent re-entries inherit it with the rest of the boot state.
 */
export interface BootResolvedInstances {
  /** Registered shared-runtime installation. Staged until the ExecutionHost
   * replaces legacy Node owners; independent legacy stores never fill it. */
  readonly runtimeStorage?: RuntimeStorageHost
  /** Shared boot-owned dispatch service. R8 binds safe adapter execution before
   * standard/native bindings replace the legacy execution owners. */
  readonly executionHost?: ExecutionHost
  /** Trusted invocation-local owner boundary, never request config/input. */
  readonly activeInput?: BackendActiveInput
  readonly checkpointer?: BaseCheckpointSaver
  readonly threadsStore?: ThreadsStore
  readonly permissionsStore?: PermissionsStore | (() => Promise<PermissionsStore>)
  readonly memoryStore?: () => Promise<MemoryStoreLike>
  readonly routeManifest?: RouteManifest
  readonly staticModules?: B4StaticModules
  readonly config?: B4Config
  readonly bootFallbacks?: RuntimeBootFallbacks
}

export type PrepareRouteExecutionOptions = Omit<BootResolvedInstances, "checkpointer"> & {
  readonly appRoot: string
  readonly checkpointer?: BaseCheckpointSaver | false
  readonly isSubagent?: boolean
  readonly middlewareContext?: Readonly<Record<string, unknown>>
  /** Who started the run — see `B4ToolContext.principal`. */
  readonly principal?: B4Principal
  readonly routeFile: string
  readonly routeId: string
  /**
   * The route params a server resolved from the address of the request. When
   * set (even empty) they are the only ones author code sees. Absent for an
   * in-process run, whose params come from its input.
   */
  readonly routeParams?: Readonly<Record<string, string>>
  readonly routePath: string
  readonly signal?: AbortSignal
  readonly stopSignal?: AbortSignal
  readonly threadId?: string
  readonly sandboxManager?: SandboxManager
  /**
   * Sandbox scoping key, decoupled from `threadId` (the checkpoint identity).
   * When absent, the sandbox handle falls back to `threadId` — the top-route
   * case, where the two identities coincide.
   */
  readonly sandboxThreadId?: string
  readonly subagentDepth?: number
  /**
   * Client-provided tool definitions for this run (already envelope-
   * validated). Each becomes a `client_<name>` stub on an agent route; any
   * other route kind refuses them. Never inherited by subagents.
   */
  readonly clientTools?: readonly ClientToolDefinition[]
}

interface ScenarioRouteInvocation {
  readonly journal: ScenarioToolCallJournal
  readonly overrides: readonly ScenarioToolOverride[]
}

export async function executeResolvedRoute(
  options: BootResolvedInstances & {
    readonly appRoot: string
    readonly input: unknown
    /** Trusted adapter boundary for standard protocol callers; absent for native callers. */
    readonly protocol?: ProtocolBoundaryOptions
    readonly invocationConfig?: {
      readonly tags?: readonly string[]
      readonly recursionLimit?: number
    }
    readonly isSubagent?: boolean
    readonly middlewareContext?: Readonly<Record<string, unknown>>
    /** Who started the run — see `B4ToolContext.principal`. */
    readonly principal?: B4Principal
    readonly routeFile: string
    readonly routeId: string
    readonly routePath: string
    readonly sandboxManager?: SandboxManager
    /**
     * Sandbox scoping key, decoupled from the checkpoint `threadId`. Subagent
     * dispatch sets this to the PARENT thread id so the child resolves the same
     * SandboxHandle without inheriting the parent's LangGraph checkpoint thread.
     */
    readonly sandboxThreadId?: string
    readonly signal?: AbortSignal
    readonly stopSignal?: AbortSignal
    readonly threadId?: string
  },
): Promise<RuntimeExecutionResult> {
  return await executeRouteAtResolvedPath({
    ...options,
    isSubagent: options.isSubagent ?? false,
    startedAt: Date.now(),
  })
}

/** A raw StateGraph can be installed in the app's own LangGraph package,
 * so instanceof against the CLI's copy is not a reliable discriminator. Only
 * support an unbound compiled root with declared output channels. */
export function protocolCompiledAgent(entry: unknown) {
  if (isB4Agent(entry)) return undefined
  // An authored plain invoke function uses the existing agent adapter for
  // route params and user-message conversion. It owns no checkpoint or tools
  // beyond those supplied by normal route preparation.
  if (
    entry &&
    typeof entry === "object" &&
    (Object.getPrototypeOf(entry) === Object.prototype || Object.getPrototypeOf(entry) === null) &&
    Reflect.ownKeys(entry).length === 1 &&
    typeof Object.getOwnPropertyDescriptor(entry, "invoke")?.value === "function"
  )
    return { kind: "stateless" as const }
  const graph = entry as {
    lg_is_pregel?: unknown
    builder?: { compile?: unknown }
    invoke?: unknown
    getState?: unknown
    updateState?: unknown
    inputChannels?: unknown
    outputChannels?: unknown
    channels?: Record<string, unknown>
    config?: { configurable?: unknown }
    checkpointer?: unknown
    interruptBefore?: unknown
    interruptAfter?: unknown
  }
  if (
    graph?.lg_is_pregel !== true ||
    typeof graph.builder?.compile !== "function" ||
    typeof graph.invoke !== "function" ||
    typeof graph.getState !== "function" ||
    typeof graph.updateState !== "function" ||
    graph.inputChannels !== "__start__" ||
    !Array.isArray(graph.outputChannels) ||
    !graph.channels ||
    graph.outputChannels.some(
      (key) =>
        typeof key !== "string" ||
        key.startsWith("_") ||
        ["b4", "constructor", "prototype"].includes(key) ||
        !Object.hasOwn(graph.channels ?? {}, key),
    ) ||
    (Object.hasOwn(graph.channels, "messages") && !graph.outputChannels.includes("messages")) ||
    graph.checkpointer !== undefined ||
    graph.config?.configurable !== undefined ||
    graph.interruptBefore !== undefined ||
    graph.interruptAfter !== undefined
  )
    throw new ProtocolError("not_supported")
  return {
    kind: "compiled" as const,
    graph,
    outputChannels: graph.outputChannels as readonly string[],
  }
}

/** The application graph is shared. Pass coordinates to this one invocation,
 * never mutate its saver, default config, or the native AG-UI execution path. */
export async function invokeProtocolCompiledAgent(
  compiled: Extract<ReturnType<typeof protocolCompiledAgent>, { kind: "compiled" }>,
  options: {
    store: RuntimeStore
    runId: string
    agentId: string
    checkpointer: BaseCheckpointSaver
    signal: AbortSignal
    stopSignal: AbortSignal
    invocationConfig: { tags?: readonly string[]; recursionLimit?: number }
    input: unknown
    /** The run's middleware `after` decision, applied before the answer is saved. */
    finalizeAnswer?: FinalizeAnswer
  },
): Promise<void> {
  const owner = runtimeCheckpointOwner(options.checkpointer)
  if (
    !owner ||
    owner.store !== options.store ||
    owner.runId !== options.runId ||
    owner.namespace.length
  )
    throw new ProtocolError("not_supported")
  const { threadId, middleware, principal } = await options.store.transaction(async (tx) => {
    const thread = await tx.thread.get()
    const run = await tx.runs.get(options.runId)
    if (
      !run ||
      !thread ||
      run.execution?.ownerId !== (await tx.executionOwner()) ||
      run.execution?.fence !== tx.scope.fence ||
      run.metadata.phase !== "running" ||
      run.run.agent_id !== options.agentId ||
      thread.currentRunId !== options.runId ||
      run.preRunCheckpointId !== thread.headCheckpointId
    )
      throw new ProtocolError("stale_generation")
    if (thread.headCheckpointId) {
      const head = await tx.checkpoints.get(thread.headCheckpointId)
      if (!head?.ownerRunId || head.projection?.agentId !== options.agentId || head.masked)
        throw new ProtocolError("not_supported")
    }
    return {
      threadId: tx.scope.threadId,
      middleware: run.middlewareContext,
      principal: run.principal,
    }
  })
  const withheld = options.finalizeAnswer
    ? new AnswerWithholdingSaver(options.checkpointer, threadId)
    : undefined
  const invocation = {
    ...options.invocationConfig,
    ...(middleware ? { middleware } : {}),
    ...(principal ? { principal } : {}),
    signal: options.signal,
    stopSignal: options.stopSignal,
    durability: "sync",
    configurable: {
      thread_id: threadId,
      checkpoint_ns: "",
      __pregel_checkpointer: withheld ?? options.checkpointer,
    },
  }
  try {
    const result = await graphAdapter.execute(compiled.graph, options.input, invocation)
    if (result && typeof result === "object" && "__interrupt__" in result)
      throw new ProtocolError("not_supported")
  } catch (error) {
    // The run's own failure is what the caller gets. What could not be saved is
    // only missing from the thread, never there unchecked.
    await withheld?.abandon().catch((lost: unknown) => {
      const message = loggedMessage(lost)
      console.error(
        `B4.run could not save the steps of a failed run on ${options.agentId}: ${loggedClass(lost)}${message ? `: ${message}` : ""}`,
      )
    })
    throw error
  }
  if (options.finalizeAnswer) await withheld?.settle(options.finalizeAnswer)
}

export type MaterializeResolvedRouteGraphOptions = Omit<BootResolvedInstances, "checkpointer"> & {
  /** The run's middleware `after` decision, applied before the answer is saved. */
  readonly finalizeAnswer?: FinalizeAnswer
  readonly responseFormat?: JsonSchemaResponseFormat
  readonly appRoot: string
  readonly checkpointer?: BaseCheckpointSaver
  readonly middlewareContext?: Readonly<Record<string, unknown>>
  /** Who started the run — see `B4ToolContext.principal`. */
  readonly principal?: B4Principal
  readonly routeFile: string
  readonly routeId: string
  /** See {@link PrepareRouteExecutionOptions.routeParams}. */
  readonly routeParams?: Readonly<Record<string, string>>
  readonly routePath: string
  readonly sandboxManager?: SandboxManager
  readonly sandboxThreadId?: string
  readonly signal?: AbortSignal
  readonly stopSignal?: AbortSignal
  /**
   * The thread the graph is materialized for, when it is one thread's (the
   * AG-UI handler's close of abandoned client tool calls): prepared as that
   * thread's turn is, so the graph matches the one that parked. Omitted for a
   * deployment graph, which is thread-independent.
   */
  readonly threadId?: string
  /**
   * The client tools the run being materialized was prepared with, so the
   * graph (and so its checkpoint's tool set) matches the parked run's.
   */
  readonly clientTools?: readonly ClientToolDefinition[]
}

/**
 * Materializes an agent route through the same policy-aware preparation path
 * used by local execution. An omitted checkpointer leaves the root graph
 * unbound so the deployment runtime can provide it at invocation time.
 */
export async function materializeResolvedRouteGraph(
  options: MaterializeResolvedRouteGraphOptions,
): Promise<unknown> {
  const prepared = await prepareRouteExecution({
    ...options,
    checkpointer: options.checkpointer ?? false,
  })
  if (!prepared.ok) throw new Error(prepared.message)
  return await materializePreparedAgentGraph(
    prepared,
    options.middlewareContext,
    options.principal,
    options.activeInput,
    options.responseFormat,
    options.finalizeAnswer,
  )
}

/**
 * Invoke a resolved route with a stable thread ID, returning the final
 * execution result. Used by the AP `POST /runs/wait` endpoint.
 * Behaves identically to `executeResolvedRoute` but forwards `threadId` to
 * the agent-adapter so LangGraph parks state in the checkpointer.
 */
export async function invokeResolvedRoute(
  options: BootResolvedInstances & {
    readonly appRoot: string
    readonly input: unknown
    /** Trusted adapter boundary for standard protocol callers; absent for native callers. */
    readonly protocol?: ProtocolBoundaryOptions
    readonly middlewareContext?: Readonly<Record<string, unknown>>
    /** Who started the run — see `B4ToolContext.principal`. */
    readonly principal?: B4Principal
    readonly routeFile: string
    readonly routeId: string
    readonly routePath: string
    readonly sandboxManager?: SandboxManager
    /** Sandbox scoping key override — see `executeResolvedRoute`. */
    readonly sandboxThreadId?: string
    readonly signal?: AbortSignal
    readonly stopSignal?: AbortSignal
    readonly threadId?: string
  },
): Promise<RuntimeExecutionResult> {
  return await executeRouteAtResolvedPath({
    ...options,
    startedAt: Date.now(),
  })
}

export async function* streamResolvedRoute(
  options: BootResolvedInstances & {
    readonly appRoot: string
    readonly input: unknown
    /** Trusted adapter boundary for standard protocol callers; absent for native callers. */
    readonly protocol?: ProtocolBoundaryOptions
    readonly invocationConfig?: {
      readonly tags?: readonly string[]
      readonly recursionLimit?: number
    }
    readonly isSubagent?: boolean
    readonly middlewareContext?: Readonly<Record<string, unknown>>
    /** Who started the run — see `B4ToolContext.principal`. */
    readonly principal?: B4Principal
    /**
     * When set, the agent-adapter receives `Command({resume})`
     * as its input instead of the normal `input` field. Used by the resume
     * endpoint to replay a parked graph state after a permission interrupt.
     */
    /**
     * A JSON schema the root model's final message must match, from the
     * client's AG-UI envelope (`forwardedProps.responseSchema`). Bound on the root
     * model as the provider's native schema-constrained output, alongside the
     * route's tools; subagents never inherit it. Only an `agent` route on a
     * provider that can honor it may carry one — `checkRouteResponseFormatSupport`
     * is the request-time gate, and this path throws if it was skipped.
     */
    readonly responseFormat?: JsonSchemaResponseFormat
    /** The run's middleware `after` decision, applied before the answer is saved. */
    readonly finalizeAnswer?: FinalizeAnswer
    readonly resume?: RouteResumePayload
    readonly routeFile: string
    readonly routeId: string
    /** See {@link PrepareRouteExecutionOptions.routeParams}. */
    readonly routeParams?: Readonly<Record<string, string>>
    readonly routePath: string
    readonly sandboxManager?: SandboxManager
    /** Sandbox scoping key override — see `executeResolvedRoute`. */
    readonly sandboxThreadId?: string
    readonly signal?: AbortSignal
    readonly stopSignal?: AbortSignal
    /**
     * Stable per-conversation identifier forwarded to the agent-adapter as
     * LangGraph's `thread_id`. When set, `interrupt()` calls park graph
     * state in the checkpointer and the `/threads/:thread_id/resume`
     * endpoint can replay them.
     */
    readonly threadId?: string
    /**
     * Per-run approval-grant minter, forwarded to the agent-adapter, which
     * puts it in `config.configurable` for the park site to read. Optional,
     * like `threadId`: the HTTP layer supplies one, a direct caller (the
     * testing harness, an embedder) may not, and the park site decides what
     * that absence means under the configured mode.
     */
    readonly approvalGrantMinter?: ApprovalGrantMinter
    /**
     * Client-provided tool definitions for this run; see
     * `PrepareRouteExecutionOptions.clientTools`.
     */
    readonly clientTools?: readonly ClientToolDefinition[]
    /**
     * Per-run client tool recorder, forwarded to the agent-adapter, which puts
     * it in `config.configurable` for the client tool stubs to record their
     * parks through. A stub that parks without one throws.
     */
    readonly clientToolRecorder?: ClientToolRecorder
    /** Aborts when shutdown stops waiting for this route, to free its sandbox. */
    readonly abandoned?: AbortSignal
  },
): AsyncGenerator<StreamChunk> {
  const sandboxRunKey = options.sandboxThreadId ?? options.threadId
  const releaseSandbox = sandboxRunKey ? options.sandboxManager?.retain(sandboxRunKey) : undefined
  // Shutdown refuses to release sandboxes in use, which this one would stay.
  if (releaseSandbox) options.abandoned?.addEventListener("abort", releaseSandbox, { once: true })
  try {
    const startedAt = Date.now()
    const routeInput = options.protocol
      ? normalizeProtocolInput(options.input, options.protocol)
      : options.input
    const prepared = await prepareRouteExecution({
      ...options,
      isSubagent: options.isSubagent ?? false,
    })

    if (!prepared.ok) {
      if (prepared.unsupportedRequest) throw new UnsupportedRequestError(prepared.message)
      throw new Error(prepared.message)
    }

    const {
      normalized,
      tools,
      stateFields,
      promptFragments,
      streamTransformers,
      subagentResolver,
      checkpointer,
      offload,
      summarization,
      workspaceFs,
      sandboxed,
      bypassCache,
    } = prepared

    if (options.responseFormat) {
      const unsupported = responseFormatSupport(options.routeId, normalized)
      if (unsupported) throw new UnsupportedRequestError(unsupported.message)
    }

    if (normalized.kind !== "agent") {
      // Non-agent routes don't support incremental streaming — execute and emit done
      const context = createB4Context({
        ...(options.middlewareContext ? { middleware: options.middlewareContext } : {}),
        ...(options.principal ? { principal: options.principal } : {}),
        fs: workspaceFs,
        ...(options.routeParams ? { params: options.routeParams } : {}),
        ...(options.threadId ? { threadId: options.threadId } : {}),
        tools,
        ...(options.signal ? { signal: options.signal } : {}),
        ...(options.stopSignal ? { stopSignal: options.stopSignal } : {}),
      })
      const { output } = await invokeEntry(
        normalized.kind,
        normalized.entry,
        routeInput,
        options.invocationConfig ? { ...context, ...options.invocationConfig } : context,
      )
      yield {
        type: "done",
        output: options.protocol
          ? normalizeProtocolOutput(output, options.protocol.output)
          : output,
      }
      return
    }

    if (!checkpointer) {
      throw new Error(
        "[b4] streamResolvedRoute called for an agent route without a checkpointer. This is an internal bug — please report it.",
      )
    }

    const agentInput = toAgentInput(routeInput, options.resume)

    // Episode recorder (streaming path): a COMPLETED turn records an "ok"
    // episode; a thrown execution error records an "error" episode before
    // propagating. Parked (HITL-interrupted) turns record NOTHING: the
    // agent-adapter yields {type:"done"} unconditionally after its event stream
    // — including parked turns — so "done" alone is not completion. On this
    // path pending interrupts surface only as "interrupt" chunks (the adapter's
    // streamEvents output does not carry `__interrupt__`), so we track them
    // here; once an interrupt is seen the turn is parked and no further model
    // work happens in it. The resuming turn records when it completes, with the
    // RESUME turn's own startedAt (honest: the completing invocation's start —
    // the original turn's start is not reconstructed).
    let sawDone = false
    let sawInterrupt = false
    let recordedError = false
    let finalOutput: unknown

    try {
      for await (const chunk of streamAgent({
        checkpointer,
        ...(options.activeInput ? { activeInput: options.activeInput } : {}),
        ...(options.finalizeAnswer ? { finalizeAnswer: options.finalizeAnswer } : {}),
        entry: runtimeCheckpointOwner(checkpointer)
          ? normalized.entry
          : routeNativeAgent(normalized.entry, `${options.routeId}#agent`),
        input: agentInput,
        // A protocol Run owns one invocation, even if a raw invoke() throws
        // an error the legacy adapter would normally retry.
        ...(runtimeCheckpointOwner(checkpointer) ? { retry: { maxAttempts: 1 } } : {}),
        ...(options.middlewareContext ? { middlewareContext: options.middlewareContext } : {}),
        ...(options.principal ? { principal: options.principal } : {}),
        routeParamNames: routeParamNames(options.routeId),
        ...(options.routeParams ? { routeParams: options.routeParams } : {}),
        signal: options.signal ?? new AbortController().signal,
        ...(options.stopSignal ? { stopSignal: options.stopSignal } : {}),
        ...(stateFields ? { stateFields } : {}),
        tools,
        ...(offload ? { offload } : {}),
        ...(summarization ? { summarization } : {}),
        ...(promptFragments && promptFragments.length > 0 ? { promptFragments } : {}),
        ...(streamTransformers && streamTransformers.length > 0 ? { streamTransformers } : {}),
        ...(subagentResolver ? { subagentResolver } : {}),
        ...(options.threadId ? { threadId: options.threadId } : {}),
        ...(options.approvalGrantMinter
          ? { approvalGrantMinter: options.approvalGrantMinter }
          : {}),
        ...(options.clientToolRecorder ? { clientToolRecorder: options.clientToolRecorder } : {}),
        ...(bypassCache ? { bypassCache: true } : {}),
        ...(sandboxed ? { sandboxed: true } : {}),
        ...(options.responseFormat ? { responseFormat: options.responseFormat } : {}),
      })) {
        switch (chunk.type) {
          case "token":
            yield {
              type: "chunk",
              data: chunk.data,
              ...(chunk.messageId !== undefined ? { messageId: chunk.messageId } : {}),
            }
            break
          case "tool_call": {
            const tc = chunk.data as {
              id?: string
              name: string
              input: unknown
              messageId?: unknown
              replayed?: unknown
            }
            yield {
              type: "tool_call",
              ...(tc.id ? { id: tc.id } : {}),
              name: tc.name,
              input: tc.input,
              ...(tc.replayed === true ? { replayed: true } : {}),
              ...(typeof tc.messageId === "string" && tc.messageId !== ""
                ? { messageId: tc.messageId }
                : {}),
            }
            break
          }
          case "tool_result": {
            const tr = chunk.data as {
              id?: string
              name: string
              output: unknown
            }
            yield {
              type: "tool_result",
              ...(tr.id ? { id: tr.id } : {}),
              name: tr.name,
              output: tr.output,
            }
            break
          }
          case "done":
            sawDone = true
            finalOutput = chunk.data
            yield {
              type: "done",
              output: options.protocol
                ? normalizeProtocolOutput(chunk.data, options.protocol.output)
                : chunk.data,
            }
            break
          case "interrupt": {
            // The agent-adapter registers the pending entry in
            // pending-interrupts so the /threads/:thread_id/resume endpoint
            // can correlate the POST. We just forward the chunk to the SSE
            // consumer.
            sawInterrupt = true
            yield { type: "interrupt", data: chunk.data }
            break
          }
          case "content_parts_dropped":
          case "subagent.content_parts_dropped": {
            // The spec's lossy-downgrade warning: for the developer, on the
            // server, whichever front door the run came through — and for a
            // drop inside a subagent too, whose report rides alongside the
            // child's identity fields. The chunk also passes through
            // unchanged, so the AG-UI adapter can announce it on the stream.
            // The pointer names the assistant id, which is what
            // `GET /agents/:agent_id` looks routes up by. A malformed report (no
            // parts list) passes through silently, as in `executeAgentTurn`.
            const report = pickDroppedPartsReport(chunk.data)
            if (report) {
              console.warn(
                formatDroppedPartsWarning({
                  ...report,
                  routeId: createRouteAssistantId(options.routeId, "agent"),
                }),
              )
            }
            yield { type: chunk.type, data: chunk.data }
            break
          }
          default: {
            // Capability-contributed event types (e.g. plan_update from the planning capability).
            // The langchain layer widened AgentStreamChunk["type"] to allow arbitrary strings;
            // pass them through verbatim with their literal type as the SSE event name.
            yield { type: chunk.type, data: chunk.data }
            break
          }
        }
      }
    } catch (error) {
      recordedError = true
      if (!isCooperativeStop(error))
        await recordRunEpisode({
          memoryContext: prepared.memoryContext,
          episodes: prepared.episodes,
          outcome: "error",
          input: options.input,
          startedAt,
          ...(options.threadId ? { threadId: options.threadId } : {}),
        })
      throw error
    } finally {
      // The "ok" record lives in the finally, NOT after the loop: stream
      // consumers may close the generator early — the AG-UI outbound translator
      // early-returns on RUN_FINISHED without draining, which cascades a
      // .return() into this generator while it is suspended at the done yield.
      // A finally still runs on that close path (sawDone/finalOutput were
      // assigned BEFORE yielding the done chunk, so they are already set when
      // the close lands on the yield). `recordedError` prevents a double record
      // when the catch above already recorded the failure; abandoned (closed
      // before done) turns record nothing, and a parked turn is filtered by the
      // recorder itself via `parked`. recordRunEpisode never throws, so this is
      // finally-safe.
      if (!recordedError && sawDone) {
        await recordRunEpisode({
          memoryContext: prepared.memoryContext,
          episodes: prepared.episodes,
          outcome: "ok",
          output: finalOutput,
          parked: sawInterrupt,
          input: options.input,
          startedAt,
          ...(options.threadId ? { threadId: options.threadId } : {}),
        })
      }
    }
  } finally {
    try {
      const key = options.sandboxThreadId ?? options.threadId
      if (key) await options.sandboxManager?.settle(key, options.signal)
    } finally {
      releaseSandbox?.()
    }
  }
}

/** Why a route cannot take a client-supplied response schema. */
export interface RouteResponseFormatUnsupported {
  readonly ok: false
  readonly message: string
}

/**
 * Whether a route's ROOT model can be bound to a JSON-schema response format:
 * an `agent()` descriptor route whose resolved provider has a schema-
 * constrained output mode that coexists with tool calls (see
 * `JSON_SCHEMA_RESPONSE_FORMAT_PROVIDERS` in `@b4run/langchain`). A chain,
 * graph or workflow route owns its own model calls, so there is nothing for
 * the runtime to bind. Pure — reads only the normalized module.
 */
function responseFormatSupport(
  routeId: string,
  normalized: Pick<NormalizedRouteModule, "entry" | "kind">,
): RouteResponseFormatUnsupported | undefined {
  if (normalized.kind !== "agent" || !isB4Agent(normalized.entry)) {
    return {
      ok: false,
      message: nonAgentResponseFormatMessage(routeId, normalized.kind),
    }
  }
  const descriptor = normalized.entry
  let provider: ReturnType<typeof resolveProvider>
  try {
    provider = resolveProvider({
      model: descriptor.model,
      ...(descriptor.provider !== undefined ? { provider: descriptor.provider } : {}),
    })
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : String(error),
    }
  }
  if (!supportsJsonSchemaResponseFormat(provider)) {
    return { ok: false, message: unsupportedResponseFormatMessage(provider) }
  }
  return undefined
}

/**
 * Why a route cannot take client-provided tools: only an `agent()` descriptor
 * route binds its tool set to a model the runtime drives.
 */
function clientToolsSupport(
  routeId: string,
  normalized: Pick<NormalizedRouteModule, "entry" | "kind">,
): PreparedRouteError | undefined {
  if (normalized.kind !== "agent") {
    return {
      ok: false,
      message: nonAgentClientToolsMessage(routeId, normalized.kind),
    }
  }
  if (!isB4Agent(normalized.entry)) {
    return {
      ok: false,
      message: `Route "${routeId}" exports an agent runnable rather than an agent() descriptor; client-provided tools can only be added to an agent() route.`,
    }
  }
  return undefined
}

/**
 * Request-time preflight for client-provided tools, like
 * `checkRouteResponseFormatSupport`: turns a route that cannot take them into
 * a request error BEFORE any run side effect. `prepareRouteExecution`
 * re-checks, so a caller that skips this still never gets a run that silently
 * dropped the client's tools.
 */
export async function checkRouteClientToolsSupport(options: {
  readonly appRoot: string
  readonly bootFallbacks: RuntimeBootFallbacks | undefined
  readonly routeFile: string
  readonly routeId: string
}): Promise<{ readonly ok: true } | PreparedRouteError> {
  const prepared = await getPreparedRouteModules(
    {
      appRoot: options.appRoot,
      routeFile: options.routeFile,
      routeId: options.routeId,
    },
    options.bootFallbacks,
  )
  return clientToolsSupport(options.routeId, prepared.module) ?? { ok: true }
}

/** Why a chain/graph/workflow route cannot take client-provided tools. */
export function nonAgentClientToolsMessage(routeId: string, kind: string): string {
  return `Route "${routeId}" is a ${kind} route; client-provided tools can only be added to an agent route.`
}

/** Why a chain/graph/workflow route cannot take a response schema. */
export function nonAgentResponseFormatMessage(routeId: string, kind: string): string {
  return `Route "${routeId}" is a ${kind} route; a response schema can only be applied to an agent route's root model.`
}

/**
 * Request-time preflight for a client-supplied response schema: load the
 * route's module (memoized per process, so this costs nothing the run itself
 * would not pay) and report whether its root model can be bound to one.
 * Callers use it to turn an unsupported schema into a request error BEFORE
 * any run side effect; `streamResolvedRoute` re-checks and throws, so a
 * caller that skips this still never gets a silently unconstrained run.
 */
export async function checkRouteResponseFormatSupport(options: {
  readonly appRoot: string
  readonly bootFallbacks: RuntimeBootFallbacks | undefined
  readonly routeFile: string
  readonly routeId: string
}): Promise<{ readonly ok: true } | RouteResponseFormatUnsupported> {
  const prepared = await getPreparedRouteModules(
    {
      appRoot: options.appRoot,
      routeFile: options.routeFile,
      routeId: options.routeId,
    },
    options.bootFallbacks,
  )
  return responseFormatSupport(options.routeId, prepared.module) ?? { ok: true }
}

/**
 * Whether the route's model will stream reasoning text: an `agent()`
 * descriptor whose `reasoning` asks for it (OpenAI `summary`, Anthropic
 * `budgetTokens`), resolved by the same function the chat-model factory
 * applies — so `GET /agents/:agent_id` claims exactly what the model is told. A
 * config the factory would reject reports `ok: false` with its message; the
 * run itself surfaces the error. Pure — reads only the normalized module.
 */
export async function checkRouteReasoningSupport(options: {
  readonly appRoot: string
  readonly bootFallbacks: RuntimeBootFallbacks | undefined
  readonly routeFile: string
  readonly routeId: string
}): Promise<{ readonly ok: true; readonly streams: boolean } | PreparedRouteError> {
  const prepared = await getPreparedRouteModules(
    {
      appRoot: options.appRoot,
      routeFile: options.routeFile,
      routeId: options.routeId,
    },
    options.bootFallbacks,
  )
  const normalized = prepared.module
  if (normalized.kind !== "agent" || !isB4Agent(normalized.entry)) {
    return {
      ok: false,
      message: nonAgentReasoningMessage(options.routeId, normalized.kind),
    }
  }
  const descriptor = normalized.entry
  try {
    const provider = resolveProvider({
      model: descriptor.model,
      ...(descriptor.provider !== undefined ? { provider: descriptor.provider } : {}),
    })
    return {
      ok: true,
      streams: resolveReasoningConfig(provider, descriptor.reasoning).streams,
    }
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : String(error),
    }
  }
}

/** What a route's root model takes as content parts, or why that is not settled. */
export type RouteModalitySupport =
  | { readonly ok: true; readonly support: ModalitySupport }
  | PreparedRouteError

/**
 * What the route's root model takes as content parts — the same judgment the
 * run applies (`resolveModalitySupport`), read off the model's profile
 * without constructing it (most provider constructors throw without a
 * credential). `ok: false` for a non-agent route, a raw runnable, an
 * unresolvable provider, or a provider package that is not installed or
 * cannot be read (any import or profile error): nothing is claimed in any of
 * those cases, and the rest of the route's document stands.
 */
export async function checkRouteModalitySupport(options: {
  readonly appRoot: string
  readonly bootFallbacks: RuntimeBootFallbacks | undefined
  /** Test seam: replaces the provider-package import `readModelProfile` does. */
  readonly importer?: Parameters<typeof readModelProfile>[0]["importer"]
  readonly routeFile: string
  readonly routeId: string
}): Promise<RouteModalitySupport> {
  const prepared = await getPreparedRouteModules(
    {
      appRoot: options.appRoot,
      routeFile: options.routeFile,
      routeId: options.routeId,
    },
    options.bootFallbacks,
  )
  const normalized = prepared.module
  if (normalized.kind !== "agent" || !isB4Agent(normalized.entry)) {
    return {
      ok: false,
      message: `Route "${options.routeId}" is not an agent() descriptor route; its model's input modalities are its own code's to decide.`,
    }
  }
  const descriptor = normalized.entry
  let provider: ReturnType<typeof resolveProvider>
  try {
    provider = resolveProvider({
      model: descriptor.model,
      ...(descriptor.provider !== undefined ? { provider: descriptor.provider } : {}),
    })
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : String(error),
    }
  }
  let profiled: Awaited<ReturnType<typeof readModelProfile>>
  try {
    profiled = await readModelProfile({
      provider,
      model: descriptor.model,
      ...(options.importer !== undefined ? { importer: options.importer } : {}),
    })
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : String(error),
    }
  }
  if (!profiled) {
    return {
      ok: false,
      message: `Provider package for "${provider}" is not installed or does not export its chat model`,
    }
  }
  return { ok: true, support: resolveModalitySupport(profiled, provider) }
}

/** Why a chain/graph/workflow route has no reasoning controls. */
export function nonAgentReasoningMessage(routeId: string, kind: string): string {
  return `Route "${routeId}" is a ${kind} route; reasoning controls apply only to an agent() route's root model.`
}

/**
 * The subagents an `agent()` route can dispatch, resolved exactly as
 * `prepareRouteExecution` resolves them for the `task` tool: explicit
 * registrations through the descriptor route index, convention routes under
 * `subagents/`, each with its model-facing description. One function so
 * `GET /agents/:agent_id`'s `multiAgent` claim and the tool that honours it can
 * never disagree.
 */
async function resolveRouteSubagentRegistry(options: {
  readonly appRoot: string
  readonly descriptor: Parameters<typeof resolveSubagentRegistry>[0]["descriptor"]
  readonly fallbacks: RuntimeBootFallbacks | undefined
  readonly routeFile: string
  readonly routeId: string
  readonly routeManifest: RouteManifest | undefined
  readonly staticModules: B4StaticModules | undefined
}): Promise<readonly ResolvedSubagent[]> {
  const { fallbacks } = options
  const routeManifest =
    options.routeManifest ??
    (await requireFallbacks(fallbacks, "routeManifest").discoverRouteManifest(options.appRoot))
  const staticMaps = options.staticModules
    ? getCachedStaticDescriptorMaps(options.staticModules)
    : undefined
  const descriptorRouteIndex =
    staticMaps?.descriptorRouteIndex ??
    (await requireFallbacks(fallbacks, "subagent descriptor index").descriptorRouteIndex(
      routeManifest,
    ))
  return resolveSubagentRegistry({
    descriptor: options.descriptor,
    descriptorRouteIndex,
    parentRouteDir: pureDirname(options.routeFile),
    parentRouteId: options.routeId,
    routeManifest,
    loadDescription: async (route) => {
      if (staticMaps) {
        const staticDescriptor = staticMaps.routeDescriptors.get(route.id)
        return typeof staticDescriptor?.description === "string"
          ? staticDescriptor.description
          : "No description provided."
      }
      return await requireFallbacks(fallbacks, "subagent description").loadSubagentDescription(
        route,
      )
    },
  })
}

/** A subagent as `GET /agents/:agent_id` advertises it (AG-UI `SubagentInfo`). */
export interface RouteSubagentInfo {
  readonly name: string
  readonly description: string
}

/**
 * The subagents a route can dispatch, for `GET /agents/:agent_id`'s `multiAgent`
 * section: the dispatchable members of the same registry the `task` tool is
 * built from (a registration the delegation policy denies outright is not
 * advertised). A chain/graph/workflow route or a raw runnable declares none;
 * a registry that fails to resolve reports why, and the run surfaces it.
 */
export async function checkRouteSubagents(options: {
  readonly appRoot: string
  readonly bootFallbacks: RuntimeBootFallbacks | undefined
  readonly routeFile: string
  readonly routeId: string
  readonly routeManifest?: RouteManifest
  readonly staticModules?: B4StaticModules
}): Promise<
  { readonly ok: true; readonly subagents: readonly RouteSubagentInfo[] } | PreparedRouteError
> {
  const prepared = await getPreparedRouteModules(
    {
      appRoot: options.appRoot,
      routeFile: options.routeFile,
      routeId: options.routeId,
    },
    options.bootFallbacks,
  )
  const normalized = prepared.module
  if (normalized.kind !== "agent" || !isB4Agent(normalized.entry)) {
    return {
      ok: false,
      message: `Route "${options.routeId}" declares no subagents: only an agent() descriptor route does.`,
    }
  }
  try {
    const registry = await resolveRouteSubagentRegistry({
      appRoot: options.appRoot,
      descriptor: normalized.entry,
      fallbacks: options.bootFallbacks,
      routeFile: options.routeFile,
      routeId: options.routeId,
      routeManifest: options.routeManifest,
      staticModules: options.staticModules,
    })
    return {
      ok: true,
      subagents: dispatchableSubagents(registry).map(({ name, description }) => ({
        name,
        description,
      })),
    }
  } catch (error) {
    return { ok: false, message: formatErrorMessage(error) }
  }
}

export interface PreparedRoute {
  readonly normalized: {
    readonly kind: "agent" | "chain" | "graph" | "workflow"
    readonly entry: unknown
  }
  readonly ok: true
  readonly routeId: string
  readonly checkpointer: BaseCheckpointSaver | undefined
  readonly threadsStore: ThreadsStore
  readonly offload?: OffloadFn
  readonly summarization?: ResolvedSummarizationConfig
  readonly stateFields: readonly ResolvedStateField[] | undefined
  readonly tools: readonly DiscoveredToolDefinition[]
  readonly promptFragments?: ReadonlyArray<NonNullable<CapabilityContribution["promptFragment"]>>
  readonly streamTransformers?: ReadonlyArray<
    NonNullable<CapabilityContribution["streamTransformers"]>[number]
  >
  readonly subagentResolver?: SubagentResolver
  /** The route params tools may see; see {@link PrepareRouteExecutionOptions.routeParams}. */
  readonly routeParamNames: readonly string[]
  readonly workspaceFs: WorkspaceFs
  /** Bypass compiled-agent caches when tools close over invocation-local state. */
  readonly bypassCache?: boolean
  /** The store the route's permission gates consult this request (provided, factory-produced, or freshly constructed). */
  readonly permissionsStore: PermissionsStore
  /** The memory context built for this route (agent routes with a memory.ts).
   *  Threaded out so the episode recorder can reuse the exact namespace/store/
   *  writes the capability used. */
  readonly memoryContext?: import("@b4run/core").MemoryContext
  /** Resolved `memory.episodes` config — present only when a memory context
   *  was built (recorder is a no-op otherwise). */
  readonly episodes?: ResolvedEpisodesConfig
  /**
   * True when a per-thread sandbox is active for this turn (sandboxManager +
   * threadId resolved a handle). The agent-adapter uses this to bypass its
   * materialized-agent cache so tools bound to this thread's sandbox backends
   * are never reused for another thread.
   */
  readonly sandboxed?: boolean
}

export interface PreparedRouteError {
  readonly message: string
  readonly ok: false
  /** The caller asked for something this route cannot do; nothing broke. */
  readonly unsupportedRequest?: true
}

/**
 * The run asked for something its route cannot do. A runtime with boot
 * fallbacks refuses it with a `422` before the run; without them only the run
 * finds out, and the caller is told the same words.
 */
export class UnsupportedRequestError extends Error {
  override readonly name = "UnsupportedRequestError"
}

/**
 * The per-route module payload: everything `prepareRouteExecution` loads from
 * disk that is stable for the process lifetime. Loaded lazily on a route's
 * first request and cached per process; the dev child restart (tool/state/
 * reducer/route edits) is the invalidation. PR 2 (static wiring) pre-seeds
 * this cache from a generated manifest via `seedPreparedRouteModules` — a
 * fully-populated entry short-circuits every dynamic load below.
 */
export interface PreparedRouteModules {
  /** Normalized route module (kind + entry), from `normalizeRouteModule`. */
  readonly module: NormalizedRouteModule
  /**
   * Discovered tool definitions with generated `tools.json` schemas already
   * injected — the exact pre-capability, pre-wrap set `prepareRouteExecution`
   * derives per request today. Never mutated downstream (all later stages
   * produce new arrays).
   */
  readonly tools: readonly DiscoveredToolDefinition[]
  /** Resolved state.ts fields (agent routes only; undefined otherwise). */
  readonly stateFields: readonly ResolvedStateField[] | undefined
  /** The route's memory.ts descriptor, or null when none exists. */
  readonly memory: LoadedRouteMemory | null
}

/**
 * Per-process caches, keyed by absolute route entry file (module payloads)
 * and appRoot (route manifest). Promises are cached so concurrent first
 * requests share one load; rejections are evicted so a transient load error
 * (e.g. a syntax error mid-edit in dev) does not poison the process.
 */
const preparedRouteModulesCache = new Map<string, Promise<PreparedRouteModules>>()
export function getPreparedRouteModules(
  options: {
    readonly appRoot: string
    readonly routeFile: string
    readonly routeId: string
  },
  fallbacks: RuntimeBootFallbacks | undefined,
): Promise<PreparedRouteModules> {
  const cached = preparedRouteModulesCache.get(options.routeFile)
  if (cached) return cached
  const loading = requireFallbacks(
    fallbacks,
    `route modules for ${options.routeId}`,
  ).loadRouteModules(options)
  preparedRouteModulesCache.set(options.routeFile, loading)
  loading.catch(() => preparedRouteModulesCache.delete(options.routeFile))
  return loading
}

/**
 * Pre-populate the per-route module cache — the PR 2 static-wiring seam. A
 * build-time generator hands the runtime fully-loaded entries (keyed by
 * absolute route entry file) before any request; every dynamic load in
 * `prepareRouteExecution` is then skipped for the seeded routes.
 */
export function seedPreparedRouteModules(entries: ReadonlyMap<string, PreparedRouteModules>): void {
  for (const [routeFile, prepared] of entries) {
    preparedRouteModulesCache.set(routeFile, Promise.resolve(prepared))
  }
}

/**
 * Test-only: clear the per-route module cache so suites that mutate a fixture
 * app mid-process (new tools, changed routes) observe the change on the next
 * load. The node-side caches (route manifest, workspace probe) are cleared
 * alongside this by `execute-route.ts`'s `__resetRouteLoadCachesForTests`,
 * which is the one callers use.
 */
export function __resetPreparedRouteModulesForTests(): void {
  preparedRouteModulesCache.clear()
}

export async function prepareRouteExecution(
  options: PrepareRouteExecutionOptions,
): Promise<PreparedRoute | PreparedRouteError> {
  return await prepareRouteExecutionForInvocation(options)
}

async function prepareRouteExecutionForInvocation(
  options: PrepareRouteExecutionOptions,
  scenarioInvocation?: ScenarioRouteInvocation,
): Promise<PreparedRoute | PreparedRouteError> {
  const { isSubagent = false } = options
  const fallbacks = options.bootFallbacks
  const routeDir = pureDirname(options.routeFile)

  // Route module, tools (with generated schemas), state fields, and memory.ts
  // load once per route per process (lazily, on the route's first request) —
  // see PreparedRouteModules. Everything below this block stays per-request:
  // it depends on live state (permissions, sandbox handles, capability
  // markers like AGENTS.md/memory.md whose per-turn re-reads are deliberate).
  const prepared = await getPreparedRouteModules(
    {
      appRoot: options.appRoot,
      routeFile: options.routeFile,
      routeId: options.routeId,
    },
    fallbacks,
  )
  const normalized = prepared.module
  const clientTools = options.clientTools ?? []
  if (clientTools.length > 0) {
    const unsupported = clientToolsSupport(options.routeId, normalized)
    if (unsupported) return { ...unsupported, unsupportedRequest: true }
  }
  let tools = prepared.tools
  let bypassCache = false
  if (scenarioInvocation && scenarioInvocation.overrides.length > 0) {
    const applied = applyScenarioToolOverrides({
      journal: scenarioInvocation.journal,
      overrides: scenarioInvocation.overrides,
      tools,
    })
    if (!applied.ok) return { message: applied.message, ok: false }
    tools = applied.tools
    bypassCache = true
  }
  let stateFields = prepared.stateFields

  // Apply capability markers (planning, etc.). Only for agent routes.
  let promptFragments: ReadonlyArray<NonNullable<CapabilityContribution["promptFragment"]>> = []
  let streamTransformers: ReadonlyArray<
    NonNullable<CapabilityContribution["streamTransformers"]>[number]
  > = []

  let subagentResolver: SubagentResolver | undefined

  // Memory context + episode-recorder config, populated in the agent branch
  // below when the route has a memory.ts; threaded out for the recorder.
  let memoryContext: import("@b4run/core").MemoryContext | undefined
  let episodes: ResolvedEpisodesConfig | undefined

  // Load b4.config.ts once — used for checkpointer, threadsStore, backends,
  // and permissions. Falls back to defaults when the config is absent/unreadable.
  let configBackends:
    | { readonly filesystem?: FilesystemBackend; readonly exec?: ExecBackend }
    | undefined
  let permissionsConfig:
    | {
        readonly mode?: PermissionMode
        readonly allow?: Readonly<Record<string, readonly string[]>>
        readonly deny?: Readonly<Record<string, readonly string[]>>
        readonly store?: PermissionsStore
      }
    | undefined
  let configCheckpointer: BaseCheckpointSaver | undefined
  let configThreadsStore: ThreadsStore | undefined
  let loadedB4Config: B4Config | undefined
  // A supplied config wins; the Node loader distinguishes absence from failure.
  loadedB4Config = options.config ?? (await fallbacks?.loadConfig(options.appRoot))
  configBackends = loadedB4Config?.backends
  permissionsConfig = loadedB4Config?.permissions
  configCheckpointer = loadedB4Config?.checkpointer
  configThreadsStore = loadedB4Config?.threadsStore

  // Put the approval-grant mode in force for this process, from the resolved
  // config, BEFORE any route work can reach a park.
  //
  // This is the half of approval grants that deliberately does NOT ride in
  // `config.configurable`. The minter does, because it is per-run; the mode
  // cannot, because `configurable` injection is optional by construction and a
  // mode that went missing alongside the minter could never detect the
  // minter's absence. Setting it here means every path that prepares a route —
  // including the testing harness and a direct `streamResolvedRoute` call —
  // puts the operator's setting in force, so `"required"` fails closed at the
  // park site even for an invoker that never learned to inject a minter.
  // `configureApprovalGrants` only ratchets up.
  configureApprovalGrants(loadedB4Config?.approvals?.grants ?? "off")

  // When a SandboxManager is configured and we have a stable thread id, resolve
  // the thread's sandbox handle and route the workspace filesystem/exec (and the
  // workspace root) into it. All of readFile/writeFile/editFile/listDir/runBash redirect
  // into the isolated env with no capability-logic change.
  let sandboxBackends: { filesystem: FilesystemBackend; exec: ExecBackend } | undefined
  let sandboxWorkspaceRoot: string | undefined
  const sandboxKey = options.sandboxThreadId ?? options.threadId
  if (
    (loadedB4Config?.sandbox?.workspace || loadedB4Config?.sandbox?.thread) &&
    (!options.sandboxManager?.managed || !sandboxKey)
  ) {
    throw new Error(
      "Managed workspace execution requires an admitted Node runtime and a thread identity",
    )
  }

  // Canonical store resolution, hoisted above the admission block below so
  // both it and the rest of the request read the SAME row: an embedder that
  // passes a stable threadId but no store must not see `{}` in the workspace
  // resolver while the rest of the request reads the real thread. Placed
  // AFTER the guard above: a fallback-less runtime with a managed workspace
  // configured but no admitted sandbox/thread should still fail with that
  // guard's actionable message, not this store's generic "no instance
  // provided" — the guard only reads `loadedB4Config`/`options`, so nothing
  // here depends on it running first.
  const threadsStore: ThreadsStore =
    options.threadsStore ??
    configThreadsStore ??
    requireFallbacks(fallbacks, "threadsStore").defaultThreadsStore(options.appRoot)

  // Boot-resolved instances win when provided (no per-request sqlite open);
  // otherwise fall back to config, then to the default sqlite stores.
  const resolvedCheckpointer: BaseCheckpointSaver | undefined =
    options.checkpointer === false
      ? undefined
      : (options.checkpointer ??
        configCheckpointer ??
        requireFallbacks(fallbacks, "checkpointer").defaultCheckpointer(options.appRoot))

  if (options.sandboxManager && sandboxKey) {
    const handle = await options.sandboxManager.getForThread(
      sandboxKey,
      options.signal ?? new AbortController().signal,
      {
        ...(runtimeCheckpointOwner(resolvedCheckpointer) && options.threadId
          ? { publicThreadId: options.threadId }
          : {}),
        // Loaded only when the thread has no workspace record yet. The key is
        // the SANDBOX key, so a subagent resolves through its parent's thread.
        // The store read takes no signal today; the manager re-checks the
        // admission signal after the resolver returns.
        metadata: async () => {
          const owner = runtimeCheckpointOwner(resolvedCheckpointer)
          if (owner) {
            const row = await owner.store.transaction((tx) => tx.thread.get())
            if (!row || "protocol-" + row.generation !== sandboxKey)
              throw new ProtocolError("stale_generation")
            return stripReservedThreadMetadata(row.thread.metadata) ?? {}
          }
          const thread = await threadsStore.getThread(sandboxKey)
          return stripReservedThreadMetadata(thread?.metadata) ?? {}
        },
      },
    )
    sandboxBackends = { filesystem: handle.filesystem, exec: handle.exec }
    sandboxWorkspaceRoot = handle.workspaceRoot
  }

  // The spill directory is the workspace the route's tools actually see: a
  // managed sandbox's root (`/workspace`) when one is admitted, else the app's
  // `workspace/`. Using the host path under a sandbox backend made every spill
  // throw at the sandbox's path jail.
  // Set once the agent's tools are final, before any of them can run.
  let agentToolNames: ReadonlySet<string> | undefined
  const offload = buildOffload(
    loadedB4Config,
    sandboxBackends?.filesystem ?? configBackends?.filesystem,
    options.signal ?? new AbortController().signal,
    options.appRoot,
    fallbacks,
    sandboxWorkspaceRoot,
    () => agentToolNames,
  )

  let summarization: ResolvedSummarizationConfig | undefined

  const visibleParamNames = options.routeParams
    ? Object.keys(options.routeParams)
    : routeParamNames(options.routeId)

  const checkpointer =
    normalized.kind === "agent" &&
    resolvedCheckpointer &&
    !runtimeCheckpointOwner(resolvedCheckpointer)
      ? routeCheckpointer(
          resolvedCheckpointer,
          routeAddress(
            { id: options.routeId, kind: normalized.kind },
            options.routeParams ?? {},
            options.routeManifest?.routes ?? [{ id: options.routeId, kind: normalized.kind }],
          ),
        )
      : resolvedCheckpointer

  // Deliberately outside the agent-only branch below: every route kind needs
  // the loaded store for ctx.fs permission gating, and createWorkspaceFs
  // requires it loaded. The agent branch reuses this store in applyCapabilities.
  // A provided instance (production boot) is used as-is; a provided factory
  // (dev) re-loads `.b4/permissions.json` each request so HITL "Always"
  // grants written mid-process still apply; absent both, construct+load fresh
  // (the pre-existing per-request behavior).
  //
  // A config-supplied `permissions.store` is honored here for the same reason
  // `checkpointer` and `threadsStore` are above: otherwise the store an app
  // configures would apply on the HTTP path (via resolvePermissionsStore) but
  // silently NOT on this one, which is the sort of divergence that only shows
  // up in production. The store owns its own mode/allow/deny, so the sibling
  // config fields are deliberately not re-applied to it.
  const providedPermissions = options.permissionsStore
  const configPermissionsStore = permissionsConfig?.store
  let permissionsStore: PermissionsStore
  if (typeof providedPermissions === "function") {
    permissionsStore = await providedPermissions()
  } else if (providedPermissions) {
    permissionsStore = providedPermissions
  } else if (configPermissionsStore) {
    await configPermissionsStore.load()
    permissionsStore = configPermissionsStore
  } else {
    permissionsStore = await requireFallbacks(fallbacks, "permissionsStore").buildPermissionsStore(
      options.appRoot,
      permissionsConfig,
    )
  }
  // The app's store, before any thread scoping. A subagent's preparation is handed this,
  // not the parent's thread-scoped store, and wraps it for itself: every thread-scoped
  // store is built directly over the app's store, one layer deep.
  const appPermissionsStore = permissionsStore
  // A thread whose sandbox was resolved with its own permissions runs under a
  // store built from that record: the app's mode and denials, the thread's own
  // allow-list, and "Always" grants kept in the thread's record, never in
  // `.b4/permissions.json`. Keyed by the SANDBOX key, so a subagent runs under
  // its parent thread's permissions, as it runs in its parent's workspace. In
  // thread mode a thread whose record is missing is refused by the manager
  // here, never handed the app's store.
  const threadPermissions = sandboxKey
    ? options.sandboxManager?.threadPermissions(sandboxKey)
    : undefined
  if (threadPermissions) {
    permissionsStore = createThreadPermissionsStore({
      base: permissionsStore,
      ...threadPermissions,
    })
    await permissionsStore.load()
  }

  const workspaceFsOptions = {
    workspaceRoot: sandboxWorkspaceRoot ?? pureJoin(options.appRoot, "workspace"),
    backend: resolveWorkspaceFsBackend(
      sandboxBackends?.filesystem ?? configBackends?.filesystem,
      fallbacks,
    ),
    permissions: permissionsStore,
    interruptCapable: normalized.kind === "agent",
  }
  const workspaceFs = createWorkspaceFs({
    ...workspaceFsOptions,
    signal: options.signal ?? new AbortController().signal,
  })

  const admittedWorkspace = sandboxKey
    ? options.sandboxManager?.getWorkspace(sandboxKey)
    : undefined
  const workspaceContext = (signal: AbortSignal): import("@b4run/sdk").WorkspaceContext => {
    if (!admittedWorkspace || !sandboxWorkspaceRoot)
      throw new Error("No admitted managed workspace")
    const root = sandboxWorkspaceRoot
    const initialBackend: FilesystemBackend = {
      async realPath(path) {
        return path
      },
      async readBinaryFile(path) {
        signal.throwIfAborted()
        if (!path.startsWith(`${root}/`))
          throw new Error("Initial source path is outside the workspace")
        return admittedWorkspace.readInitialFile(path.slice(root.length + 1))
      },
      async readFile() {
        throw new Error("Initial source uses binary reads")
      },
      async writeFile() {
        throw new Error("Initial source is immutable")
      },
      async listDir() {
        throw new Error("Initial source does not expose directory listing")
      },
    }
    const initialFs = createWorkspaceFs({
      ...workspaceFsOptions,
      backend: initialBackend,
      signal,
    })
    return Object.freeze({
      id: admittedWorkspace.ready.reference.operationId,
      sourceDigest: admittedWorkspace.ready.provenance.sourceDigest,
      environment: admittedWorkspace.ready.provenance.environment,
      ...(admittedWorkspace.ready.provenance.baselineCommit
        ? { baselineCommit: admittedWorkspace.ready.provenance.baselineCommit }
        : {}),
      readInitialFile: (path: string) => initialFs.readBinaryFile(path),
    })
  }

  if (normalized.kind === "agent") {
    const registry = createCapabilityRegistry([
      createPlanningMarker(),
      createAgentsMdMarker(),
      createMemoryMdMarker(),
      createMemoryMarker(),
      createSkillsMarker(),
      createSubagentsMarker(),
      createWorkspaceMarker(),
    ])
    // Boot manifest when threaded (HTTP layer / subagent re-entry); otherwise
    // one walk per appRoot per process — never one per request.
    const routeManifest =
      options.routeManifest ??
      (await requireFallbacks(fallbacks, "routeManifest").discoverRouteManifest(options.appRoot))
    const descriptor =
      normalized.kind === "agent" && isB4Agent(normalized.entry) ? normalized.entry : undefined

    summarization = buildSummarization(loadedB4Config, descriptor?.model)

    // Build the canonical descriptor -> routeIds multimap. Static deployments
    // derive it entirely from their seeded module manifest; the Node fallback
    // imports route entries only on the dynamic path.
    const staticMaps = options.staticModules
      ? getCachedStaticDescriptorMaps(options.staticModules)
      : undefined
    let subagentRegistry: readonly ResolvedSubagent[]
    try {
      subagentRegistry = await resolveRouteSubagentRegistry({
        appRoot: options.appRoot,
        descriptor,
        fallbacks,
        routeFile: options.routeFile,
        routeId: options.routeId,
        routeManifest,
        staticModules: options.staticModules,
      })
    } catch (error) {
      return { message: formatErrorMessage(error), ok: false }
    }

    const reservedTaskError = findReservedTaskPolicyError(descriptor, options.routeId)
    if (reservedTaskError) return { message: reservedTaskError, ok: false }

    // Build the memory context if this route has a memory.ts (probed and
    // loaded once per route — part of PreparedRouteModules).
    if (prepared.memory) {
      const defined = prepared.memory
      // Boot-resolved thunk wins when provided (shared, lazily-opened store —
      // no per-request sqlite open); otherwise fall back to the pre-existing
      // per-request resolution (the testing harness path, unchanged).
      const store = options.memoryStore
        ? await options.memoryStore()
        : (loadedB4Config?.memory?.store ??
          (await requireFallbacks(fallbacks, "memoryStore").resolveMemoryStore(options.appRoot)))
      // Same config source as the store read above (`loadedB4Config`, which
      // is the supplied config when there is one). The fallback's own
      // resolution — which re-reads b4.config.ts — is the node default.
      const writes =
        loadedB4Config?.memory?.writes ??
        (fallbacks ? await fallbacks.resolveMemoryWrites(options.appRoot) : "candidate")
      const cleanRoutePath = routeNamespaceKey(options.routePath)
      const extraScope = loadedB4Config?.memory?.resolveScope?.({
        routePath: cleanRoutePath,
        appRoot: options.appRoot,
        principal: options.principal,
      })
      memoryContext = buildMemoryContext({
        defined,
        store,
        writes,
        appRoot: options.appRoot,
        routePath: cleanRoutePath,
        now: () => new Date().toISOString(),
        ...(loadedB4Config?.memory?.indexMaxEntries !== undefined
          ? { indexMaxEntries: loadedB4Config.memory.indexMaxEntries }
          : {}),
        ...(extraScope ? { extraScope } : {}),
        // Vector recall: hand the capability the embedder (it embeds writes +
        // queries) plus the hybrid tuning it threads into the store's search.
        ...(loadedB4Config?.memory?.vector?.embedder
          ? { embedder: loadedB4Config.memory.vector.embedder }
          : {}),
        ...(loadedB4Config?.memory?.vector
          ? {
              vector: {
                ...(loadedB4Config.memory.vector.weights
                  ? { weights: loadedB4Config.memory.vector.weights }
                  : {}),
                ...(loadedB4Config.memory.vector.rrfK !== undefined
                  ? { rrfK: loadedB4Config.memory.vector.rrfK }
                  : {}),
                ...(loadedB4Config.memory.vector.vectorK !== undefined
                  ? { vectorK: loadedB4Config.memory.vector.vectorK }
                  : {}),
                ...(loadedB4Config.memory.vector.recencyWeight !== undefined
                  ? {
                      recencyWeight: loadedB4Config.memory.vector.recencyWeight,
                    }
                  : {}),
                ...(loadedB4Config.memory.vector.confidenceWeight !== undefined
                  ? {
                      confidenceWeight: loadedB4Config.memory.vector.confidenceWeight,
                    }
                  : {}),
              },
            }
          : {}),
      })
    }

    // Episode-recorder knobs, resolved only when this route built a memory
    // context (routes without a memory.ts and disabled apps pay nothing).
    //
    // Derived from the config this function ALREADY holds rather than from a
    // second `b4.config.ts` read: `loadedB4Config` is the caller-supplied
    // config when there is one and the node fallback's `loadB4Config` memo
    // otherwise, so the node path resolves exactly what the disk-reading
    // `resolveEpisodesConfig` would (the server seeds that same memo from a
    // supplied config), and an edge runtime that injects a config gets a
    // working recorder instead of a silent no-op. `resolveEpisodesFromConfig`
    // IS the defaulting rule both entry points share.
    if (memoryContext) {
      episodes = resolveEpisodesFromConfig(loadedB4Config?.memory?.episodes)
    }

    const capabilityBackends = sandboxBackends ?? configBackends
    // Node reads every marker from disk through the fallback bag. A runtime
    // with no fallbacks serves the three the build bundles — plan.md,
    // memory.md, and skills/*/SKILL.md — from the manifest instead;
    // workspace/AGENTS.md stays absent there.
    const markerFs = fallbacks ? fallbacks.markerFs : getStaticMarkerFs(options.staticModules)
    // Validated here as well as by `b4 check`, through the one resolver, so a
    // mistyped read-only opt-out fails the route instead of staying writable.
    let agentsMd: ResolvedAgentsMdConfig
    try {
      agentsMd = resolveAgentsMdConfig(loadedB4Config)
    } catch (error) {
      return { message: formatErrorMessage(error), ok: false }
    }
    const applied = await applyCapabilities(registry, routeDir, {
      routeManifest,
      descriptor,
      subagentRegistry,
      ...(capabilityBackends ? { backends: capabilityBackends } : {}),
      // Core owns no node backend: the workspace capability constructs one
      // through these ONLY when nothing above supplied an instance. Absent
      // fallbacks (edge), a workspace tool call fails loudly instead of
      // reaching for a filesystem the runtime does not have.
      ...(fallbacks
        ? {
            backendFactories: {
              exec: fallbacks.defaultExec,
              filesystem: fallbacks.defaultFilesystem,
            },
          }
        : {}),
      ...(markerFs ? { markerFs } : {}),
      permissions: permissionsStore,
      appRoot: options.appRoot,
      ...(sandboxWorkspaceRoot ? { workspaceRoot: sandboxWorkspaceRoot } : {}),
      ...(memoryContext ? { memory: memoryContext } : {}),
      agentsMd,
    })

    if (applied.errors.length > 0) {
      const messages = applied.errors
        .map((e) => `[${e.markerName}#${e.phase}] ${e.message}`)
        .join("\n  ")
      return {
        message: `Capability error during route prep:\n  ${messages}`,
        ok: false,
      }
    }

    const capTools: DiscoveredToolDefinition[] = []
    const capStateFields: ResolvedStateField[] = []
    const capPromptFragments: NonNullable<CapabilityContribution["promptFragment"]>[] = []
    const capStreamTransformers: NonNullable<
      CapabilityContribution["streamTransformers"]
    >[number][] = []

    for (const { contribution } of applied.contributions) {
      if (contribution.tools) {
        for (const t of contribution.tools) {
          // Adapt capability-contributed tools (which lack filePath/scope)
          // into the DiscoveredToolDefinition shape used by the runtime.
          const overridable = (t as unknown as { overridable?: boolean }).overridable
          // Capability tools skip normalizeToolModule, so every B4ToolDefinition field a runtime reads must be copied here by hand (description, descriptionParts, schema, display, overridable).
          capTools.push({
            ...(t.description !== undefined ? { description: t.description } : {}),
            ...(t.descriptionParts ? { descriptionParts: t.descriptionParts } : {}),
            filePath: `<capability:${t.name}>`,
            name: t.name,
            ...(overridable ? { overridable: true } : {}),
            run: t.run,
            ...(t.schema !== undefined ? { schema: t.schema } : {}),
            ...(t.display !== undefined ? { display: t.display } : {}),
            scope: "route-local",
          } as DiscoveredToolDefinition)
        }
      }
      if (contribution.stateFields) capStateFields.push(...contribution.stateFields)
      if (contribution.promptFragment) capPromptFragments.push(contribution.promptFragment)
      if (contribution.streamTransformers)
        capStreamTransformers.push(...contribution.streamTransformers)
    }

    // Conflict detection (user tool shadowing capability tool or reserved name)
    const RESERVED_TOOL_NAMES = new Set(["task"]) // names auto-generated by capabilities
    const check = checkToolNameUniqueness({
      userTools: tools.map((t) => ({ name: t.name })),
      capabilityTools: capTools.map((t) => ({
        name: t.name,
        ...((t as unknown as { overridable?: boolean }).overridable ? { overridable: true } : {}),
      })),
      reservedNames: RESERVED_TOOL_NAMES,
    })
    if (!check.ok) {
      return { message: check.message, ok: false }
    }
    // `client_` names belong to the per-run client tool stubs injected below;
    // an authored or capability tool there could be shadowed by, or shadow, a
    // caller-defined tool.
    const prefixed = [...tools, ...capTools].find((t) => t.name.startsWith(CLIENT_TOOL_PREFIX))
    if (prefixed) {
      return {
        message: `Reserved tool name prefix: "${CLIENT_TOOL_PREFIX}" is reserved for client-provided tools (tool "${prefixed.name}").`,
        ok: false,
      }
    }

    // Use the effective set so overridden tools are dropped before merging.
    const effectiveCapNames = new Set(check.effectiveCapabilityTools.map((t) => t.name))
    const filteredCapTools = capTools.filter((t) => effectiveCapNames.has(t.name))

    const userStateNames = new Set((stateFields ?? []).map((f) => f.name))
    for (const f of capStateFields) {
      if (userStateNames.has(f.name)) {
        return {
          message: `Capability conflict: state field "${f.name}" is contributed by a capability and also declared in state.ts. Remove the field from state.ts or remove the capability marker file.`,
          ok: false,
        }
      }
    }

    tools = [...tools, ...filteredCapTools]

    // Scope the merged tool set at the composition seam. Base set: top route
    // keeps all; a subagent keeps only authored tools (capability tools, e.g.
    // workspace runBash/writeFile and the dispatch `task`, are withheld unless
    // explicitly allowed). descriptor.tools.allow grants, .deny revokes, deny
    // wins. Unknown names throw and surface as a route-prep failure.
    const scopeInputs = tools.map((t) => ({
      name: t.name,
      origin: toolOrigin(t),
    }))
    let keptToolNames: ReadonlySet<string>
    try {
      keptToolNames = resolveToolScope(scopeInputs, descriptor?.tools, {
        isSubagent: isSubagent ?? false,
        routeId: options.routeId,
      })
    } catch (error) {
      return { message: formatErrorMessage(error), ok: false }
    }
    if (dispatchableSubagents(subagentRegistry).length > 0) {
      const mutableKeptToolNames = new Set(keptToolNames)
      mutableKeptToolNames.add("task")
      keptToolNames = mutableKeptToolNames
    }
    tools = tools.filter((t) => keptToolNames.has(t.name))

    // Per-tool approval gating (tools.approve): wrap surviving tools so each
    // call consults the permissions store; on "unknown" in interactive mode
    // the wrapper interrupts for a human decision (kind: "tool"). Bash/path
    // gates inside the workspace tools are separate (pattern-aware) and
    // unaffected; `b4 check` warns on redundant overlap. A tool that ALSO has
    // a constraint predicate is excluded here — `constrain` is authoritative and
    // can itself escalate via `{ approve }`, so wrapping both would double-gate.
    // An entry written `{ tool, allowAlways: false }` prompts on every call
    // (no standing approval); a bare name keeps the "always" answer.
    const constrain = descriptor?.tools?.constrain
    const approveByTool = new Map(
      normalizeApproveEntries(descriptor?.tools?.approve)
        .filter((entry) => !constrain?.[entry.tool])
        .map((entry) => [entry.tool, entry] as const),
    )
    if (approveByTool.size > 0) {
      tools = tools.map((t) => {
        const entry = approveByTool.get(t.name)
        return entry
          ? wrapToolWithApproval<
              Parameters<DiscoveredToolDefinition["run"]>[1],
              DiscoveredToolDefinition
            >(t, permissionsStore, entry.allowAlways ? undefined : { allowAlways: false })
          : t
      })
    }

    // Per-tool argument constraints (tools.constrain): wrap surviving tools so
    // each call is evaluated by the author's predicate against the model's args
    // before the tool runs. Runs at call time; reads live identity (signal/
    // threadId/params) from the run context. `{ approve }` verdicts reuse the
    // same HITL gate as tools.approve.
    if (constrain) {
      tools = tools.map((t) => {
        // Local const: TS does not narrow a repeated indexed access across the
        // ternary, so bind once.
        const predicate = constrain[t.name]
        return predicate
          ? wrapToolWithConstraint<
              Parameters<DiscoveredToolDefinition["run"]>[1],
              DiscoveredToolDefinition
            >(t, predicate, permissionsStore, options.routeId)
          : t
      })
    }
    // Client-provided tools: appended AFTER scoping and the approve/constrain
    // wrapping — `descriptor.tools` names the route's own tools, never a
    // caller's, and each stub carries its own `clientTool` gate. The compiled-
    // agent cache is keyed without tools, so a run with stubs must never read
    // or seed it: bypass, or request N+1 reuses request N's tool set.
    if (clientTools.length > 0) {
      tools = [
        ...tools,
        ...clientTools.map(
          (definition): DiscoveredToolDefinition => ({
            ...createClientToolStub(definition, permissionsStore, {
              replayOnly: definition.replayOnly === true,
            }),
            filePath: `<client:${definition.name}>`,
            scope: "route-local",
          }),
        ),
      ]
      bypassCache = true
    }
    stateFields = stateFields ? [...stateFields, ...capStateFields] : capStateFields
    // Read from the final tool list, so nothing B4.run writes for the model
    // (prompt text, tool descriptions, offload stubs) names a tool that the
    // scope above withheld from this agent.
    const toolNames = new Set(tools.map((t) => t.name))
    agentToolNames = toolNames
    promptFragments = capPromptFragments.flatMap(
      (fragment) => fitToTools(fragment, toolNames) ?? [],
    )
    tools = tools.map((t) =>
      t.descriptionParts ? { ...t, description: textForTools(t.descriptionParts, toolNames) } : t,
    )
    streamTransformers = capStreamTransformers

    // Resolve and prepare children only after the guarded policy boundary has
    // allowed the current invocation. Child graphs are materialized natively;
    // `checkpointer: false` here resolves to "omitted", so LangGraph inherits
    // the parent's saver and a child checkpoints under its own `tools:<task>`
    // namespace — which is what `GET /threads/:id/turns` walks to restore it.
    const hasTaskTool = capTools.some((t) => t.name === "task")
    if (hasTaskTool) {
      const routeById = new Map(routeManifest.routes.map((route) => [route.id, route] as const))
      subagentResolver = buildGuardedSubagentResolver({
        cacheChildGraphs:
          options.sandboxManager === undefined && options.sandboxThreadId === undefined,
        fallbackDepth: options.subagentDepth ?? 0,
        fallbackParams: options.routeParams ?? {},
        ...(sandboxKey ? { fallbackRootSandboxKey: sandboxKey } : {}),
        fallbackSignal: options.signal ?? new AbortController().signal,
        interruptCapable: true,
        parentRouteId: options.routeId,
        permissions: permissionsStore,
        prepareChild: async (entry, context) => {
          const route = routeById.get(entry.routeId)
          if (!route) throw new Error(`Validated subagent route "${entry.routeId}" is unavailable.`)
          const childExecution = await childInputExecution(
            resolvedCheckpointer,
            routeAddress(route, context.params, routeManifest.routes),
            context.nativeConfig,
          )
          const childPrepared = await prepareRouteExecution({
            appRoot: options.appRoot,
            checkpointer: childExecution?.checkpointer ?? false,
            ...(childExecution ? { activeInput: childExecution.activeInput } : {}),
            permissionsStore: appPermissionsStore,
            routeManifest,
            ...(options.threadsStore ? { threadsStore: options.threadsStore } : {}),
            ...(options.memoryStore ? { memoryStore: options.memoryStore } : {}),
            ...(options.staticModules ? { staticModules: options.staticModules } : {}),
            ...(options.config ? { config: options.config } : {}),
            ...(options.bootFallbacks ? { bootFallbacks: options.bootFallbacks } : {}),
            isSubagent: true,
            ...(options.middlewareContext ? { middlewareContext: options.middlewareContext } : {}),
            ...(options.principal ? { principal: options.principal } : {}),
            routeFile: route.entryFile,
            routeId: route.id,
            routeParams: context.params,
            routePath: route.pathname,
            ...(options.sandboxManager ? { sandboxManager: options.sandboxManager } : {}),
            ...(context.rootSandboxKey ? { sandboxThreadId: context.rootSandboxKey } : {}),
            signal: context.signal,
            subagentDepth: context.depth,
          })
          if (!childPrepared.ok) throw new Error(childPrepared.message)
          const graph = await materializePreparedAgentGraph(
            childPrepared,
            options.middlewareContext,
            options.principal,
            childExecution?.activeInput,
          )
          assertResolvedSubagentGraph(graph)
          const recorded = withEpisodeRecording(graph, childPrepared)
          return {
            graph: childExecution
              ? bindProtocolChildGraph(recorded, childExecution, childPrepared.checkpointer)
              : recorded,
            routeId: route.id,
            routeKey: createRouteAssistantId(route.id, route.kind),
            ...(entry.description !== "" ? { description: entry.description } : {}),
          }
        },
        registry: subagentRegistry,
        routeParamNames: visibleParamNames,
      })
    }
  }

  // Authored tools receive a handle built from stable route preparation inputs
  // and the live tool-call signal.
  tools = tools.map((t) => ({
    ...t,
    run: (
      input: unknown,
      ctx: {
        readonly middleware?: Readonly<Record<string, unknown>>
        readonly principal?: import("@b4run/sdk").B4Principal
        readonly signal: AbortSignal
        readonly toolCallId?: string
        readonly step?: CreateWorkspaceFsOptions["step"]
      },
    ) =>
      t.run(input, {
        ...ctx,
        fs: createWorkspaceFs({
          ...workspaceFsOptions,
          signal: ctx.signal,
          ...(ctx.toolCallId ? { toolCallId: ctx.toolCallId } : {}),
          ...(ctx.step !== undefined ? { step: ctx.step } : {}),
        }),
        ...(admittedWorkspace ? { workspace: workspaceContext(ctx.signal) } : {}),
      }),
  }))

  return {
    normalized,
    ok: true,
    routeId: options.routeId,
    routeParamNames: visibleParamNames,
    checkpointer,
    permissionsStore,
    threadsStore,
    ...(offload ? { offload } : {}),
    ...(summarization ? { summarization } : {}),
    ...(promptFragments.length > 0 ? { promptFragments } : {}),
    stateFields,
    ...(streamTransformers.length > 0 ? { streamTransformers } : {}),
    ...(subagentResolver ? { subagentResolver } : {}),
    tools,
    workspaceFs,
    ...(sandboxBackends !== undefined ? { sandboxed: true } : {}),
    ...(memoryContext ? { memoryContext } : {}),
    ...(episodes ? { episodes } : {}),
    ...(bypassCache ? { bypassCache: true } : {}),
  }
}

/**
 * Record one episodic memory for a settled run (the auto-recorder seam).
 *
 * No-ops unless `memory.episodes.enabled`, a memory context was built for the
 * route, and writes are not "off"; failed runs are skipped when
 * `includeFailedRuns` is false. NEVER throws — the recorder must not fail (or
 * alter the result of) a user's run; it is awaited so the write is durable
 * before the result is returned.
 *
 * Lives on the request path (and so stays node-free): everything it needs —
 * the store, the namespace, the knobs — arrives on `PreparedRoute`.
 */
async function recordRunEpisode(args: {
  readonly memoryContext: import("@b4run/core").MemoryContext | undefined
  readonly episodes: ResolvedEpisodesConfig | undefined
  readonly outcome: "ok" | "error"
  readonly output?: unknown
  /**
   * Set by callers that drive the agent-adapter themselves (the stream and
   * invoke paths) and therefore SAW the turn park: on both of those the
   * interrupt surfaces only as a stream chunk, never on the final state.
   */
  readonly parked?: boolean
  readonly input: unknown
  readonly startedAt: number
  readonly threadId?: string
}): Promise<void> {
  const { memoryContext, episodes } = args
  if (!episodes?.enabled || !memoryContext) return
  if (memoryContext.writes === "off") return
  // An unscoped request has no namespace of its own to record into.
  if (memoryContext.unavailable !== undefined) return
  if (args.outcome === "error" && !episodes.includeFailedRuns) return
  // A parked (HITL-interrupted) turn is not a completed run — record nothing;
  // the completing resume turn records instead. Two detections, because the
  // signal differs by path: callers that drive the adapter pass `parked` from
  // the interrupt chunk they saw, while a subagent graph invoked directly
  // (see withEpisodeRecording) can get `__interrupt__` on its returned state.
  if (args.outcome === "ok" && (args.parked === true || hasPendingInterrupt(args.output))) return
  try {
    await recordEpisode(
      memoryContext.store,
      {
        namespace: memoryContext.namespace,
        // Prefer the final state's message history: on a resume turn the run
        // input is a Command({resume}) with no human message, while the last
        // human message in the full state IS the original question. Fall back
        // to the run input (error path — no final state).
        input: extractUserInputText(args.output) || extractUserInputText(args.input),
        outcome: args.outcome,
        // On the failure path the final state is unavailable — record no tools.
        toolsUsed: args.outcome === "ok" ? extractToolNames(args.output) : [],
        startedAt: args.startedAt,
        finishedAt: Date.now(),
        ttlMs: episodes.ttlMs,
        // No distinct run id exists in the runtime today; the checkpoint
        // threadId is the per-run identifier (a fresh `t-run-*` id is minted
        // per invocation when the caller does not thread one).
        ...(args.threadId ? { runId: args.threadId, threadId: args.threadId } : {}),
      },
      { cap: episodes.cap },
    )
  } catch {
    // recordEpisode already never throws; this guards the extraction helpers
    // too so the recorder can never fail a user's run.
  }
}

export async function executeRouteAtResolvedPath(
  options: BootResolvedInstances & {
    readonly appRoot: string
    readonly input: unknown
    /** Trusted adapter boundary for standard protocol callers; absent for native callers. */
    readonly protocol?: ProtocolBoundaryOptions
    readonly invocationConfig?: {
      readonly tags?: readonly string[]
      readonly recursionLimit?: number
    }
    readonly isSubagent?: boolean
    readonly middlewareContext?: Readonly<Record<string, unknown>>
    /** Who started the run — see `B4ToolContext.principal`. */
    readonly principal?: B4Principal
    readonly routeFile: string
    readonly routeId: string
    readonly routePath: string
    readonly sandboxManager?: SandboxManager
    /** Sandbox scoping key override — see `executeResolvedRoute`. */
    readonly sandboxThreadId?: string
    readonly signal?: AbortSignal
    readonly stopSignal?: AbortSignal
    readonly startedAt: number
    readonly threadId?: string
  },
  scenarioInvocation?: ScenarioRouteInvocation,
): Promise<RuntimeExecutionResult> {
  let releaseSandbox: (() => void) | undefined
  let mode: RuntimeExecutionMode | null = null
  // Episode-recorder context, captured once prepare succeeds so the catch
  // path can record failed runs too. Absent (recorder no-op) until then.
  let epMemoryContext: import("@b4run/core").MemoryContext | undefined
  let epConfig: ResolvedEpisodesConfig | undefined
  let epThreadId: string | undefined

  try {
    const routeInput = options.protocol
      ? normalizeProtocolInput(options.input, options.protocol)
      : options.input
    const sandboxRunKey = options.sandboxThreadId ?? options.threadId
    releaseSandbox = sandboxRunKey ? options.sandboxManager?.retain(sandboxRunKey) : undefined
    const prepared = await prepareRouteExecutionForInvocation(
      {
        ...options,
        isSubagent: options.isSubagent ?? false,
      },
      scenarioInvocation,
    )

    if (!prepared.ok) {
      return createRuntimeFailureResult({
        appRoot: options.appRoot,
        executionSource: "in-process",
        kind: "execution_error",
        message: prepared.message,
        mode,
        routeId: options.routeId,
        routePath: options.routePath,
        startedAt: options.startedAt,
      })
    }

    const {
      normalized,
      tools,
      stateFields,
      promptFragments,
      streamTransformers,
      subagentResolver,
      checkpointer,
      offload,
      summarization,
      workspaceFs,
      sandboxed,
      bypassCache,
    } = prepared
    mode = normalized.kind
    const threadId =
      options.threadId ??
      (normalized.kind === "agent"
        ? `t-run-${globalThis.crypto.randomUUID().slice(0, 8)}`
        : undefined)
    epMemoryContext = prepared.memoryContext
    epConfig = prepared.episodes
    epThreadId = threadId

    const context = createB4Context({
      ...(options.middlewareContext ? { middleware: options.middlewareContext } : {}),
      ...(options.principal ? { principal: options.principal } : {}),
      fs: workspaceFs,
      ...(options.threadId ? { threadId: options.threadId } : {}),
      tools,
      ...(options.signal ? { signal: options.signal } : {}),
      ...(options.stopSignal ? { stopSignal: options.stopSignal } : {}),
    })

    const { output, parked } = await invokeEntry(
      normalized.kind,
      normalized.entry,
      routeInput,
      context,
      {
        ...(options.activeInput ? { activeInput: options.activeInput } : {}),
        ...(checkpointer ? { checkpointer } : {}),
        ...(options.middlewareContext ? { middlewareContext: options.middlewareContext } : {}),
        ...(options.principal ? { principal: options.principal } : {}),
        routeId: options.routeId,
        ...(stateFields ? { stateFields } : {}),
        tools,
        ...(offload ? { offload } : {}),
        ...(summarization ? { summarization } : {}),
        ...(options.signal ? { signal: options.signal } : {}),
        ...(options.stopSignal ? { stopSignal: options.stopSignal } : {}),
        ...(promptFragments && promptFragments.length > 0 ? { promptFragments } : {}),
        ...(streamTransformers && streamTransformers.length > 0 ? { streamTransformers } : {}),
        ...(subagentResolver ? { subagentResolver } : {}),
        ...(threadId ? { threadId } : {}),
        ...(bypassCache ? { bypassCache: true } : {}),
        ...(sandboxed ? { sandboxed: true } : {}),
      },
    )

    // Validate the declared output before recording a successful episode.
    // Keep the raw state for episode input/tool facts and park detection.
    const resultOutput = options.protocol
      ? normalizeProtocolOutput(output, options.protocol.output)
      : output

    // Record before returning so the write is durable when the caller observes
    // the result. A parked turn records on the completing resume turn instead.
    await recordRunEpisode({
      memoryContext: epMemoryContext,
      episodes: epConfig,
      outcome: "ok",
      output,
      parked,
      input: options.input,
      startedAt: options.startedAt,
      ...(threadId ? { threadId } : {}),
    })

    return createRuntimeSuccessResult({
      appRoot: options.appRoot,
      executionSource: "in-process",
      mode: normalized.kind,
      output: resultOutput,
      routeId: options.routeId,
      routePath: options.routePath,
      startedAt: options.startedAt,
    })
  } catch (error) {
    const kind = isBoundaryError(error) ? "unsupported_route_boundary" : "execution_error"
    const message = formatErrorMessage(error)

    if (isCooperativeStop(error)) {
      return createRuntimeSuccessResult({
        appRoot: options.appRoot,
        executionSource: "in-process",
        mode: mode ?? "agent",
        diagnostics: { cooperativeStop: true },
        output: { cancelled: true },
        routeId: options.routeId,
        routePath: options.routePath,
        startedAt: options.startedAt,
      })
    }
    await recordRunEpisode({
      memoryContext: epMemoryContext,
      episodes: epConfig,
      outcome: "error",
      input: options.input,
      startedAt: options.startedAt,
      ...(epThreadId ? { threadId: epThreadId } : {}),
    })

    return createRuntimeFailureResult({
      appRoot: options.appRoot,
      executionSource: "in-process",
      kind,
      message,
      mode,
      routeId: options.routeId,
      routePath: options.routePath,
      startedAt: options.startedAt,
    })
  } finally {
    try {
      const key = options.sandboxThreadId ?? options.threadId
      if (key) await options.sandboxManager?.settle(key, options.signal)
    } finally {
      releaseSandbox?.()
    }
  }
}

/** Settled result of one non-streaming route invocation. `parked` is only ever
 *  true for an agent route: no other entry kind can park on a HITL interrupt. */
interface InvokeEntryResult {
  readonly output: unknown
  readonly parked: boolean
}

async function invokeEntry(
  kind: "agent" | "chain" | "graph" | "workflow",
  entry: unknown,
  input: unknown,
  context: unknown,
  agentContext?: {
    readonly activeInput?: BackendActiveInput
    readonly bypassCache?: boolean
    readonly checkpointer?: BaseCheckpointSaver
    readonly middlewareContext?: Readonly<Record<string, unknown>>
    /** Who started the run — see `B4ToolContext.principal`. */
    readonly principal?: B4Principal
    readonly offload?: OffloadFn
    readonly summarization?: ResolvedSummarizationConfig
    readonly routeId: string
    readonly signal?: AbortSignal
    readonly stopSignal?: AbortSignal
    readonly stateFields?: readonly ResolvedStateField[]
    readonly tools: ReadonlyArray<{
      readonly description?: string
      readonly name: string
      readonly run: (
        input: unknown,
        context: {
          readonly middleware?: Readonly<Record<string, unknown>>
          readonly principal?: import("@b4run/sdk").B4Principal
          readonly signal: AbortSignal
        },
      ) => Promise<unknown> | unknown
      readonly schema?: unknown
    }>
    readonly promptFragments?: ReadonlyArray<NonNullable<CapabilityContribution["promptFragment"]>>
    readonly streamTransformers?: ReadonlyArray<
      NonNullable<CapabilityContribution["streamTransformers"]>[number]
    >
    readonly subagentResolver?: SubagentResolver
    readonly threadId?: string
    readonly sandboxed?: boolean
  },
): Promise<InvokeEntryResult> {
  if (kind === "agent") {
    if (!agentContext?.checkpointer) {
      throw new Error(
        "[b4] invokeEntry called for an agent route without a checkpointer. This is an internal bug — please report it.",
      )
    }
    // executeAgentTurn, not executeAgent: the adapter emits `done` for a
    // PARKED turn too, so the final state alone cannot tell a park from a
    // completion — the interrupt surfaces only as a chunk on this path.
    return await executeAgentTurn({
      checkpointer: agentContext.checkpointer,
      ...(agentContext.activeInput ? { activeInput: agentContext.activeInput } : {}),
      entry,
      input,
      ...(agentContext?.middlewareContext
        ? { middlewareContext: agentContext.middlewareContext }
        : {}),
      ...(agentContext?.principal ? { principal: agentContext.principal } : {}),
      routeParamNames: routeParamNames(agentContext.routeId),
      signal: agentContext?.signal ?? new AbortController().signal,
      ...(agentContext?.stopSignal ? { stopSignal: agentContext.stopSignal } : {}),
      ...(agentContext?.stateFields ? { stateFields: agentContext.stateFields } : {}),
      tools: agentContext?.tools ?? [],
      ...(agentContext?.offload ? { offload: agentContext.offload } : {}),
      ...(agentContext?.summarization ? { summarization: agentContext.summarization } : {}),
      ...(agentContext?.promptFragments && agentContext.promptFragments.length > 0
        ? { promptFragments: agentContext.promptFragments }
        : {}),
      ...(agentContext?.streamTransformers && agentContext.streamTransformers.length > 0
        ? { streamTransformers: agentContext.streamTransformers }
        : {}),
      ...(agentContext?.subagentResolver
        ? { subagentResolver: agentContext.subagentResolver }
        : {}),
      ...(agentContext?.threadId ? { threadId: agentContext.threadId } : {}),
      ...(agentContext?.bypassCache ? { bypassCache: true } : {}),
      ...(agentContext?.sandboxed ? { sandboxed: true } : {}),
    })
  }

  const adapter =
    kind === "chain" ? chainAdapter : kind === "workflow" ? workflowAdapter : graphAdapter
  const output = await adapter.execute(
    entry,
    input,
    context as import("./b4-context.js").B4RouteContext,
  )
  return { output, parked: false }
}

export interface StaticDescriptorMaps {
  readonly descriptorRouteIndex: DescriptorRouteIndex
  readonly routeDescriptors: ReadonlyMap<string, B4Agent>
}

let staticDescriptorMapsCache = new WeakMap<B4StaticModules, StaticDescriptorMaps>()

/**
 * Test-only: reset the static descriptor-map WeakMap. The dynamic
 * descriptor-route map lives in `execute-route.ts` (it imports entry files);
 * that module's `__resetDescriptorRouteMapCacheForTests` clears both.
 */
export function __resetStaticDescriptorMapsForTests(): void {
  staticDescriptorMapsCache = new WeakMap()
}

/**
 * Static-modules fast path: derive both descriptor maps from the manifest.
 * Only agent routes whose normalized `module.entry` passes `isB4Agent`
 * appear (workflow/graph/chain routes are excluded; the entry may come from
 * the default export or a named `agent` export). No entry file is ever
 * imported from disk (closes the last B2 dynamic-import hole; edge runtimes
 * have no disk to import from).
 */
export function buildDescriptorMapsFromStaticModules(
  modules: B4StaticModules,
): StaticDescriptorMaps {
  const mutableDescriptorRouteIndex = new Map<B4Agent, string[]>()
  const routeDescriptors = new Map<string, B4Agent>()
  for (const route of modules.routes) {
    if (route.kind === "agent" && isB4Agent(route.module.entry)) {
      mutableDescriptorRouteIndex.set(route.module.entry, [
        ...(mutableDescriptorRouteIndex.get(route.module.entry) ?? []),
        route.routeId,
      ])
      routeDescriptors.set(route.routeId, route.module.entry)
    }
  }
  const descriptorRouteIndex: DescriptorRouteIndex = new Map(
    [...mutableDescriptorRouteIndex].map(([descriptor, routeIds]) => [descriptor, routeIds.sort()]),
  )
  return { descriptorRouteIndex, routeDescriptors }
}

/** Memoized per manifest object identity — stable for the process lifetime. */
export function getCachedStaticDescriptorMaps(modules: B4StaticModules): StaticDescriptorMaps {
  let maps = staticDescriptorMapsCache.get(modules)
  if (!maps) {
    maps = buildDescriptorMapsFromStaticModules(modules)
    staticDescriptorMapsCache.set(modules, maps)
  }
  return maps
}

/**
 * One `MarkerFs` per manifest, built on first use. The manifest is immutable
 * and process-wide, so the cache is a WeakMap keyed on it — never rebuilt per
 * request, never leaked past the manifest's lifetime. `null` records "this
 * manifest bundles no marker files" so the union is not recomputed per route.
 * Markers that normally re-read per turn (memory.md) get the same build-time
 * content on every read through this facade — correct for an immutable
 * bundle that nothing on the edge can write to.
 */
const staticMarkerFsCache = new WeakMap<B4StaticModules, MarkerFs | null>()

function getStaticMarkerFs(modules: B4StaticModules | undefined): MarkerFs | undefined {
  if (!modules) return undefined
  let cached = staticMarkerFsCache.get(modules)
  if (cached === undefined) {
    const files = staticModulesMarkerFiles(modules)
    cached = files ? staticMarkerFs(files) : null
    staticMarkerFsCache.set(modules, cached)
  }
  return cached ?? undefined
}

export interface ChildPreparationContext {
  readonly callId: string
  readonly depth: number
  readonly params: Readonly<Record<string, string>>
  readonly rootSandboxKey?: string
  readonly signal: AbortSignal
  readonly nativeConfig: RunnableConfig
}

const MAX_CHILD_GRAPH_CACHE_ENTRIES = 32

export function buildGuardedSubagentResolver(args: {
  readonly cacheChildGraphs?: boolean
  readonly fallbackDepth?: number
  readonly fallbackParams?: Readonly<Record<string, string>>
  readonly fallbackRootSandboxKey?: string
  readonly fallbackSignal?: AbortSignal
  readonly interruptCapable: boolean
  readonly parentRouteId: string
  readonly permissions?: PermissionsStore
  readonly prepareChild: (
    entry: ResolvedSubagent,
    context: ChildPreparationContext,
  ) => Promise<ResolvedSubagentGraph>
  readonly registry: readonly ResolvedSubagent[]
  readonly routeParamNames?: readonly string[]
}): SubagentResolver {
  const childGraphCache = new Map<string, Promise<ResolvedSubagentGraph>>()
  const stableSignal = args.fallbackSignal ?? new AbortController().signal

  return async (request) => {
    const requestSignal = request.config.signal
    const signal = requestSignal ?? stableSignal
    const threadId = readStringConfigurable(request.config, "thread_id")
    const params = readRouteParams(
      request.config,
      args.routeParamNames ?? Object.keys(args.fallbackParams ?? {}),
      args.fallbackParams ?? {},
    )
    const b4 = readB4Metadata(request.config)
    const parentDepth = readNonNegativeInteger(b4.subagent_depth) ?? args.fallbackDepth ?? 0
    const rootSandboxKey = readNonEmptyString(b4.root_sandbox_key) ?? args.fallbackRootSandboxKey

    const result = await resolveGuardedSubagent({
      callId: request.callId,
      input: request.input,
      interruptCapable: args.interruptCapable && threadId !== undefined,
      name: request.name,
      ...(args.permissions ? { permissions: args.permissions } : {}),
      registry: args.registry,
      resolve: async (entry) => {
        const context: ChildPreparationContext = {
          nativeConfig: request.config,
          callId: request.callId,
          depth: parentDepth + 1,
          params,
          ...(rootSandboxKey ? { rootSandboxKey } : {}),
          signal,
        }
        if (
          args.cacheChildGraphs === false ||
          requestSignal === undefined ||
          requestSignal !== stableSignal
        ) {
          return args.prepareChild(entry, context)
        }

        const cacheKey = childGraphCacheKey(entry, context)
        const cached = childGraphCache.get(cacheKey)
        if (cached) {
          childGraphCache.delete(cacheKey)
          childGraphCache.set(cacheKey, cached)
          return cached
        }

        const pending = args.prepareChild(entry, context).catch((error: unknown) => {
          if (childGraphCache.get(cacheKey) === pending) childGraphCache.delete(cacheKey)
          throw error
        })
        if (childGraphCache.size >= MAX_CHILD_GRAPH_CACHE_ENTRIES) {
          const oldestKey = childGraphCache.keys().next().value
          if (oldestKey !== undefined) childGraphCache.delete(oldestKey)
        }
        childGraphCache.set(cacheKey, pending)
        return pending
      },
      runtime: {
        parentRouteId: args.parentRouteId,
        ...(Object.keys(params).length > 0 ? { params } : {}),
        signal,
        ...(threadId ? { threadId } : {}),
      },
    })

    return result.ok ? { child: result.value, ok: true } : { message: result.message, ok: false }
  }
}

function childGraphCacheKey(entry: ResolvedSubagent, context: ChildPreparationContext): string {
  return JSON.stringify([
    entry.routeId,
    context.depth,
    context.rootSandboxKey ?? null,
    context.nativeConfig.configurable?.checkpoint_ns ?? null,
    Object.entries(context.params).sort(([left], [right]) => left.localeCompare(right)),
  ])
}

async function materializePreparedAgentGraph(
  prepared: PreparedRoute,
  middlewareContext?: Readonly<Record<string, unknown>>,
  principal?: B4Principal,
  activeInput?: BackendActiveInput,
  responseFormat?: JsonSchemaResponseFormat,
  finalizeAnswer?: FinalizeAnswer,
): Promise<unknown> {
  if (prepared.normalized.kind !== "agent" || !isB4Agent(prepared.normalized.entry)) {
    throw new Error(
      `[b4] Route "${prepared.routeId}" must export a B4.run agent descriptor to be materialized.`,
    )
  }
  return materializeAgentGraph({
    ...(responseFormat ? { responseFormat } : {}),
    ...(activeInput ? { activeInput } : {}),
    ...(finalizeAnswer ? { finalizeAnswer } : {}),
    ...(prepared.bypassCache ? { bypassCache: true } : {}),
    ...(prepared.checkpointer ? { checkpointer: prepared.checkpointer } : {}),
    descriptor: prepared.normalized.entry,
    ...(middlewareContext ? { middlewareContext } : {}),
    ...(principal ? { principal } : {}),
    ...(prepared.offload ? { offload: prepared.offload } : {}),
    ...(prepared.promptFragments ? { promptFragments: prepared.promptFragments } : {}),
    routeParamNames: prepared.routeParamNames,
    ...(prepared.sandboxed ? { sandboxed: true } : {}),
    ...(prepared.stateFields ? { stateFields: prepared.stateFields } : {}),
    ...(prepared.streamTransformers ? { streamTransformers: prepared.streamTransformers } : {}),
    ...(prepared.subagentResolver ? { subagentResolver: prepared.subagentResolver } : {}),
    ...(prepared.summarization ? { summarization: prepared.summarization } : {}),
    tools: prepared.tools,
  })
}

function assertResolvedSubagentGraph(
  value: unknown,
): asserts value is ResolvedSubagentGraph["graph"] {
  if (
    typeof value !== "object" ||
    value === null ||
    !("invoke" in value) ||
    typeof value.invoke !== "function"
  ) {
    throw new Error("Materialized subagent graph does not expose invoke(input, config).")
  }
}

/** Only an already guarded/owner-bound child receives this internal handle. */
export function bindProtocolChildGraph(
  graph: ResolvedSubagentGraph["graph"],
  execution: NonNullable<Awaited<ReturnType<typeof childInputExecution>>>,
  saver: BaseCheckpointSaver | undefined = execution.checkpointer,
): ResolvedSubagentGraph["graph"] {
  const bound: ResolvedSubagentGraph["graph"] = {
    async invoke(input, config) {
      const invocation = await runtimeChildExecutionConfig(execution.checkpointer, config)
      let reason = "namespace_completed"
      try {
        const result = await graph.invoke(input, {
          ...invocation,
          configurable: {
            ...invocation.configurable,
            __pregel_checkpointer: saver,
          },
        })
        if (typeof result === "object" && result !== null && "__interrupt__" in result)
          reason = "namespace_parked"
        return result
      } catch (error) {
        reason = isGraphInterrupt(error) ? "namespace_parked" : "namespace_stopped"
        throw error
      } finally {
        await execution.retire(reason)
      }
    },
  }
  bindRuntimeChildReplayReader(bound, async (config) => {
    const invocation = await runtimeChildExecutionConfig(
      execution.checkpointer,
      config,
      "replay-read",
    )
    return execution.checkpointer.getTuple(invocation)
  })
  return bound
}

function withEpisodeRecording(
  graph: ResolvedSubagentGraph["graph"],
  prepared: PreparedRoute,
): ResolvedSubagentGraph["graph"] {
  return {
    invoke: async (input, config) => {
      const startedAt = Date.now()
      const threadId = readStringConfigurable(config, "thread_id")
      try {
        const output = await graph.invoke(input, config)
        await recordRunEpisode({
          memoryContext: prepared.memoryContext,
          episodes: prepared.episodes,
          outcome: "ok",
          output,
          input,
          startedAt,
          ...(threadId ? { threadId } : {}),
        })
        return output
      } catch (error) {
        if (
          !isGraphBubbleUp(error) &&
          !isCooperativeStop(error) &&
          !config.signal?.aborted &&
          !isAbortError(error)
        ) {
          await recordRunEpisode({
            memoryContext: prepared.memoryContext,
            episodes: prepared.episodes,
            outcome: "error",
            input,
            startedAt,
            ...(threadId ? { threadId } : {}),
          })
        }
        throw error
      }
    },
  }
}

function isAbortError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false
  const candidate = error as {
    readonly code?: unknown
    readonly name?: unknown
  }
  return candidate.name === "AbortError" || candidate.code === "ABORT_ERR"
}

function findReservedTaskPolicyError(
  descriptor: B4Agent | undefined,
  routeId: string,
): string | undefined {
  const tools = (descriptor as unknown as { readonly tools?: Record<string, unknown> } | undefined)
    ?.tools
  if (!tools || typeof tools !== "object") return undefined
  for (const field of ["allow", "deny", "approve"] as const) {
    if (Array.isArray(tools[field]) && toolScopeEntryNames(tools[field]).includes("task")) {
      return `[B4_E1004] Parent route "${routeId}": tools.${field} references the reserved internal "task" tool. Remove that entry and use delegation to control subagent dispatch.`
    }
  }
  if (
    typeof tools.constrain === "object" &&
    tools.constrain !== null &&
    Object.hasOwn(tools.constrain, "task")
  ) {
    return `[B4_E1004] Parent route "${routeId}": tools.constrain references the reserved internal "task" tool. Remove that entry and use delegation to control subagent dispatch.`
  }
  return undefined
}

/** Tool names in an allow/deny/approve list; an approve entry may be `{ tool, allowAlways }`. */
function toolScopeEntryNames(entries: readonly unknown[]): readonly unknown[] {
  return entries.map((entry) =>
    typeof entry === "object" && entry !== null
      ? (entry as { readonly tool?: unknown }).tool
      : entry,
  )
}

function readB4Metadata(config: RunnableConfig): Record<string, unknown> {
  const b4 = config.metadata?.b4
  return typeof b4 === "object" && b4 !== null && !Array.isArray(b4)
    ? (b4 as Record<string, unknown>)
    : {}
}

function readNonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined
}

function readNonNegativeInteger(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : undefined
}

function readStringConfigurable(config: RunnableConfig, key: string): string | undefined {
  return readNonEmptyString(config.configurable?.[key])
}

function readRouteParams(
  config: RunnableConfig,
  names: readonly string[],
  fallback: Readonly<Record<string, string>>,
): Readonly<Record<string, string>> {
  const params: Record<string, string> = { ...fallback }
  for (const name of names) {
    const value = config.configurable?.[name]
    if (typeof value === "string") params[name] = value
  }
  return params
}

function buildOffload(
  config: B4Config | undefined,
  filesystem: FilesystemBackend | undefined,
  signal: AbortSignal,
  appRoot: string,
  fallbacks: RuntimeBootFallbacks | undefined,
  sandboxWorkspaceRoot: string | undefined,
  agentToolNames: () => ReadonlySet<string> | undefined,
): OffloadFn | undefined {
  const root = appRoot
  // No filesystem fallback and no explicit backend means there is nowhere to
  // spill large tool output to — offloading stays off rather than throwing,
  // since it is an optimization, not a capability the route asked for.
  //
  // Still the right answer here, and deliberately unchanged: an app that never
  // configured `toolOutput` asked for nothing, on node or anywhere else. An app
  // that DID configure it on a filesystem-less runtime is a different case —
  // that one is a dead config key, and it is raised as B4_E1005 at boot by
  // `collectRuntimeCapabilityGaps`, before any request reaches this function.
  //
  // A managed sandbox workspace (admitted only when `<appRoot>/workspace`
  // exists) spills into ITS root through ITS backend, so the stub's
  // `tool-outputs/…` path resolves for the sandboxed readFile tool exactly as a
  // local one does.
  if (!fallbacks?.hasWorkspaceDir(root)) return undefined
  // `fallbacks` is non-null from here — the probe above returns otherwise.
  const workspaceRoot = sandboxWorkspaceRoot ?? pureJoin(root, "workspace")
  const t = config?.toolOutput ?? {}
  const store = new OffloadStore({
    backend: filesystem ?? fallbacks.defaultFilesystem(),
    workspaceRoot,
    signal,
    maxBytes: t.maxBytes ?? 268_435_456,
    ttlMs: t.ttlMs ?? 10_800_000,
    gcThrottleMs: t.gcThrottleMs ?? 10_000,
  })
  const thresholdChars = t.offloadThresholdChars ?? 40_000
  const previewLines = t.previewLines ?? 10
  const exempt = exemptToolSet(t.noOffloadTools)
  return (content, toolName, toolCallId, liveSignal) => {
    // Retrieval/inspection tools (readFile, listDir, …) must never be
    // offloaded: their output IS the content the agent asked to read, so
    // re-offloading it would replace it with another pointer and make the
    // offloaded data permanently unreadable.
    if (exempt.has(toolName)) return Promise.resolve(content)
    const toolNames = agentToolNames()
    return offloadToolOutput(content, {
      toolName,
      thresholdChars,
      previewLines,
      ...(liveSignal ? { signal: liveSignal } : {}),
      store,
      ...(toolCallId ? { toolCallId } : {}),
      ...(toolNames ? { toolNames } : {}),
      onError: warnOffloadFailure,
    })
  }
}

const warnedOffloadFailures = new Set<string>()

/**
 * A failed spill truncates the output instead of inlining it (see
 * `offloadToolOutput`); tell the developer once per distinct cause, since a
 * misconfigured spill path fails every oversized call the same way.
 */
function warnOffloadFailure(message: string): void {
  if (warnedOffloadFailures.has(message)) return
  warnedOffloadFailures.add(message)
  console.warn(
    `B4.run: tool-output offloading failed (${message}); oversized tool output is being truncated instead of saved to tool-outputs/.`,
  )
}

function buildSummarization(
  config: B4Config | undefined,
  routeModel: string | undefined,
): ResolvedSummarizationConfig | undefined {
  const s = config?.summarization
  if (!s?.enabled) return undefined
  const model = s.model ?? routeModel
  if (!model) return undefined // no model to summarize with — cannot enable
  return {
    maxTokens: s.maxTokens ?? 12_000,
    keepRecentTurns: s.keepRecentTurns ?? 6,
    model,
    tokenCounter: s.tokenCounter ?? defaultTokenCounter,
    // The core config types `messages` as `readonly unknown[]` because
    // @b4run/core cannot depend on @langchain/core. At runtime these are
    // BaseMessage instances, so the cast to SummarizeFn is sound.
    summarize:
      (s.summarize as unknown as ResolvedSummarizationConfig["summarize"] | undefined) ??
      defaultSummarize,
  }
}

/**
 * Tool names whose output is never offloaded: the built-in retrieval/inspection
 * tools (always exempt) unioned with any caller-provided names. Exported for
 * unit testing.
 */
export function exemptToolSet(noOffloadTools?: readonly string[]): ReadonlySet<string> {
  return new Set<string>(["readFile", "listDir", ...(noOffloadTools ?? [])])
}

function isBoundaryError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false
  }

  return (
    /must export exactly one of/.test(error.message) ||
    /exports neither/.test(error.message) ||
    error.message === "Workflow entry must be a function" ||
    error.message === "Graph entry must be a function or expose invoke(input)" ||
    error.message === "Chain entry must expose invoke(input)"
  )
}
