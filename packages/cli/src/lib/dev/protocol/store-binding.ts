import type { B4Config } from "@b4run/core"
import type { MemoryStore } from "@b4run/memory"
import { parseNamespace, resolveSemanticIdentity, routeNamespaceKey } from "@b4run/memory/namespace"
import { DEFAULT_RECEIPT_MS } from "@b4run/memory/reconcile"
import type { StoreAdapter } from "@b4run/sdk"
import type { CapabilityStoreV1 } from "@b4run/sdk/agent-protocol"
import type { LoadedRouteMemory } from "../../runtime/route-memory-shape.js"
import type { B4StaticModules } from "../../runtime/static-modules-core.js"
import { type BoundAuth, requestPrincipal } from "../auth.js"
import type { RuntimeRegistry } from "../runtime-registry-core.js"
import { ProtocolError } from "./errors.js"
import { createStoreService } from "./store-service.js"

type Options = {
  appRoot: string
  registry: RuntimeRegistry
  config: B4Config | undefined
  auth: BoundAuth
  modules: B4StaticModules | undefined
  defaultStore: (() => StoreAdapter) | undefined
  loadMemory: ((entryFile: string) => Promise<LoadedRouteMemory | null>) | undefined
  builtinMemory: (request: Request) => boolean
  hasMemory: (request: Request) => boolean
  memory: (request: Request) => Promise<MemoryStore>
  missingMemory: () => void
}

/** Adapter ownership lasts for the boot. Credentials and decisions only last
 * for a request, including when a host supplies request-owned memory. */
export function bindStore(options: Options) {
  const { appRoot, auth, config } = options
  const settings = config?.server?.agentProtocol?.store
  const policy = settings?.access
  const authenticatedApp = !!auth.resolve
  let owned: StoreAdapter | undefined
  const open = options.defaultStore
  const generic =
    settings?.adapter ??
    (open
      ? () => {
          try {
            owned ??= open()
            return owned
          } catch {
            throw new ProtocolError("storage_unavailable")
          }
        }
      : undefined)

  // Load only memory declarations, never agent implementations. Static bundles
  // use the exact descriptors execution uses, even without a filesystem.
  const routes = options.registry.entries.map((route) => {
    let loaded: Promise<LoadedRouteMemory | null> | undefined
    return {
      routeId: route.routeId,
      routePath: route.routePath,
      memory: () => {
        if (options.modules)
          return Promise.resolve(
            options.modules.routes.find((r) => r.assistantId === route.assistantId)?.memory ?? null,
          )
        loaded ??= options.loadMemory?.(route.routeFile) ?? Promise.resolve(null)
        return loaded
      },
    }
  })
  async function scopeRoutes(namespace: string) {
    const parsed = parseNamespace(namespace)
    const dimensions = Object.keys(parsed)
    const matching = routes.filter(
      (r) =>
        parsed.route === undefined ||
        [routeNamespaceKey(r.routePath), routeNamespaceKey(r.routeId)].includes(parsed.route),
    )
    if (!matching.length && parsed.route !== undefined) return []
    // Ownership is resolved with the same route path used by the writer,
    // even when the persisted tuple omits the route dimension.
    const paths: string[] = []
    let declared = false
    for (const route of matching) {
      const memory = await route.memory()
      if (!memory) continue
      declared = true
      if (
        memory.scope.length === dimensions.length &&
        dimensions.every((key) => memory.scope.includes(key))
      )
        paths.push(routeNamespaceKey(route.routePath))
    }
    // Standalone stores can have records even without a route memory.ts.
    if (declared) return paths
    return matching.length ? matching.map((r) => routeNamespaceKey(r.routePath)) : [""]
  }

  async function hasVisibleScope(request: Request) {
    const principal = requestPrincipal(request)
    let declared = false
    for (const route of routes) {
      const memory = await route.memory()
      if (!memory) continue
      declared = true
      const personal = memory.scope.filter((k) => k === "user" || k === "tenant" || k === "agent")
      if (!personal.length) return true
      if (!principal || !config?.memory?.resolveScope) continue
      try {
        const owned = config.memory.resolveScope({
          principal,
          appRoot,
          routePath: routeNamespaceKey(route.routePath),
        })
        if (personal.every((key) => !!owned[key])) return true
      } catch {
        // A failed resolver grants no authority for this route.
      }
    }
    return !declared
  }

  function service(request: Request) {
    const principal = requestPrincipal(request)
    return createStoreService({
      appRoot,
      principal,
      authenticatedApp,
      generic,
      policy,
      reviewAll: async () => auth.canReviewMemory(principal),
      hasVisibleScope: () => hasVisibleScope(request),
      resolveScope: config?.memory?.resolveScope,
      scopeRoutes,
      identityKeys: async (namespace) => (await resolveSemanticIdentity(namespace, routes)).keys,
      memory: options.hasMemory(request) ? () => options.memory(request) : undefined,
      missingMemory: options.missingMemory,
      ...(settings?.candidateWrite ? { candidateWrite: settings.candidateWrite } : {}),
      ...(settings?.receiptRetentionMs !== undefined
        ? { receiptRetentionMs: settings.receiptRetentionMs }
        : {}),
      ...(settings?.securityDomain ? { securityDomain: settings.securityDomain } : {}),
      ...(settings?.policyVersion ? { policyVersion: settings.policyVersion } : {}),
    })
  }

  async function capability(request: Request): Promise<CapabilityStoreV1 | undefined> {
    const principal = requestPrincipal(request)
    const allowed =
      generic &&
      (policy
        ? await policy({ operation: "search", principal, query: { limit: 10, offset: 0 } })
        : !authenticatedApp)
    const documents = allowed === true || typeof allowed === "function"
    const managed =
      options.hasMemory(request) &&
      (!authenticatedApp ||
        (await auth.canReviewMemory(principal)) ||
        (await hasVisibleScope(request))) &&
      (options.builtinMemory(request) ||
        typeof (await options.memory(request)).transact === "function")
    if (!documents && !managed) return undefined
    return {
      v: 1,
      generic: documents,
      managedMemory: managed,
      conditionalWrites: true,
      approval: managed,
      filter: "top-level-equality",
      ...(managed
        ? {
            managedPrefix: ["b4", "memory"] as const,
            approvalVersion: 1 as const,
            receiptRetentionMs: settings?.receiptRetentionMs ?? DEFAULT_RECEIPT_MS,
          }
        : {}),
    }
  }
  const capabilities = new WeakMap<Request, Promise<CapabilityStoreV1 | undefined>>()
  return {
    service,
    capability(request: Request) {
      // Internal catalog use during execution must never open Store adapters
      // or run collection policy as a side effect of selecting an Agent.
      if (!new URL(request.url).pathname.startsWith("/agents/")) return Promise.resolve(undefined)
      const prior = capabilities.get(request)
      if (prior) return prior
      const next = capability(request)
      capabilities.set(request, next)
      return next
    },
    ready:
      generic && (settings?.adapter || !authenticatedApp || policy)
        ? async () => {
            await (typeof generic === "function" ? generic() : generic).ready()
          }
        : undefined,
    async close() {
      await owned?.close()
      owned = undefined
    },
  }
}
