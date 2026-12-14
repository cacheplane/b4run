import { withTransaction } from "./internal/tx.js"
import type { SqlClient, SqlPool } from "./sql.js"

/**
 * The one shape a schema or table prefix may take. Exported so generated wiring
 * can reuse it.
 *
 * `@b4run/memory-pgvector` keeps a deliberate copy of this, for the same reason
 * and enforcing the same rule — it interpolates unquoted too, but depends on
 * `@b4run/memory` rather than on this package. Change one, change the other.
 */
export const IDENTIFIER_PATTERN = /^[a-z_][a-z0-9_]*$/

/**
 * Guard SQL identifiers that are interpolated into DDL (Postgres cannot bind
 * them as `$1` placeholders). `prefix`/`schema` come from the store's own
 * config, not untrusted query input, but a malformed config must not produce
 * broken/injected DDL — so reject anything that isn't a plain identifier.
 *
 * Lowercase only, deliberately: every identifier here is interpolated
 * UNQUOTED, and Postgres folds an unquoted identifier to lowercase. A value
 * like `MySchema` therefore never named the object the caller wrote — the
 * tables landed in `myschema` — while the advisory-lock key derived from the
 * original spelling differed from the one `myschema` would take, so two
 * spellings of one namespace did not serialize their migrations against each
 * other. Rejecting mixed case makes the configured name and the real name the
 * same string.
 */
export function assertIdentifier(name: string, value: string): void {
  if (!IDENTIFIER_PATTERN.test(value) || value.length > 63)
    throw new Error(
      `postgres-storage: ${name} must be a lowercase SQL identifier of length at most 63 (${IDENTIFIER_PATTERN}), got ${JSON.stringify(value)}`,
    )
}

/** Default table/index prefix. Two apps can share one database by varying it. */
export const DEFAULT_TABLE_PREFIX = "b4"

/** Default Postgres schema the stores create their tables in. */
export const DEFAULT_SCHEMA = "public"

/** Where a store's tables live. Both parts are identifier-checked on construction. */
export interface TableNaming {
  readonly schema: string
  readonly prefix: string
}

/** Fully-qualified name for one of a store's logical tables. */
export function qualify(naming: TableNaming, table: string): string {
  return `${naming.schema}.${naming.prefix}_${table}`
}

/**
 * One forward-only schema step. Versioned rather than "CREATE IF NOT EXISTS and
 * hope", mirroring `@b4run/sqlite-storage`'s migrate.ts, so later shape
 * changes are expressible.
 */
export interface Migration {
  readonly version: number
  readonly up: (naming: TableNaming) => string
}

/** Namespaces B4.run's advisory locks away from any the host application takes. */
const ADVISORY_LOCK_CLASS = 0x4441574e

/** FNV-1a 32-bit, coerced to the signed int4 `pg_advisory_xact_lock` accepts. */
function advisoryLockId(key: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash | 0
}

/** Internal shared schema-creation lock. New installation domains must use
 * this same key before DDL so they also exclude existing component installers. */
export async function lockSchema(client: SqlClient, schema: string): Promise<void> {
  assertIdentifier("schema", schema)
  await client.query("SELECT pg_advisory_xact_lock($1, $2)", [
    ADVISORY_LOCK_CLASS,
    advisoryLockId(`schema:${schema}`),
  ])
}

/**
 * Apply every migration newer than what the database already has.
 *
 * The whole thing runs inside ONE transaction holding `pg_advisory_xact_lock`.
 * That is not belt-and-braces: an edge deploy scaling 0→N cold-starts N
 * processes that migrate simultaneously, and concurrent `CREATE TABLE IF NOT
 * EXISTS` / migration-row inserts against a virgin database fail with 23505 on
 * the `pg_type` catalog index and on the migrations primary key. A memoized
 * in-process `ready()` only covers the single-process race.
 *
 * `component` gives each store its own migrations table and its own lock, so
 * the three stores in this package version independently and do not serialize
 * against each other.
 *
 * The schema itself is the one object they DO share, so it cannot be created
 * under a per-component lock: three components hold three different locks and
 * race each other on `CREATE SCHEMA IF NOT EXISTS`, which is no more
 * concurrency-safe than the `CREATE TABLE IF NOT EXISTS` above and fails the
 * loser with 23505 on `pg_namespace`. {@link ensureSchema} takes a lock keyed
 * on the schema alone, in its own short transaction, so the shared DDL is
 * serialized without making the three stores serialize for the whole of their
 * migrations.
 */
