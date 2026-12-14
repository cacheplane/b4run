import type { B4Config } from "@b4run/core"
import type { MemoryRecord, MemoryStore } from "@b4run/memory"
import { type MemoryScopeTuple, parseNamespace, serializeNamespace } from "@b4run/memory/namespace"
import { DEFAULT_RECEIPT_MS, MemoryMutationError, memoryCoordinator } from "@b4run/memory/reconcile"
import {
  type B4Principal,
  compareStoreItems,
  compareStorePaths,
  type StoreAccessPolicy,
  type StoreAccessRequest,
  type StoreAdapter,
  type StoreItemPredicate,
  storeFilter,
} from "@b4run/sdk"
import type {
  Item,
  StoreApprovalRequest,
  StoreApprovalResponse,
  StoreDeleteRequest,
  StoreGetQuery,
  StoreListNamespacesRequest,
  StorePutRequest,
  StoreSearchRequest,
} from "@b4run/sdk/agent-protocol"
import { pureBasename } from "@b4run/sdk/pure"
import { ProtocolError } from "./errors.js"

export interface StoreServiceOptions {
  readonly appRoot: string
  readonly principal: B4Principal | undefined
  readonly authenticatedApp: boolean
  readonly hasVisibleScope?: () => Promise<boolean>
  readonly reviewAll: () => Promise<boolean>
  readonly resolveScope: NonNullable<B4Config["memory"]>["resolveScope"]
  readonly scopeRoutes?: (namespace: string) => Promise<readonly string[]>
  readonly identityKeys: (namespace: string) => Promise<readonly string[]>
  readonly generic: StoreAdapter | (() => StoreAdapter) | undefined
  readonly policy: StoreAccessPolicy | undefined
  readonly memory: (() => Promise<MemoryStore>) | undefined
  readonly missingMemory?: () => void
  readonly receiptRetentionMs?: number
  readonly securityDomain?: string
  readonly policyVersion?: string
  readonly candidateWrite?: (input: {
    readonly principal: B4Principal | undefined
    readonly current: MemoryRecord
    readonly value: StorePutRequest["value"]
  }) => boolean | Promise<boolean>
}

export interface StoreService {
  get(query: StoreGetQuery): Promise<{ item: Item; etag: string }>
  put(request: StorePutRequest, ifMatch?: string): Promise<void>
  delete(request: StoreDeleteRequest, ifMatch?: string): Promise<void>
  approve(request: StoreApprovalRequest, idempotencyKey?: string): Promise<StoreApprovalResponse>
  search(query: StoreSearchRequest): Promise<readonly Item[]>
  namespaces(query: StoreListNamespacesRequest): Promise<readonly (readonly string[])[]>
}

const prefix = ["b4", "memory"]

function reserved(namespace: readonly string[]) {
  return prefix.every((part, i) => namespace[i] === part)
}

function canonicalScope(namespace: string) {
  if (namespace.includes("\0") || /[\uD800-\uDFFF]/u.test(namespace)) return undefined
  const scope = parseNamespace(namespace)
  // The parser ignores unknown keys and folds duplicates. Require an exact round trip.
  if (!Object.values(scope).some(Boolean) || serializeNamespace(scope) !== namespace)
    return undefined
  return scope
}

type ScopeContext = Pick<StoreServiceOptions, "appRoot" | "principal" | "resolveScope">

/** Shared scopes have no caller-owned dimensions. A missing principal or
 * resolver can never qualify for a personal scope, even on a resolver error. */
export function callerOwnsNamespace(namespace: string, context: ScopeContext): boolean {
  const scope = canonicalScope(namespace)
  return !!scope && ownsDimensions(scope, context)
}

