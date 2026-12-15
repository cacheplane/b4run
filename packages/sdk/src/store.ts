import type { StoreGetQuery } from "./agent-protocol/metadata.js"
import type {
  Item,
  StoreDeleteRequest,
  StoreListNamespacesRequest,
  StorePutRequest,
  StoreSearchRequest,
} from "./agent-protocol/types.js"
import type { B4Principal } from "./auth.js"
import { asciiJsonV1, type RecoveryJsonValue } from "./internal/runtime-recovery-json.js"
import { sha256Hex } from "./pure/hash.js"
import { canonicalRuntimeValue } from "./pure/runtime-identity.js"

/** Server-owned predicate applied to each complete item before collection processing. */
export type StoreItemPredicate = (item: Item) => boolean

export type StoreAccessRequest = { readonly principal: B4Principal | undefined } & (
  | { readonly operation: "read" | "delete"; readonly address: Pick<Item, "namespace" | "key"> }
  | { readonly operation: "write"; readonly request: StorePutRequest }
  | { readonly operation: "search"; readonly query: StoreSearchRequest }
  | { readonly operation: "namespaces"; readonly query: StoreListNamespacesRequest }
)

/** Generic documents only. Deny the operation, allow it in full, or restrict
 * an authorized collection to the items selected by a server predicate. */
export type StoreAccessPolicy = (
  request: StoreAccessRequest,
) => boolean | StoreItemPredicate | Promise<boolean | StoreItemPredicate>

/** The server resolves access before dispatch. A condition is a strong ETag
 * from get() or "*" for any existing item. No condition means unconditional. */
export interface StoreAdapter {
  ready(): Promise<void>
  close(): Promise<void>
  get(query: StoreGetQuery): Promise<{ readonly item: Item; readonly etag: string } | undefined>
  put(request: StorePutRequest, ifMatch?: string): Promise<"ok" | "precondition_failed">
  delete(
    request: StoreDeleteRequest,
    ifMatch?: string,
  ): Promise<"ok" | "not_found" | "precondition_failed">
  search(query: StoreSearchRequest, authorize?: StoreItemPredicate): Promise<readonly Item[]>
  listNamespaces(
    query: StoreListNamespacesRequest,
    authorize?: StoreItemPredicate,
  ): Promise<readonly (readonly string[])[]>
}

/** Encoded JSON [namespace, key] tuple and object value. Use exact text
 * comparisons, including on databases with a locale-dependent collation. */
export interface StoreRow {
  readonly address: string
  readonly value: string
  readonly created_at: string
  readonly updated_at: string
  /** Private, monotonically allocated by the database, including after deletion. */
  readonly revision: string
}

/** Backend port for createStoreAdapter. Serialize even absent addresses, then
 * read, decide and apply the change in one transaction. An omitted write is
 * a no-op, null deletes, and replacement allocates a fresh revision. */
export interface StorePersistence extends Pick<StoreAdapter, "ready" | "close"> {
  read(address: string): Promise<StoreRow | undefined>
  scan(): Promise<readonly StoreRow[]>
  mutate<T>(
    address: string,
    decide: (current: StoreRow | undefined) => {
      readonly result: T
      readonly write?: Omit<StoreRow, "revision"> | null
    },
  ): Promise<T>
}

function managed(path: readonly string[]): boolean {
  return path[0] === "b4" && path[1] === "memory"
}

function pathOf(path: readonly string[]): readonly string[] {
  if (!Array.isArray(path) || Array.from(path).some((part) => typeof part !== "string"))
    throw new TypeError("Expected a string array")
  return [...path]
}

function generic(path: readonly string[]): readonly string[] {
  const copy = pathOf(path)
  if (managed(copy)) throw new TypeError("Reserved managed memory namespace")
  return copy
}

function addressOf({ namespace = [], key }: StoreGetQuery): string {
  if (typeof key !== "string") throw new TypeError("Expected a string key")
  return JSON.stringify([generic(namespace), key])
}

function objectValue(value: unknown): string {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new TypeError("Expected a JSON object")
  // Validate before canonicalization so unsupported values cannot silently
  // become null, disappear, or compare equal to a different JSON value.
  asciiJsonV1(value as RecoveryJsonValue)
  return canonicalRuntimeValue(value)
}

function publicItem(row: StoreRow): Item {
  const [namespace, key] = JSON.parse(row.address)
  return {
    namespace,
    key,
    value: JSON.parse(row.value),
    created_at: row.created_at,
    updated_at: row.updated_at,
  }
}

function etag(row: StoreRow): string {
  const representation = JSON.stringify([
    row.revision,
    row.address,
    row.value,
    row.created_at,
    row.updated_at,
  ])
  return `"${sha256Hex(representation)}"`
}