/**
 * Create the schema every component in it shares, under a lock keyed on the
 * schema alone.
 *
 * Kept to its own transaction rather than folded into the caller's: holding a
 * schema-wide lock for the length of a migration pass would serialize all
 * three stores against each other, which is exactly what the per-component
 * lock exists to avoid. Committing the schema separately is safe because
 * creating it is idempotent and additive — a later failure leaves an empty
 * schema, never a wrong one.
 */
async function ensureSchema(pool: SqlPool, schema: string): Promise<void> {
  // Fast path: read the catalog first. The schema almost always exists — the
  // default `public` always does — and a schema that exists needs no lock, no
  // transaction, and no DDL. This keeps a cold start at one advisory lock per
  // component, which is what it cost before this guard existed.
  //
  // The check is an optimization and NOT the correctness mechanism. Two cold
  // starts can both read "missing" and both proceed; the lock below is what
  // makes the DDL safe, and `IF NOT EXISTS` under it makes the loser a no-op.
  const existing = await pool.query("SELECT 1 FROM pg_namespace WHERE nspname = $1", [schema])
  if (existing.rows.length > 0) return

  await withTransaction(pool, async (client) => {
    await lockSchema(client, schema)
    await client.query(`CREATE SCHEMA IF NOT EXISTS ${schema}`)
  })
}

export async function runMigrations(
  pool: SqlPool,
  migrations: readonly Migration[],
  opts: {
    readonly schema: string
    readonly prefix: string
    readonly component: string
    /** Optional installation guard, held through the version table DDL and migrations. */
    readonly beforeMigration?: (client: SqlClient, naming: TableNaming) => Promise<void>
  },
): Promise<void> {
  const { schema, prefix, component } = opts
  assertIdentifier("schema", schema)
  assertIdentifier("tablePrefix", prefix)
  assertIdentifier("component", component)
  const naming: TableNaming = { schema, prefix }
  const versions = qualify(naming, `${component}_migrations`)
  const sorted = [...migrations].sort((a, b) => a.version - b.version)

  await ensureSchema(pool, schema)

  await withTransaction(pool, async (client) => {
    await opts.beforeMigration?.(client, naming)
    await client.query("SELECT pg_advisory_xact_lock($1, $2)", [
      ADVISORY_LOCK_CLASS,
      advisoryLockId(`${schema}.${prefix}.${component}`),
    ])
    await client.query(`CREATE TABLE IF NOT EXISTS ${versions} (version integer PRIMARY KEY)`)
    const res = await client.query<{ v: number | null }>(
      `SELECT max(version) AS v FROM ${versions}`,
    )
    const current = res.rows[0]?.v ?? 0
    for (const migration of sorted) {
      if (migration.version <= current) continue
      await client.query(migration.up(naming))
      await client.query(`INSERT INTO ${versions} (version) VALUES ($1)`, [migration.version])
    }
  })
}

/**
 * `created_at`/`updated_at` are app-generated ISO-8601 strings kept as `text`,
 * not `timestamptz`: a `Thread` is serialized straight to JSON on the wire, so
 * the exact string the store handed out must come back unchanged. ISO-8601
 * sorts lexicographically, so `ORDER BY updated_at DESC` is still chronological
 * — under `COLLATE "C"`, which is byte ordering and therefore independent of
 * the database's locale.
 *
 * `metadata` is `jsonb` so a merge is one atomic `||` rather than a
 * read-modify-write. Note that `pg` parses jsonb on read: the driver hands back
 * an object, and `JSON.parse`-ing it again would throw.
 */
export const THREADS_MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    up: (naming) => `
      CREATE TABLE IF NOT EXISTS ${qualify(naming, "threads")} (
        thread_id text PRIMARY KEY,
        created_at text NOT NULL,
        updated_at text NOT NULL,
        metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
        status text NOT NULL DEFAULT 'idle'
      );
      CREATE INDEX IF NOT EXISTS ${naming.prefix}_threads_updated_idx
        ON ${qualify(naming, "threads")} (updated_at COLLATE "C" DESC);
    `,
  },
]

