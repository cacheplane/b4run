import { createPlanningMarker, staticMarkerFs } from "@b4run/core"
import { agentBackendAdapter } from "@b4run/langchain/internal/runtime"
import { createThreadPermissionsStore } from "@b4run/permissions"
import type { RuntimeStorageFactory, RuntimeTransaction } from "@b4run/sdk/agent-protocol"
import { type AdmissionServiceOptions, createAdmissionService } from "../../runtime/admission.js"
import type {
  BootResolvedInstances,
  PrepareRouteExecutionOptions,
} from "../../runtime/execute-route-core.js"
import { getPreparedRouteModules } from "../../runtime/execute-route-core.js"
import { createExecutionHost } from "../../runtime/executor.js"
import { createInputService } from "../../runtime/inputs.js"
import { createPermissionService } from "../../runtime/permissions.js"
import { type ProtocolLimits, resolveProtocolLimits } from "../../runtime/protocol-limits.js"
import { pureDirname } from "../../runtime/pure-path.js"
import { runShutdownSteps } from "../../runtime/shutdown.js"
import {
  createRuntimeStorageHost,
  runtimeAdmissionOpen,
  runtimeStorageRegistration,
} from "../../runtime/storage-host.js"
import { createTeardownWorker } from "../../runtime/teardown.js"
import { createProtocolThreadReader } from "../../runtime/thread-resources.js"
import { webhookService } from "../../runtime/webhooks.js"
import { workspaceDiscovery } from "../thread-workspace-http.js"
import {
  AgentCatalogError,
  type AgentCatalogOptions,
  authorizeProtocolAgent,
  authorizeProtocolExecution,
  createAgentCatalog,
} from "./catalog.js"
import { ProtocolError, protocolErrorResponse } from "./errors.js"
import { bindProtocolRequestLimit, readProtocolBody, requireNoQuery } from "./http.js"
import { invokeProtocolRoute, resolvedProtocolGraph, stoppedTurnPreparation } from "./invoke.js"
import { mergePublicMessages } from "./messages.js"
import { protocolRecord } from "./metadata.js"
import { drainNativeResponses } from "./native-post.js"
import { readNativeSnapshot } from "./native-snapshot.js"
import { handleAgentRoutes } from "./routes-agents.js"
import { handleCommandRoutes } from "./routes-commands.js"
import { handleRunRoutes } from "./routes-runs.js"
import { handleStoreRoutes } from "./routes-store.js"
import { drainProtocolStreams, handleStreamRoutes } from "./routes-stream.js"
import { createProtocolThreadService, handleThreadRoutes } from "./routes-threads.js"
import type { ProtocolServices } from "./services.js"
import type { StoreService } from "./store-service.js"

export type ProtocolBoot = Pick<
  AgentCatalogOptions,
  | "appRoot"
  | "registry"
  | "resolved"
  | "clientTools"
  | "middleware"
  | "approvalGrants"
  | "config"
  | "boot"
> &
  Pick<BootResolvedInstances, "memoryStore" | "permissionsStore" | "threadsStore"> &
  Pick<PrepareRouteExecutionOptions, "sandboxManager"> &
  Pick<
    ProtocolServices,
    "policy" | "shutdown" | "apAttachMaxViewers" | "apSseHeartbeatIntervalMs"
  > & {
    readonly protocolLimits: ProtocolLimits
    readonly middlewareAfterFor?: import("../middleware.js").MiddlewareAfterFor
    readonly websocket?: boolean
    readonly nodeLifetime?: boolean
    readonly webhookTransport?: typeof import("../../runtime/webhook-transport.js").createWebhookTransport
    readonly isInspecting?: (id: string) => boolean
    readonly nativeStores?: (
      request: Request,
    ) => Required<Pick<BootResolvedInstances, "threadsStore" | "checkpointer">>
    readonly storeService?: (request: Request) => StoreService
    readonly storeCapability?: (
      request: Request,
    ) => Promise<import("@b4run/sdk/agent-protocol").CapabilityStoreV1 | undefined>
    readonly factory?: RuntimeStorageFactory
  }