function matches(row: StoreRow | undefined, condition: string | undefined): boolean {
  return (
    condition === undefined || (row !== undefined && (condition === "*" || condition === etag(row)))
  )
}

function unsigned(value: number): void {
  if (!Number.isInteger(value) || value < 0) throw new TypeError("Expected a nonnegative integer")
}

const encoder = new TextEncoder()
function compareBytes(left: string, right: string): number {
  if (left === right) return 0
  const a = encoder.encode(left),
    b = encoder.encode(right)
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const order = (a[i] ?? 0) - (b[i] ?? 0)
    if (order) return order
  }
  // TextEncoder replaces lone surrogates. Preserve a total order for ties.
  return a.length - b.length || (left < right ? -1 : 1)
}

/** Order namespace segments by UTF-8 bytes, with a prefix before its descendants. */
export function compareStorePaths(left: readonly string[], right: readonly string[]): number {
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    const order = compareBytes(left[i] ?? "", right[i] ?? "")
    if (order) return order
  }
  return left.length - right.length
}

/** Most recently updated items first, breaking ties by namespace and key. */
export function compareStoreItems(a: Item, b: Item): number {
  return (
    Date.parse(b.updated_at) - Date.parse(a.updated_at) ||
    compareStorePaths(a.namespace, b.namespace) ||
    compareBytes(a.key, b.key)
  )
}

/** Validate once, then match top-level fields by exact JSON equality. */
export function storeFilter(filter: StoreSearchRequest["filter"]): StoreItemPredicate {
  const entries = Object.entries(JSON.parse(objectValue(filter ?? {}))).map(([key, value]) => {
    if (key.startsWith("$")) throw new TypeError("Unsupported Store filter operator")
    return [key, canonicalRuntimeValue(value)] as const
  })
  return ({ value }) =>
    entries.every(
      ([key, expected]) =>
        Object.hasOwn(value, key) && canonicalRuntimeValue(value[key]) === expected,
    )
}

function visible(
  rows: readonly StoreRow[],
  prefix: readonly string[],
  authorize?: StoreItemPredicate,
): Item[] {
  return rows
    .map(publicItem)
    .filter(
      (item) =>
        !managed(item.namespace) &&
        prefix.every((part, i) => part === item.namespace[i]) &&
        (!authorize || authorize(item) === true),
    )
}

/** Shared generic CRUD, document equality and live page semantics. */
export function createStoreAdapter(backend: StorePersistence): StoreAdapter {
  return {
    ready: () => backend.ready(),
    close: () => backend.close(),
    async get(query) {
      const row = await backend.read(addressOf(query))
      return row && { item: publicItem(row), etag: etag(row) }
    },
    async put(request, ifMatch) {
      if (request.namespace === undefined) throw new TypeError("Missing namespace")
      const address = addressOf(request)
      const value = objectValue(request.value)
      return backend.mutate<"ok" | "precondition_failed">(address, (current) => {
        if (!matches(current, ifMatch)) return { result: "precondition_failed" }
        if (current?.value === value) return { result: "ok" }
        const now = new Date(
          Math.max(Date.now(), current ? Date.parse(current.updated_at) + 1 : 0),
        ).toISOString()
        return {
          result: "ok",
          write: { address, value, created_at: current?.created_at ?? now, updated_at: now },
        }
      })
    },
    async delete(request, ifMatch) {
      return backend.mutate<"ok" | "not_found" | "precondition_failed">(
        addressOf(request),
        (current) => {
          if (!matches(current, ifMatch)) return { result: "precondition_failed" }
          return current ? { result: "ok", write: null } : { result: "not_found" }
        },
      )
    },
    async search({ namespace_prefix, filter, limit = 10, offset = 0 }, authorize) {
      const prefix = generic(namespace_prefix ?? [])
      unsigned(limit)
      unsigned(offset)
      const matchesFilter = storeFilter(filter)
      return visible(await backend.scan(), prefix, authorize)
        .filter(matchesFilter)
        .sort(compareStoreItems)
        .slice(offset, offset + limit)
    },
    async listNamespaces(
      { prefix = [], suffix = [], max_depth, limit = 100, offset = 0 },
      authorize,
    ) {
      const start = generic(prefix)
      const end = pathOf(suffix)
      unsigned(limit)
      unsigned(offset)
      if (max_depth !== undefined) unsigned(max_depth)
      const unique = new Map<string, readonly string[]>()
      for (const { namespace } of visible(await backend.scan(), start, authorize)) {
        if (!end.every((part, i) => part === namespace[namespace.length - end.length + i])) continue
        const path = namespace.slice(0, max_depth)
        unique.set(JSON.stringify(path), path)
      }
      return [...unique.values()].sort(compareStorePaths).slice(offset, offset + limit)
    },
  }
}