function ownsDimensions(
  scope: MemoryScopeTuple,
  context: ScopeContext,
  routePath = scope.route ?? "",
) {
  const dimensions = (["tenant", "user", "agent"] as const).filter(
    (key) => scope[key] !== undefined,
  )
  if (!dimensions.length) return true
  if (!context.principal || !context.resolveScope) return false
  try {
    const owned = context.resolveScope({
      appRoot: context.appRoot,
      principal: context.principal,
      routePath,
    })
    return dimensions.every((key) => owned[key] === scope[key])
  } catch {
    return false
  }
}

/** Whitelist the public fields even for adapters returning enriched records. */
function memoryItem(record: MemoryRecord): Item {
  const {
    id,
    namespace,
    kind,
    content,
    data,
    source,
    confidence,
    tags,
    status,
    createdAt,
    updatedAt,
    supersedes,
    effectiveAt,
    expiresAt,
  } = record
  return {
    namespace: [...prefix, namespace],
    key: id,
    created_at: createdAt,
    updated_at: updatedAt,
    value: {
      id,
      namespace,
      kind,
      content,
      data,
      source,
      confidence,
      tags,
      status,
      createdAt,
      updatedAt,
      ...(supersedes !== undefined ? { supersedes } : {}),
      ...(effectiveAt !== undefined ? { effectiveAt } : {}),
      ...(expiresAt !== undefined ? { expiresAt } : {}),
    },
  }
}

async function dispatch<T>(execute: () => Promise<T>): Promise<T> {
  try {
    return await execute()
  } catch (error) {
    if (error instanceof MemoryMutationError) {
      switch (error.code) {
        case "not_found":
        case "invalid_argument":
        case "not_candidate":
        case "memory_invariant_conflict":
        case "item_changed":
        case "precondition_failed":
        case "idempotency_conflict":
        case "receipt_expired":
        case "storage_unavailable":
          throw new ProtocolError(error.code)
      }
    }
    // SQLite busy/locked, Postgres transaction contention and connection failures.
    if (
      error instanceof Error &&
      (("errcode" in error && (error.errcode === 5 || error.errcode === 6)) ||
        ("code" in error &&
          (error.code === "40001" ||
            error.code === "40P01" ||
            error.code === "55P03" ||
            error.code === "ECONNREFUSED" ||
            error.code === "ECONNRESET" ||
            error.code === "ETIMEDOUT" ||
            (typeof error.code === "string" && /^(08[A-Z0-9]{3}|57P0[123])$/.test(error.code)))))
    )
      throw new ProtocolError("storage_unavailable")
    throw error
  }
}

function checkMutation(result: "ok" | "not_found" | "precondition_failed") {
  if (result !== "ok") throw new ProtocolError(result)
}

/** A full public replacement must repeat every protected field. Preserve the
 * original data object (including key order) for identity reconciliation. */
function editedCandidate(current: MemoryRecord, value: StorePutRequest["value"]): MemoryRecord {
  const { content, confidence, tags, ...protectedFields } = value
  const item = memoryItem(current)
  if (
    current.status !== "candidate" ||
    current.kind === "procedural" ||
    typeof content !== "string" ||
    typeof confidence !== "number" ||
    !Number.isFinite(confidence) ||
    confidence < 0 ||
    confidence > 1 ||
    !Array.isArray(tags) ||
    !tags.every((tag) => typeof tag === "string") ||
    Object.keys(item.value).length !== Object.keys(value).length ||
    Object.keys(value).some((key) => !Object.hasOwn(item.value, key)) ||
    !storeFilter(protectedFields)(item)
  )
    throw new ProtocolError("permission_denied")
  return { ...current, content, confidence, tags, updatedAt: new Date().toISOString() }
}