/**
 * One row per granted pattern, rather than one JSON document per store: that is
 * what makes `addAllow` an `INSERT … ON CONFLICT DO NOTHING` — atomic across
 * instances, where the file store's read-modify-write of permissions.json needs
 * an in-process write queue and still loses grants across processes.
 *
 * `scope` and `kind` are stored explicitly even though only `('runtime',
 * 'allow')` rows are written today: config entries come from `b4.config.ts`
 * on every construction and are deliberately never persisted, so `load()`
 * filters on `scope = 'runtime'` and config can never leak in from the table.
 * The primary key IS the conflict target — it is what makes a repeat grant a
 * no-op instead of a duplicate row.
 */
export const PERMISSIONS_MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    up: (naming) => `
      CREATE TABLE IF NOT EXISTS ${qualify(naming, "permissions")} (
        scope text NOT NULL,
        kind text NOT NULL,
        tool text NOT NULL,
        pattern text NOT NULL,
        created_at text NOT NULL,
        PRIMARY KEY (scope, kind, tool, pattern)
      );
    `,
  },
  {
    version: 2,
    up: (naming) => `
      CREATE TABLE IF NOT EXISTS ${qualify(naming, "perm_rules")} (
        scope text PRIMARY KEY,
        payload jsonb NOT NULL
      );
    `,
  },
]

/**
 * Checkpoint and metadata are BYTEA, not jsonb. B4.run serializes both with
 * LangGraph's `JsonPlusSerializer` and stores the resulting bytes opaquely,
 * exactly as the SQLite saver stores a BLOB. jsonb cannot hold a NUL byte
 * (22P05) or a lone surrogate (22P02), and both reach checkpoints for real via
 * sandbox stdout flowing into tool results.
 */
export const CHECKPOINTER_MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    up: (naming) => `
      CREATE TABLE IF NOT EXISTS ${qualify(naming, "checkpoints")} (
        thread_id text NOT NULL,
        checkpoint_ns text NOT NULL DEFAULT '',
        checkpoint_id text NOT NULL,
        parent_checkpoint_id text,
        type text,
        checkpoint bytea NOT NULL,
        metadata bytea NOT NULL,
        PRIMARY KEY (thread_id, checkpoint_ns, checkpoint_id)
      );
      CREATE TABLE IF NOT EXISTS ${qualify(naming, "writes")} (
        thread_id text NOT NULL,
        checkpoint_ns text NOT NULL DEFAULT '',
        checkpoint_id text NOT NULL,
        task_id text NOT NULL,
        idx integer NOT NULL,
        channel text NOT NULL,
        type text,
        value bytea,
        PRIMARY KEY (thread_id, checkpoint_ns, checkpoint_id, task_id, idx)
      );
    `,
  },
]

/**
 * Approval grants: one row per parked tool call, holding the SHA-256 of the
 * grant the client must echo to resume it. See `@b4run/sdk`'s
 * `interrupt-grants.ts` for why the row exists at all — in short, consumption,
 * not disclosure: nothing else in the system can say "this approval has
 * already been answered" across processes and across a restart.
 *
 * Two rules govern this constant, and both are pinned by
 * `test/interrupt-grants-ddl.test.ts` so neither can be lost to a refactor.
 *
 * 1. **A shipped migration is frozen.** Once a database has recorded
 *    `version = 1` in the component's migrations table, `runMigrations` will
 *    never issue this statement against it again. Editing version 1 therefore
 *    changes only what a VIRGIN database gets: every existing deployment keeps
 *    the old shape, silently, with no error and no drift signal — until a
 *    query written for the new shape fails in production. Change the shape by
 *    APPENDING `{ version: 2, up: (naming) => \`ALTER TABLE …\` }`, never by
 *    editing version 1.
 *
 * 2. **No column default is load-bearing.** There is deliberately not a single
 *    `DEFAULT` here, which is why `expires_at`, `consumed_at`,
 *    `consumed_decision` and `voided_at` are plain nullable `text`. Every
 *    INSERT this package issues against the table names all nine columns and
 *    supplies all nine values, so a default could never be the thing that
 *    filled a column in — it could only mask a wiring bug that dropped one,
 *    and turn it into a row that looks plausible. It also makes the row's
 *    meaning readable from the INSERT alone, rather than from the INSERT plus
 *    whatever DDL some earlier migration happened to install.
 *
 * Every timestamp is app-generated ISO-8601 in `text`, for the same reason the
 * threads table uses `text`: the string the store was handed is the string it
 * hands back, unrounded and untranslated, and ISO-8601 sorts
 * lexicographically. The index is on `thread_id` alone because both
 * multi-row accesses — `listForThread` and `voidOutstanding` — are
 * thread-scoped, and the primary key's leading column already serves them; the
 * explicit index keeps that true if the key order is ever revisited.
 */
