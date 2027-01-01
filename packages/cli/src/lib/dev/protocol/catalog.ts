import { asciiJsonV1, type RecoveryJsonValue } from "@b4run/sdk/internal/runtime-schema"
import { controlSchemas } from "./capability-schemas.js"
import { ProtocolError } from "./errors.js"
import { protocolMiddlewareBody } from "./http.js"
/** Standard Agent resources over the runtime registry. This is a discovery
 * projection only: authorization never changes execution's registry. */

import { toRouteSegments } from "@b4run/core"
import { isB4Agent } from "@b4run/sdk"
import type { AgentLimitsV1, AgentSchema, B4Agent } from "@b4run/sdk/agent-protocol"
import {
  type BootResolvedInstances,
  getPreparedRouteModules,
} from "../../runtime/execute-route-core.js"
import { pureDirname } from "../../runtime/pure-path.js"
import { createRouteAssistantId, isPublicRunnableRoute } from "../../runtime/route-identity.js"
import { checkAgentProtocolDefault } from "../../verify/check-runtime.js"
import {
  type AgUiCapabilitiesRequestOptions,
  deriveAgUiCapabilities,
} from "../agui-capabilities.js"
import { requestPrincipal } from "../auth.js"
import { headersToRecord, runMiddleware } from "../middleware.js"
import type { RuntimeRegistry, RuntimeRegistryEntry } from "../runtime-registry-core.js"

/** Schema documents supplied by the resolved adapter/binding, never request JSON
 * or inert route config. No duplicate adapter execution contract is introduced. */
export type ResolvedAgentSchema = Pick<
  AgentSchema,
  "input_schema" | "output_schema" | "state_schema" | "config_schema"
>

export interface AgentCatalogOptions extends Omit<AgUiCapabilitiesRequestOptions, "routeKey"> {
  /** Effective ceilings owned by the resolved host. There are no catalog defaults. */
  readonly capabilities?: (
    route: RuntimeRegistryEntry,
    descriptor: boolean,
  ) => B4Agent["capabilities"]
  readonly storeCapability?: (
    request: Request,
  ) => Promise<import("@b4run/sdk/agent-protocol").CapabilityStoreV1 | undefined>
  readonly messageSchema?: ResolvedAgentSchema
  readonly limits: AgentLimitsV1
  /** Already resolved adapter schema documents, keyed by exact canonical ID. */
  readonly routeSchemas?: ReadonlyMap<string, ResolvedAgentSchema>
  readonly resolved?: Pick<BootResolvedInstances, "checkpointer">
}

export class AgentCatalogError extends Error {
  constructor(
    readonly code: "not_found" | "agent_required" | "invalid_argument",
    readonly status: 404 | 422,
    message: string,
  ) {
    super(message)
    this.name = "AgentCatalogError"
  }
}

export interface AgentCatalog {
  list(query?: { readonly offset?: number; readonly limit?: number }): Promise<readonly B4Agent[]>
  get(agentId: string): Promise<B4Agent>
  schema(agentId: string): Promise<AgentSchema>
  /** Omitted REST selection only. ASP's assistantId remains required. */
  select(agentId?: string): RuntimeRegistryEntry
  /** Private execution data from this exact authorization pass. */
  middlewareContext?(agentId: string): Readonly<Record<string, unknown>> | undefined
}

export type AgentAuthorizationOptions = Pick<
  AgentCatalogOptions,
  "request" | "registry" | "middleware"
>
// Snapshot each result before middleware for another Agent can mutate it.
// Discovery and receipt reads need no execution payload. Unsupported context
// rejects only a fresh execution of the selected Agent.
type Contexts = Map<string, string | null>
function selectedContext(
  contexts: Contexts,
  agentId: string,
): Readonly<Record<string, unknown>> | undefined {
  const encoded = contexts.get(agentId)
  if (encoded === null) throw new ProtocolError("not_supported")
  return encoded === undefined ? undefined : JSON.parse(encoded)
}

/** The shared route authorization pass. Exact receipts select the original
 * Agent without reading mutable default selection, descriptions or schemas. */
// Native POST has already run the selected route's middleware with the
// complete RunAgentInput and route params. Reuse that exact decision for
// this Request only. Every other contributing Agent needs its own check.
const nativeAuthorizations = new WeakMap<
  Request,
  { agentId: string; context: Readonly<Record<string, unknown>> | undefined }
>()
export function bindNativeAuthorization(
  request: Request,
  agentId: string,
  context: Readonly<Record<string, unknown>> | undefined,
) {
  nativeAuthorizations.set(request, { agentId, context })
}

