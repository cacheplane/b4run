/**
 * Node-only entry: the `connectionString` convenience.
 *
 * Kept out of the main entry because a *value* import of `pg` pulls net/tls/dns
 * into the module graph, which makes the package unlinkable on an edge runtime
 * (verified: 16 unresolved-builtin errors bundling this file on platform:
 * browser — `test/edge-bundle.test.ts` keeps that a negative control).
 *
 * Every export here is the main entry's factory with the pool filled in, so
 * behaviour is otherwise identical — including pool ownership: a store that
 * builds its own pool from `connectionString` ends it on `close()`, and a pool
 * passed in stays the caller's.
 */
import { Pool, type PoolConfig } from "pg"
import { type B4PostgresSaver, postgresCheckpointer as baseCheckpointer } from "./checkpointer.js"
import {
  createPostgresClientToolCallStore as baseCreateClientToolCallStore,
  type PostgresClientToolCallStore,
} from "./client-tool-calls.js"
import {
  createPostgresInterruptGrantStore as baseCreateInterruptGrantStore,
  type PostgresInterruptGrantStore,
} from "./interrupt-grants.js"
import type { PostgresStoreOptions } from "./options.js"
import {
  createPostgresPermissionsStore as baseCreatePermissionsStore,
  type PostgresPermissionsStore,
  type PostgresPermissionsStoreOptions,
} from "./permissions.js"
import {
  createPostgresRunAdmission as baseCreateRunAdmission,
  type PostgresRunAdmission,
  type PostgresRunAdmissionOptions,
} from "./run-admission.js"
import type { SqlPool } from "./sql.js"
import { createPostgresStore as baseCreateStore } from "./store/index.js"
import {
  createPostgresThreadsStore as baseCreateThreadsStore,
  type PostgresThreadsStore,
} from "./threads.js"

/** Main-entry options plus the connection string this entry can act on. */
export interface NodePostgresStoreOptions extends PostgresStoreOptions {
  /** Postgres connection string; used to build an owned pool when `pool` is absent. */
  readonly connectionString?: string
}

/** Permissions-store options plus the connection string this entry can act on. */
export interface NodePostgresPermissionsStoreOptions extends PostgresPermissionsStoreOptions {
  /** Postgres connection string; used to build an owned pool when `pool` is absent. */
  readonly connectionString?: string
}

/**
 * Supply the pool the main entry now requires, and say who owns it.
 *
 * `ownsPool` carries the lifecycle decision explicitly rather than being
 * inferred from "was a pool passed in": from the base store's point of view a
 * pool is always passed in now, so without this flag `close()` would silently
 * stop ending the pool a connection string built.
 *
 * A pool built HERE also gets an `'error'` listener. `pg` emits that event on
 * the POOL when an IDLE client fails, and an EventEmitter `'error'` with no
 * listener is an uncaught exception — the process dies. Idle connections are
 * dropped as a matter of course (server restart, failover,
 * `idle_session_timeout`, a container stopping), so without a listener a
 * routine Postgres blip takes the whole app down instead of the pool quietly
 * replacing one connection. That matters most precisely here, where the stores
 * hold durable state for long-running deployments.
 *
 * Nothing to recover: pg has already discarded the broken client and the next
 * query opens a new one. Warn rather than swallow, so an unhealthy database
 * stays visible.
 *
 * A caller-supplied pool is left alone — its owner controls its lifecycle and
 * its error handling, and pg requires every pool to have a listener, so
 * attaching one to someone else's pool would mask that contract. This is the
 * only place in the package that constructs a pool, so that rule cannot drift
 * between the checkpointer, threads and permissions stores.
 */
function poolFor(options: NodePostgresStoreOptions): {
  readonly pool: SqlPool
  readonly ownsPool: boolean
} {
  if (options.pool) return { pool: options.pool, ownsPool: options.ownsPool ?? false }
  const pool = createPostgresPool(
    options.connectionString ? { connectionString: options.connectionString } : {},
  )
  return { pool, ownsPool: true }
}

/**
 * Build the `pg` pool this package builds for itself, with its `'error'`
 * listener already attached (see `poolFor` for why that listener is not
 * optional).
 *
 * Public so a generated deployment entry — the CLI's Vercel `stores.mjs` —
 * can open a TCP pool for a non-Neon `DATABASE_URL` through THIS package's
 * declared `pg` dependency, rather than importing `pg` by a bare specifier the
 * app itself never declared (which resolves under a hoisting layout and fails
 * under pnpm's strict one). The caller owns the returned pool and ends it.
 */
export function createPostgresPool(config: PoolConfig = {}): Pool {
  const pool = new Pool(config)
  pool.on("error", (error) => {
    console.warn(`[b4:storage] postgres pool client error (connection dropped): ${String(error)}`)
  })
  return pool
}

/** Build a Postgres-backed LangGraph checkpointer, optionally from a connection string. */
export function postgresCheckpointer(options: NodePostgresStoreOptions = {}): B4PostgresSaver {
  return baseCheckpointer({ ...options, ...poolFor(options) })
}

/** Build a Postgres-backed threads store, optionally from a connection string. */
export function createPostgresThreadsStore(
  options: NodePostgresStoreOptions = {},
): PostgresThreadsStore {
  return baseCreateThreadsStore({ ...options, ...poolFor(options) })
}

/** Build a Postgres-backed permissions store, optionally from a connection string. */
export function createPostgresPermissionsStore(
  options: NodePostgresPermissionsStoreOptions = {},
): PostgresPermissionsStore {
  return baseCreatePermissionsStore({ ...options, ...poolFor(options) })
}

/** Build a Postgres-backed interrupt-grant store, optionally from a connection string. */
export function createPostgresInterruptGrantStore(
  options: NodePostgresStoreOptions = {},
): PostgresInterruptGrantStore {
  return baseCreateInterruptGrantStore({ ...options, ...poolFor(options) })
}

/** Build a Postgres-backed client tool call store, optionally from a connection string. */
export function createPostgresClientToolCallStore(
  options: NodePostgresStoreOptions = {},
): PostgresClientToolCallStore {
  return baseCreateClientToolCallStore({ ...options, ...poolFor(options) })
}

/** Admission options with a Node connection-string convenience. */
export interface NodePostgresRunAdmissionOptions extends PostgresRunAdmissionOptions {
  /** Connection string used only when no pool is supplied. */
  readonly connectionString?: string
}

/** Build shared request ownership, optionally from a connection string. */
export function createPostgresRunAdmission(
  options: NodePostgresRunAdmissionOptions = {},
): PostgresRunAdmission {
  return baseCreateRunAdmission({ ...options, ...poolFor(options) })
}

/** Generic Store with a Node connection-string convenience. */
export function createPostgresStore(options: NodePostgresStoreOptions = {}) {
  return baseCreateStore({ ...options, ...poolFor(options) })
}

export * from "./index.js"
export { postgresRuntimeStorage } from "./runtime/host.js"
export { openPostgresRuntimeInstallation } from "./runtime/node.js"