const chatSchema = {
  type: "object",
  properties: {
    messages: {
      type: "array",
      items: {
        type: "object",
        properties: { id: { type: "string" }, role: { type: "string" }, content: {} },
      },
    },
  },
}
const responseSchema = {
  type: "object",
  additionalProperties: false,
  properties: { decision: { enum: ["once", "always", "deny"] }, grant: { type: "string" } },
  required: ["decision"],
}
function discovery(
  options: ProtocolBoot,
  request: Request,
  storage?: ProtocolServices["storage"],
  webhooks?: ProtocolServices["webhooks"],
  agentId?: string,
) {
  const backend = storage && runtimeStorageRegistration(storage)
  const workspace = workspaceDiscovery(options.sandboxManager?.workspaceProtocol)
  const profile =
    options.nodeLifetime && backend?.engine
      ? backend.engine === "postgres"
        ? "node-postgres"
        : "node-sqlite"
      : "host-reduced"
  const background = profile !== "host-reduced"
  const grants = options.approvalGrants?.mode ?? "off"
  const catalogOptions: AgentCatalogOptions = {
    ...options,
    request,
    limits: {
      ...workspace.limits,
      ...options.protocolLimits,
      ...(webhooks ? { pendingWebhooks: webhooks.maxPending } : {}),
    },
    ...(backend
      ? {
          messageSchema: { input_schema: chatSchema, output_schema: chatSchema },
          capabilities: (route, descriptor) => ({
            ...workspace.capabilities,
            "ap.io.messages": descriptor,
            "ap.io.streaming": true,
            "run.b4.protocol": {
              v: 1,
              openapi: "0.1.6",
              cddl: "0.0.20",
              profile,
              transports: {
                commands: true,
                sse: true,
                websocket: Boolean(background && options.websocket && backend.historySigningKey),
              },
              backgroundRuns: background,
              continueAfterDisconnect: background,
              webhooks: Boolean(webhooks),
            },
            "run.b4.recovery": {
              v: 1,
              threadMetadata: "b4",
              historyMetadata: "b4",
              eventEnvelope: "b4",
              replaySeconds: 86400,
              replayBytes: 67108864,
              resultSecondsAfterTemporaryCleanup: 604800,
              receiptSecondsAfterSettlement: 604800,
            },
            ...(descriptor
              ? {
                  "run.b4.permissions": {
                    v: 1,
                    completeSet: true,
                    decisions: ["once", "always", "deny"],
                    grants,
                    allowAlways: Boolean(options.permissionsStore),
                    responseSchema,
                  },
                }
              : {}),
            "run.b4.controls": {
              v: 1,
              injection: descriptor && background,
              systemInjection: false,
              rollback: background && Boolean(backend.rollback),
              stateEdit: descriptor,
              copy: !!backend.supportsCopy && (route.mode !== "agent" || descriptor),
              fork: background && descriptor && !!backend.supportsCopy,
              forkNamespaces: "root",
              resume: { update: false, goto: false, config: false },
            },
          }),
        }
      : {}),
  }
  return createAgentCatalog(catalogOptions, agentId)
}

// Workspace associations, staged quota and inspector leases share a single
// local installation owner. A shared runtime could admit a Run on a different
// replica during inspection or retain staged bytes under a separate quota.
function assertWorkspaceOwner(options: ProtocolBoot, exclusive: boolean) {
  const workspace = options.sandboxManager?.workspaceProtocol
  if (!exclusive && (workspace?.read || workspace?.staged))
    throw new Error(
      "HTTP workspace inspection and staging require a single-owner SQLite runtime. " +
        "Disable sandbox.workspaceRead and sandbox.stagedWorkspaces on shared runtimes.",
    )
}