async function authorizedProtocolAgents(
  options: AgentAuthorizationOptions,
  contexts?: Contexts,
  selected?: string,
): Promise<RuntimeRegistryEntry[]> {
  const entries: RuntimeRegistryEntry[] = []
  const url = new URL(options.request.url)
  // Complete the authorization pass before any protected description import or
  // pagination. A denied default stays denied; it never becomes a fallback.
  const native = nativeAuthorizations.get(options.request)
  // A filled-in address is no registry entry of its own. It stands in for the
  // bracketed one, so its route gets one middleware decision, with its params.
  const addressed = selected ?? native?.agentId
  const filledIn = addressed === undefined ? null : options.registry.lookup(addressed)
  const routes = filledIn?.params
    ? options.registry.entries.map((entry) =>
        entry.routeId === filledIn.routeId && entry.mode === filledIn.mode ? filledIn : entry,
      )
    : options.registry.entries
  for (const route of routes.filter(isPublicRunnableRoute)) {
    if (native && route.assistantId !== (selected ?? native.agentId)) continue
    const decision =
      native?.agentId === route.assistantId
        ? { action: "allow" as const, context: native.context }
        : await runMiddleware(options.middleware, {
            ...protocolMiddlewareBody(options.request),
            // The registered id, so a rule written against it covers every address.
            assistantId: createRouteAssistantId(route.routeId, route.mode),
            headers: headersToRecord(options.request.headers),
            principal: requestPrincipal(options.request),
            method: options.request.method,
            params: route.params ?? {},
            routeId: route.routeId,
            url: `${url.pathname}${url.search}`,
          })
    if (decision.action === "reject") continue
    entries.push(route)
    if (contexts && decision.context !== undefined) {
      try {
        if (
          !decision.context ||
          typeof decision.context !== "object" ||
          Array.isArray(decision.context)
        )
          throw new Error("Invalid middleware context")
        contexts.set(route.assistantId, asciiJsonV1(decision.context as RecoveryJsonValue))
      } catch {
        contexts.set(route.assistantId, null)
      }
    }
  }
  return entries
}
export async function authorizeProtocolAgent(
  options: AgentAuthorizationOptions,
  agentId: string,
): Promise<void> {
  const entries = await authorizedProtocolAgents(options, undefined, agentId)
  if (!entries.some((entry) => entry.assistantId === agentId))
    throw new AgentCatalogError("not_found", 404, "Agent not found")
}

export async function authorizeProtocolExecution(
  options: AgentAuthorizationOptions,
  agentId: string,
) {
  const contexts: Contexts = new Map()
  const entries = await authorizedProtocolAgents(options, contexts, agentId)
  if (!entries.some((entry) => entry.assistantId === agentId))
    throw new AgentCatalogError("not_found", 404, "Agent not found")
  return selectedContext(contexts, agentId)
}