export const INTERRUPT_GRANTS_MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    up: (naming) => `
      CREATE TABLE IF NOT EXISTS ${qualify(naming, "interrupt_grants")} (
        thread_id text NOT NULL,
        interrupt_id text NOT NULL,
        checkpoint_ns text NOT NULL,
        token_hash text NOT NULL,
        issued_at text NOT NULL,
        expires_at text,
        consumed_at text,
        consumed_decision text,
        voided_at text,
        PRIMARY KEY (thread_id, interrupt_id)
      );
      CREATE INDEX IF NOT EXISTS ${naming.prefix}_interrupt_grants_thread_idx
        ON ${qualify(naming, "interrupt_grants")} (thread_id);
    `,
  },
  {
    // Who answered: the principal `src/auth.ts` resolved for the consuming
    // request, audit only. Nullable — a row from before this column, an
    // unconsumed row, and an anonymous answer all read as NULL.
    version: 2,
    up: (naming) =>
      `ALTER TABLE ${qualify(naming, "interrupt_grants")} ADD COLUMN IF NOT EXISTS consumed_by text;`,
  },
]

/**
 * Migrations for the client-tool-call store (`client_tool_calls` table).
 *
 * Two rules govern this constant, both pinned by
 * `test/client-tool-calls-ddl.test.ts`.
 *
 * 1. **A shipped migration is frozen.** Once a database has recorded
 *    `version = 1` (or 2, or 3) in the component's migrations table, `runMigrations` never
 *    issues this statement against it again, so editing version 1 changes only
 *    what a virgin database gets. Versions 1 to 3 are all frozen now. Change
 *    the shape by APPENDING the next version
 *    (`{ version: 4, up: (naming) => \`ALTER TABLE …\` }`).
 *
 * 2. **No column default is load-bearing.** Migration 2's `DEFAULT 'client'`
 *    only backfills rows that predate `kind`; every INSERT names all fourteen
 *    columns.
 *
 * Timestamps are app-generated ISO-8601 `text`, as in the other tables. The
 * primary key is `(thread_id, tool_call_id)` — the provider's tool-call id is
 * only unique within a thread — and it is what makes `issue` idempotent. The
 * store never enforces `expires_at`; expiry is the caller's job.
 */
export const CLIENT_TOOL_CALLS_MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    up: (naming) => `
      CREATE TABLE IF NOT EXISTS ${qualify(naming, "client_tool_calls")} (
        thread_id text NOT NULL,
        tool_call_id text NOT NULL,
        interrupt_id text NOT NULL,
        tool_name text NOT NULL,
        run_id text NOT NULL,
        route_id text NOT NULL,
        issued_at text NOT NULL,
        expires_at text,
        answered_at text,
        result text,
        voided_at text,
        PRIMARY KEY (thread_id, tool_call_id)
      );
      CREATE INDEX IF NOT EXISTS ${naming.prefix}_client_tool_calls_thread_idx
        ON ${qualify(naming, "client_tool_calls")} (thread_id);
    `,
  },
  {
    // `kind` is NOT NULL, so the ADD COLUMN carries a DEFAULT to backfill the
    // version-1 rows (all client calls). The default exists for the backfill
    // only; every INSERT names `kind`, pinned by the DDL test.
    version: 2,
    up: (naming) => `
      ALTER TABLE ${qualify(naming, "client_tool_calls")} ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'client' CHECK (kind IN ('client', 'server'));
      ALTER TABLE ${qualify(naming, "client_tool_calls")} ADD COLUMN IF NOT EXISTS settled_at text;
    `,
  },
  {
    // The parent `task` link for a subagent's calls; null at the root and for
    // every row that predates it. Nullable, no default, no CHECK.
    version: 3,
    up: (naming) => `
      ALTER TABLE ${qualify(naming, "client_tool_calls")} ADD COLUMN IF NOT EXISTS parent_tool_call_id text;
    `,
  },
]