async function start(options: ProtocolBoot) {
  if (!options.factory) throw new ProtocolError("storage_unavailable")
  const storage = await createRuntimeStorageHost(
    options.factory,
    options.sandboxManager
      ? {}
      : {
          prepareTemporaryCleanup: async ({ installationId, threadId, generation }) => ({
            kind: "none",
            installationId,
            threadId,
            generation,
          }),
        },
  )
  // A request's stores may be disposed before a background worker starts.
  // Only boot-owned instances and factories can serve durable execution.
  // A resource-only replica must not claim another replica's queued work.
  const executionAvailable = Boolean(
    options.boot?.bootFallbacks ||
      ((options.threadsStore ?? options.config?.threadsStore) &&
        (options.permissionsStore ?? options.config?.permissions?.store) &&
        (options.memoryStore ||
          options.config?.memory?.store ||
          !options.boot?.staticModules?.routes.some((route) => route.memory))),
  )
  const cleanup: Array<() => void | Promise<void>> = [() => storage.close()]
  try {
    const backend = runtimeStorageRegistration(storage)
    assertWorkspaceOwner(options, backend.engine === "sqlite")
    const historyKey = await backend.historySigningKey?.()
    const webhooks =
      executionAvailable &&
      options.nodeLifetime &&
      backend.engine &&
      backend.webhookCandidates &&
      options.webhookTransport
        ? webhookService(options.webhookTransport, options.config?.server?.agentProtocol?.webhooks)
        : undefined
    const authority: AdmissionServiceOptions = {
      ...(webhooks ? { webhooks } : {}),
      protocolLimits: options.protocolLimits,
      ...(historyKey ? { historyKey } : {}),
      storage,
      ...(options.isInspecting ? { isInspecting: options.isInspecting } : {}),
      ensureAvailable: async (id, request) => {
        const native = options.nativeStores?.(request).threadsStore ?? options.threadsStore
        if (await native?.getThread(id)) throw new ProtocolError("not_found")
      },
      deploymentId: storage.installationId,
      ...(options.policy ? { policy: options.policy } : {}),
      catalog: (request, agentId) =>
        discovery(options, request, executionAvailable ? storage : undefined, webhooks, agentId),
      authorizeAgent: async (request, id) => authorizeProtocolAgent({ ...options, request }, id),
      supportsStateTransfer: async (agentId) =>
        options.registry.lookup(agentId)?.mode !== "agent" ||
        !(await resolvedProtocolGraph(options, agentId)),
      resolveAgent: async (route) => {
        const compiled =
          route.mode === "agent" && (await resolvedProtocolGraph(options, route.assistantId))
        return {
          boundary: {
            adapter: {
              parseInput: (input) => {
                // A null LangGraph input would implicitly continue pending work.
                if (
                  compiled &&
                  (typeof input !== "object" ||
                    input === null ||
                    Array.isArray(input) ||
                    Object.keys(input).some(
                      (key) => key.startsWith("__") || key.startsWith("_b4") || key === "lg_name",
                    ))
                )
                  throw new ProtocolError("invalid_argument")
                return input
              },
              ...(route.mode === "agent" && !compiled
                ? { messages: { reduce: mergePublicMessages } }
                : {}),
            },
          },
        }
      },
    }
    const { failpoint: _failpoint, ...base } = authority
    const permissions = createPermissionService({
      ...base,
      authorizeExecution: (request, agentId) =>
        authorizeProtocolExecution({ ...options, request }, agentId),
      grants: options.approvalGrants?.mode ?? "off",
      resolvePermissions: async ({ thread }) => {
        const base =
          typeof options.permissionsStore === "function"
            ? await options.permissionsStore()
            : options.permissionsStore
        const scoped = options.sandboxManager?.threadPermissions(`protocol-${thread.generation}`)
        return base && scoped ? createThreadPermissionsStore({ base, ...scoped }) : base
      },
    })
    const inputs = createInputService({
      ...authority,
      resolveTarget: async ({ run, namespaceBinding }) => {
        const agentId = namespaceBinding?.agentId ?? run.run.agent_id
        if (!agentId || (await resolvedProtocolGraph(options, agentId)))
          throw new ProtocolError("not_supported")
        return {
          agentId,
          adapter: agentBackendAdapter,
          namespaceGeneration: namespaceBinding?.namespaceGeneration ?? run.run.run_id,
          systemInjection: false,
        }
      },
    })
    const stateFields = async (agentId: string) => {
      const route = options.registry.lookup(agentId)
      if (!route) throw new ProtocolError("not_found")
      if (route.mode !== "agent") return []
      const bundled = options.boot?.staticModules?.routes.find(
        (entry) => entry.routeId === route.routeId && entry.kind === route.mode,
      )
      const prepared =
        bundled ??
        (await getPreparedRouteModules(
          { appRoot: options.appRoot, routeId: route.routeId, routeFile: route.routeFile },
          options.boot?.bootFallbacks,
        ))
      const fields = prepared.stateFields ?? []
      // Capability fields participate in the same public checkpoint as
      // state.ts. Use the identical marker and seed as route execution.
      const routeManifest = options.registry.manifest
      const markerFs =
        options.boot?.bootFallbacks?.markerFs ??
        (bundled?.markerFiles ? staticMarkerFs(bundled.markerFiles) : undefined)
      if (!routeManifest || !markerFs) return fields
      const marker = createPlanningMarker()
      const context = { appRoot: options.appRoot, routeManifest, markerFs, descriptor: undefined }
      const routeDir = pureDirname(route.routeFile)
      if (!(await marker.detect(routeDir, context))) return fields
      const plan = await marker.load(routeDir, context)
      return [...fields, ...(plan.stateFields ?? [])]
    }
    const admission = createAdmissionService({
      ...authority,
      ...(executionAvailable
        ? { prepareStoppedTurn: stoppedTurnPreparation(options, base, stateFields) }
        : {}),
    })
    const execution = createExecutionHost({
      ...authority,
      admission,
      permissions,
      invoke: (context) =>
        invokeProtocolRoute(options, context, permissions, stateFields, historyKey),
    })
    const background = Boolean(executionAvailable && options.nodeLifetime && backend.engine)
    const services: ProtocolServices = {
      ...options,
      ...authority,
      stateFields,
      // Wake the local owner after commit. The regular poll covers missed
      // notifications, restarts and submissions made on a different replica.
      wakeExecution: async (accepted) => {
        if (!executionAvailable) throw new ProtocolError("not_supported")
        // Request-owned execution cannot adopt another replica's queued work.
        if (!background) return execution.tick(accepted)
        void execution.tick().catch(() => console.warn("[b4] Execution wake-up failed"))
      },
      execution,
      admission,
      permissions,
      inputs,
      executionAvailable,
      backgroundRuns: background,
      continueAfterDisconnect: background,
    }
    const teardown =
      options.sandboxManager && backend.teardown
        ? createTeardownWorker(backend.teardown, options.sandboxManager)
        : undefined
    if (teardown) cleanup.unshift(() => teardown.close())
    cleanup.unshift(() => execution.close({ drainMs: 0 }))
    // Reconcile workspace state before a recovered Run can acquire a sandbox.
    const manager = options.sandboxManager
    if (manager?.managed) {
      const threads = new Map(
        (await backend.listThreads()).map((row) => [`protocol-${row.generation}`, row]),
      )
      await manager.reconcileDeletions(
        async (key) => {
          await options.resolved?.checkpointer?.deleteThread?.(key)
          await options.threadsStore?.deleteThread(key)
        },
        (key) => !/^protocol-[0-9a-f-]{36}$/i.test(key),
      )
      await manager.sweepStagedThreads(
        async (key) => threads.has(key) || Boolean(await options.threadsStore?.getThread(key)),
      )
    }
    const threads = createProtocolThreadService({
      ...(teardown ? { onDeleted: teardown.wake } : {}),
      ...services,
      deleteThread: async (tx: RuntimeTransaction) => {
        if (options.sandboxManager && !teardown) throw new ProtocolError("not_supported")
        await tx.deleteThread(crypto.randomUUID(), Boolean(teardown))
      },
    })
    if (background) {
      await execution.start()
      teardown?.start()
    }
    return { services, threads, teardown }
  } catch (error) {
    try {
      await runShutdownSteps(...cleanup)
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], "Protocol startup and cleanup failed")
    }
    throw error
  }
}