export async function createAgentCatalog(
  options: AgentCatalogOptions,
  /** The requested Agent ID. A filled-in address can be selected only when named here. */
  agentId?: string,
): Promise<AgentCatalog> {
  validateLimits(options.limits)
  const defaultId = checkAgentProtocolDefault(
    options.config ?? options.boot?.config,
    options.registry.entries,
  )
  const contexts: Contexts = new Map()
  const entries = await authorizedProtocolAgents(options, contexts, agentId)
  const routeIds = new Set(entries.map((entry) => entry.routeId))
  // Native subagent preflights scan a descriptor index. Limit that incidental
  // scan to authorized routes, without changing the runtime's actual registry.
  const registry: RuntimeRegistry = {
    appRoot: options.registry.appRoot,
    entries: entries.filter((entry) => !entry.params),
    lookup: (id) => entries.find((entry) => entry.assistantId === id) ?? null,
    // Even hand-built registries get a frozen authorized manifest; leaving it
    // absent would let native preflights rediscover the full protected tree.
    manifest: {
      appRoot: options.registry.appRoot,
      routes:
        options.registry.manifest?.routes.filter((route) => routeIds.has(route.id)) ??
        entries.map((route) => ({
          id: route.routeId,
          pathname: route.routeId,
          kind: route.mode,
          entryFile: route.routeFile,
          routeDir: pureDirname(route.routeFile),
          segments: toRouteSegments(route.routeId.split("/").filter(Boolean)),
        })),
    },
  }
  const boot =
    options.boot === undefined
      ? undefined
      : {
          ...options.boot,
          ...(options.boot.staticModules !== undefined
            ? {
                staticModules: {
                  ...options.boot.staticModules,
                  routes: options.boot.staticModules.routes.filter((route) =>
                    routeIds.has(route.routeId),
                  ),
                },
              }
            : {}),
        }
  const select = (agentId?: string): RuntimeRegistryEntry => {
    const id = agentId ?? defaultId
    if (id === undefined)
      throw new AgentCatalogError("agent_required", 422, "An agent_id is required")
    const route = registry.lookup(id)
    if (!route) throw new AgentCatalogError("not_found", 404, "Agent not found")
    return route
  }
  const descriptions = new Map<string, Promise<B4Agent>>()
  const describe = (route: RuntimeRegistryEntry): Promise<B4Agent> => {
    const existing = descriptions.get(route.assistantId)
    if (existing) return existing
    const loading = (async (): Promise<B4Agent> => {
      const prepared =
        boot?.bootFallbacks !== undefined || boot?.staticModules !== undefined
          ? await getPreparedRouteModules(
              {
                appRoot: options.appRoot,
                routeFile: route.routeFile,
                routeId: route.routeId,
              },
              boot.bootFallbacks,
            )
          : undefined
      if (prepared !== undefined && prepared.module.kind !== route.mode) {
        throw new Error("Loaded route kind does not match its canonical Agent ID")
      }
      const description = isB4Agent(prepared?.module.entry)
        ? prepared.module.entry.description
        : undefined
      const native = await deriveAgUiCapabilities(
        { ...options, registry, ...(boot !== undefined ? { boot } : {}) },
        route,
        options.resolved ?? {},
      )
      const descriptor = route.mode === "agent" && isB4Agent(prepared?.module.entry)
      const store = await options.storeCapability?.(options.request)
      const capabilities: B4Agent["capabilities"] = {
        ...(store ? { "run.b4.store": store } : {}),
        ...options.capabilities?.(route, descriptor),
        // Its native declaration is kept whole, including unknown omissions.
        "run.b4.agui": {
          v: 1,
          path: `/agui/${encodeURIComponent(route.assistantId)}`,
          capabilities: native,
        },
      }
      return {
        agent_id: route.assistantId,
        name: route.routeId,
        ...(description !== undefined ? { description } : {}),
        capabilities,
        metadata: {
          b4: {
            v: 1,
            kind: route.mode,
            isDefault: route.assistantId === defaultId,
            schemas: controlSchemas(capabilities),
            limits: options.limits,
          },
        },
      }
    })()
    descriptions.set(route.assistantId, loading)
    loading.catch(() => {
      if (descriptions.get(route.assistantId) === loading) descriptions.delete(route.assistantId)
    })
    return loading
  }
  return {
    select,
    middlewareContext: (agentId) => selectedContext(contexts, agentId),
    get: async (id) => describe(select(id)),
    schema: async (id) => {
      const route = select(id)
      // Import errors are real route errors even for a route with no schema API.
      const agent = await describe(route)
      const messageSchema =
        agent.capabilities["ap.io.messages"] === true ? options.messageSchema : undefined
      return {
        ...(options.routeSchemas?.get(createRouteAssistantId(route.routeId, route.mode)) ??
          messageSchema ?? {
            input_schema: {},
            output_schema: {},
          }),
        agent_id: route.assistantId,
      }
    },
    list: async (query = {}) => {
      const offset = query.offset ?? 0
      uint(offset, "offset")
      if (query.limit !== undefined) uint(query.limit, "limit")
      return Promise.all(
        registry.entries
          .slice(offset, query.limit === undefined ? undefined : offset + query.limit)
          .map(describe),
      )
    },
  }
}

function uint(value: unknown, path: string): void {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new AgentCatalogError("invalid_argument", 422, `${path} must be a known unsigned integer`)
  }
}

function validateLimits(limits: AgentLimitsV1): void {
  uint(limits.requestBytes, "limits.requestBytes")
  uint(limits.pendingPrompts, "limits.pendingPrompts")
  for (const key of ["snapshotBytes", "eventBytes", "pendingWebhooks"] as const) {
    if (limits[key] !== undefined) uint(limits[key], `limits.${key}`)
  }
  for (const [name, keys] of Object.entries({
    inbox: ["entries", "bytes", "textBytes"],
    viewer: ["events", "bytes"],
    staging: ["uploadBytes", "quotaBytes", "deadlineMs"],
  })) {
    const group = limits[name]
    if (group !== undefined) {
      const record = group as Record<string, unknown> | null
      for (const key of keys) uint(record?.[key], `limits.${name}.${key}`)
    }
  }
  if (limits.inspection !== undefined) {
    uint(limits.inspection.requestBytes, "limits.inspection.requestBytes")
    uint(limits.inspection.responseBytes, "limits.inspection.responseBytes")
    for (const key of ["defaults", "caps"] as const) {
      for (const bound of ["maxEntries", "maxFileBytes", "maxTotalBytes"] as const) {
        uint(limits.inspection[key]?.[bound], `limits.inspection.${key}.${bound}`)
      }
    }
  }
}