export function createStoreService(options: StoreServiceOptions): StoreService {
  const { principal, appRoot, authenticatedApp } = options
  const securityDomain = JSON.stringify([options.securityDomain ?? appRoot, authenticatedApp])
  const policyVersion = JSON.stringify([securityDomain, options.policyVersion ?? "v1"])

  function access(request: StoreAccessRequest) {
    return options.policy ? options.policy(request) : !authenticatedApp
  }
  function generic() {
    if (!options.generic) throw new ProtocolError("storage_unavailable")
    return typeof options.generic === "function" ? options.generic() : options.generic
  }
  async function authorized(request: StoreAccessRequest) {
    if ((await access(request)) !== true) throw new ProtocolError("not_found")
    return generic()
  }
  async function visible(namespace: string, reviewAll: boolean) {
    const scope = canonicalScope(namespace)
    if (
      !scope ||
      (scope.workspace !== undefined && scope.workspace !== (pureBasename(appRoot) || "app"))
    )
      return false
    const paths = options.scopeRoutes ? await options.scopeRoutes(namespace) : [scope.route ?? ""]
    return paths.some((path) => reviewAll || ownsDimensions(scope, options, path))
  }
  async function managed(namespace: readonly string[]) {
    const scope = namespace[2]
    if (!reserved(namespace) || namespace.length !== 3 || scope === undefined)
      throw new ProtocolError("invalid_argument")
    if (!(await visible(scope, !authenticatedApp || (await options.reviewAll()))))
      throw new ProtocolError("not_found")
    if (!options.memory) {
      options.missingMemory?.()
      throw new ProtocolError("storage_unavailable")
    }
    const identityKeys = await options.identityKeys(scope)
    const coordinator = memoryCoordinator(await options.memory(), {
      identityKeys,
      policyVersion,
      receiptRetentionMs: options.receiptRetentionMs ?? DEFAULT_RECEIPT_MS,
    })
    return { scope, coordinator }
  }

  /** Evaluate generic authority against the original query. A mixed prefix
   * can still return managed records when the generic policy denies access. */
  async function collection(path: readonly string[], request: StoreAccessRequest) {
    const managedOnly = reserved(path)
    const memorySelected =
      !!options.memory && (managedOnly || path.every((part, i) => part === prefix[i]))
    const all = memorySelected && (!authenticatedApp || (await options.reviewAll()))
    const includeMemory =
      memorySelected && (all || !options.hasVisibleScope || (await options.hasVisibleScope()))
    const decision = !managedOnly && options.generic ? await access(request) : false
    const allowed = decision === true || typeof decision === "function"
    if (managedOnly && !options.memory) options.missingMemory?.()
    if (!includeMemory && !allowed)
      throw new ProtocolError(
        memorySelected || (!managedOnly && options.generic)
          ? "permission_denied"
          : "storage_unavailable",
      )
    return {
      adapter: allowed ? generic() : undefined,
      predicate: typeof decision === "function" ? decision : undefined,
      includeMemory,
      all,
    }
  }

  async function records(path: readonly string[], all: boolean): Promise<readonly MemoryRecord[]> {
    if (!options.memory || path.length > 3) return []
    const exact = path[2]
    if (exact !== undefined && !(await visible(exact, all))) return []
    // Request one live snapshot, without the browse UI's default page size.
    // Filtering and ordering happen over the complete authorized projection.
    const store = await options.memory()
    const page = await store.browse({
      limit: Number.MAX_SAFE_INTEGER,
      ...(exact !== undefined ? { namespace: exact } : {}),
    })
    if (page.records.length !== page.total) throw new ProtocolError("storage_unavailable")
    const scopes = new Map<string, boolean>()
    if (exact !== undefined) scopes.set(exact, true)
    const result: MemoryRecord[] = []
    for (const record of page.records) {
      if (exact !== undefined && exact !== record.namespace) continue
      if (!scopes.has(record.namespace))
        scopes.set(record.namespace, await visible(record.namespace, all))
      if (scopes.get(record.namespace)) result.push(record)
    }
    return result
  }

  return {
    get: ({ key, namespace = [] }) =>
      dispatch(async () => {
        if (reserved(namespace)) {
          const { scope, coordinator } = await managed(namespace)
          const { item, etag } = await coordinator.get(scope, key)
          return { item: memoryItem(item.value), etag }
        }
        const address = { key, namespace }
        const store = await authorized({ operation: "read", principal, address })
        const result = await store.get(address)
        if (!result) throw new ProtocolError("not_found")
        return result
      }),
    put: (request, ifMatch) =>
      dispatch(async () => {
        const { namespace, key, value } = request
        if (!reserved(namespace)) {
          const store = await authorized({ operation: "write", principal, request })
          return checkMutation(await store.put(request, ifMatch))
        }
        if (!options.candidateWrite) throw new ProtocolError("permission_denied")
        const { scope, coordinator } = await managed(namespace)
        if (!ifMatch || ifMatch === "*") throw new ProtocolError("precondition_failed")
        const { item, etag } = await coordinator.get(scope, key)
        if (ifMatch !== etag) throw new ProtocolError("precondition_failed")
        const proposal = editedCandidate(item.value, value)
        if (
          (await options.candidateWrite({
            principal,
            ...structuredClone({ current: item.value, value }),
          })) !== true
        )
          throw new ProtocolError("permission_denied")
        await coordinator.propose(proposal, crypto.randomUUID(), ifMatch)
      }),
    delete: ({ key, namespace = [] }, ifMatch) =>
      dispatch(async () => {
        if (reserved(namespace)) {
          const { scope, coordinator } = await managed(namespace)
          return coordinator.delete(scope, key, ifMatch)
        }
        const address = { key, namespace }
        const store = await authorized({ operation: "delete", principal, address })
        checkMutation(await store.delete(address, ifMatch))
      }),
    approve: ({ namespace, key, if_revision }, idempotencyKey) =>
      dispatch(async () => {
        const { scope, coordinator } = await managed(namespace)
        const result = await coordinator.approve({
          namespace: scope,
          key,
          ifRevision: if_revision,
          now: new Date().toISOString(),
          ...(idempotencyKey !== undefined
            ? {
                receipt: {
                  securityDomain,
                  reviewer: JSON.stringify([principal?.id]),
                  idempotencyKey,
                },
              }
            : {}),
        })
        return {
          ...result,
          item: memoryItem(result.item.value),
          superseded: result.superseded.map((item) => memoryItem(item.value)),
        }
      }),
    search: (query) =>
      dispatch(async () => {
        const { limit = 10, offset = 0 } = query
        const path = query.namespace_prefix ?? []
        const { adapter, predicate, includeMemory, all } = await collection(path, {
          operation: "search",
          principal,
          query,
        })
        let matches: StoreItemPredicate
        try {
          matches = storeFilter(query.filter)
        } catch {
          throw new ProtocolError("invalid_argument")
        }
        if (limit === 0) return []
        // Nothing after the first offset+limit generic rows can enter the final page.
        const [documents, memories] = await Promise.all([
          adapter?.search({ ...query, offset: 0, limit: offset + limit }, predicate) ?? [],
          includeMemory ? records(path, all) : [],
        ])
        return [...documents, ...memories.map(memoryItem).filter(matches)]
          .sort(compareStoreItems)
          .slice(offset, offset + limit)
      }),
    namespaces: (query) =>
      dispatch(async () => {
        const { limit = 100, offset = 0, prefix: path = [], suffix = [], max_depth } = query
        const { adapter, predicate, includeMemory, all } = await collection(path, {
          operation: "namespaces",
          principal,
          query,
        })
        if (limit === 0) return []
        const [paths, memories] = await Promise.all([
          adapter?.listNamespaces({ ...query, offset: 0, limit: offset + limit }, predicate) ?? [],
          includeMemory ? records(path, all) : [],
        ])
        const unique = new Map(paths.map((path) => [JSON.stringify(path), path]))
        for (const record of memories) {
          const namespace = [...prefix, record.namespace]
          if (!suffix.every((part, i) => namespace[namespace.length - suffix.length + i] === part))
            continue
          const truncated = namespace.slice(0, max_depth)
          unique.set(JSON.stringify(truncated), truncated)
        }
        return [...unique.values()].sort(compareStorePaths).slice(offset, offset + limit)
      }),
  }
}