export function createProtocolRoutes(boot: Omit<ProtocolBoot, "protocolLimits">) {
  const protocolLimits = resolveProtocolLimits(boot.config?.server?.agentProtocol?.limits)
  const options: ProtocolBoot = { ...boot, protocolLimits }
  let ready: ReturnType<typeof start> | undefined
  let closed = false
  let pendingStorage: ProtocolServices["storage"] | undefined
  const closeStorage = async () => {
    await pendingStorage?.close()
    pendingStorage = undefined
  }
  const open = () => {
    if (closed) throw new ProtocolError("storage_unavailable")
    ready ??= start(options).catch((error) => {
      ready = undefined
      throw error
    })
    return ready
  }
  return {
    protocolLimits,
    async services() {
      return (await open()).services
    },
    async ready() {
      if (!options.factory) return
      const { services } = await open()
      const backend = runtimeStorageRegistration(services.storage)
      if (
        !runtimeAdmissionOpen(services.storage) ||
        !backend.execution ||
        options.shutdown?.aborted
      )
        throw new ProtocolError("storage_unavailable")
      if (backend.probeInstallation) await backend.probeInstallation()
      else await backend.readThread("00000000-0000-4000-8000-000000000000")
    },
    async workspace(request: Request, id: string) {
      const { services } = await open()
      return createProtocolThreadReader(services)(
        request,
        id,
        "thread.workspace",
        async (tx, cut) => {
          if (cut.thread.thread.status === "busy" || (await tx.executionOwner()))
            throw new ProtocolError("thread_busy")
          return `protocol-${tx.scope.generation}`
        },
      )
    },
    async start(deferEmptyStorage: boolean) {
      if (!options.factory) return assertWorkspaceOwner(options, false)
      if (deferEmptyStorage && !options.sandboxManager?.managed) return
      await open()
    },
    // Serialize native UUID creation with standard Thread admission. The
    // standard transaction repeats the native-store check under this same lock.
    async createNative(
      id: string,
      create: () => Promise<Response | undefined>,
    ): Promise<Response | undefined> {
      if (!options.factory || !/^[0-9a-f-]{36}$/i.test(id)) return create()
      const { services } = await open()
      const store = await runtimeStorageRegistration(services.storage).openThread(id, true)
      if (!store) throw new ProtocolError("storage_unavailable")
      return store.transaction(async (tx) =>
        (await tx.thread.get())
          ? Response.json({ message: "Thread not found" }, { status: 404 })
          : create(),
      )
    },
    async owns(id: string) {
      if (!options.factory || !/^[0-9a-f-]{36}$/i.test(id)) return false
      const { services } = await open()
      return Boolean(await runtimeStorageRegistration(services.storage).readThread(id))
    },
    async fetch(request: Request): Promise<Response> {
      bindProtocolRequestLimit(request, protocolLimits.requestBytes)
      try {
        const url = new URL(request.url)
        if (url.pathname.startsWith("/store/") && options.storeService) {
          const result = await handleStoreRoutes(request, url, options.storeService(request))
          result.headers.set("Cache-Control", "no-store")
          return result
        }
        if (
          !/^\/(?:agents|threads|runs)(?:\/|$)/.test(url.pathname) ||
          /^\/threads\/[^/]+\/(?:runs|cancel|resume|turns|events|pending_interrupts|state)(?:\/|$)/.test(
            url.pathname,
          )
        )
          throw new ProtocolError("not_found")
        if (url.pathname.startsWith("/agents/")) {
          const result = await handleAgentRoutes(request, url, async (agentId) =>
            options.factory
              ? (await open()).services.catalog(request, agentId)
              : discovery(options, request, undefined, undefined, agentId),
          )
          if (result) {
            result.headers.set("Cache-Control", "no-store")
            return result
          }
          throw new ProtocolError("not_found")
        }
        if (request.method === "GET" && request.headers.has("B4-Native-Thread-Id")) {
          return await readNativeSnapshot(
            options,
            request,
            url,
            options.factory ? (await open()).services : undefined,
          )
        }
        // A host without a provider can still identify an unsupported lifetime.
        // Keep the storage-unavailable response for otherwise supported work.
        if (
          !options.factory &&
          request.method === "POST" &&
          ["/runs", "/runs/stream", "/runs/wait"].includes(url.pathname)
        ) {
          requireNoQuery(url)
          const body = protocolRecord(await readProtocolBody(request))
          if (
            url.pathname === "/runs" ||
            body.on_disconnect === "continue" ||
            body.webhook !== undefined
          )
            throw new ProtocolError("not_supported")
        }
        const { threads, services } = await open()
        const result =
          (await handleThreadRoutes(request, url, threads)) ??
          (await handleRunRoutes(request, url, services)) ??
          (await handleCommandRoutes(request, url, services)) ??
          (await handleStreamRoutes(request, url, services))
        if (!result) throw new ProtocolError("not_found")
        return result
      } catch (error) {
        return protocolErrorResponse(
          error instanceof AgentCatalogError ? new ProtocolError(error.code) : error,
        )
      }
    },
    async close(drainMs: number, unwindMs: number) {
      closed = true
      const active = await ready?.catch(() => undefined)
      ready = undefined
      // Execution.close reports historical worker failures even when every
      // worker has stopped. Retry only a still-open provider on later calls.
      if (!active) return closeStorage()
      pendingStorage = active.services.storage
      await runShutdownSteps(
        () => active.services.admission.close(),
        () => active.services.execution.close({ drainMs, unwindMs }),
        () => active.teardown?.close(),
        () => drainNativeResponses(active.services.storage),
        () => drainProtocolStreams(active.services.storage),
        closeStorage,
      )
    },
  }
}
