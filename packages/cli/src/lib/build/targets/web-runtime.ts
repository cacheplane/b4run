import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"

import type { B4Config, RouteManifest } from "@b4run/core"
import { providerPackages } from "@b4run/langchain"
import { type BuiltInModelProviderId, inferProvider } from "@b4run/sdk"
import { findAuthFile } from "../../dev/auth-node.js"
import { findMiddlewareFile } from "../../dev/middleware-node.js"
import { findThreadAccessFile } from "../../dev/thread-access-node.js"
import { loadB4Config } from "../../node-config.js"
import { CliError, writeLine } from "../../output.js"
import { scanRouteProviders } from "../../runtime/collect-route-providers.js"
import { assertEdgeCapabilities, collectEdgeDependencyNotice } from "./edge-capabilities.js"
import { edgeAppNamespace, emitEdgeModulesFile } from "./edge-modules-emitter.js"
import type { BuildEmitContext } from "./index.js"
import { assertRouteMarkerFileLimits } from "./marker-files.js"
import { collectRouteStaticDiscovery, type RouteStaticDiscovery } from "./modules-emitter.js"

export interface WebRuntimeEmitOptions {
  readonly outputDir: string
  readonly targetName: "hono" | "vercel"
}

export interface WebRuntimeArtifacts {
  readonly appPath: string
  readonly artifacts: readonly string[]
  readonly modulesPath: string
  readonly storesPath: string
}

function deploymentBundleName(targetName: WebRuntimeEmitOptions["targetName"]): string {
  return targetName === "hono" ? "edge bundle" : "Vercel deployment bundle"
}

/** Emit the host-neutral runtime files shared by web deployment targets. */
export async function emitWebRuntimeArtifacts(
  ctx: BuildEmitContext,
  options: WebRuntimeEmitOptions,
): Promise<WebRuntimeArtifacts> {
  const { appRoot, io, manifest } = ctx
  const { outputDir, targetName } = options

  // Complete every capability, provider, and config preflight before creating
  // the target directory. A failed staged build must leave no deployable-looking
  // partial output behind.
  //
  // The policy probe runs HERE, before anything is written, for the same reason
  // the refusal it replaces did: every target routed through this emitter is
  // bundled and can perform no boot-time filesystem probe, so whatever this
  // resolves is the ONLY thing the deployed app will ever see. It throws rather
  // than shrugging when a candidate cannot be probed — see `findThreadAccessFile`.
  const threadAccessFile = findThreadAccessFile(appRoot)
  const authFile = findAuthFile(appRoot)
  const config = await loadBuildConfig(appRoot)
  assertEdgeCapabilities({ appRoot, config, manifest }, targetName)
  const providerImports = await resolveProviderImports(manifest, config, targetName)
  const storesEntry = STORES_ENTRY(targetName)
  // The entry point records WHAT THE BUILD SAW; the manifest carries the policy
  // itself. Two artifacts, on purpose: a manifest older than the policy pairs a
  // set record with a missing entry, which is what the boot guard reads.
  const appEntry = emitAppEntry({
    appRoot,
    config,
    providerImports,
    targetName,
    threadAccessExpected: threadAccessFile !== undefined,
    authExpected: authFile !== undefined,
  })

  // The runtime's own discovery functions, run once here at build time —
  // identical to what the node target does, so the two manifests can only
  // ever disagree about the three lines the edge flavor changes, plus the
  // marker bodies an edge runtime has no filesystem to read.
  //
  // Runs BEFORE the mkdir/writes below on purpose: an over-limit marker file
  // must fail this target's build with none of its artifacts written, including
  // callers that invoke an emitter directly. The build command also preflights
  // all markers before any target emits or prior output is cleaned.
  // Marker-file limits are checked across EVERY route first, in one pass, so a
  // build names every oversized file at once. The per-route throw inside
  // `collectRouteStaticDiscovery` below aggregates only within a single route,
  // so on its own a three-route app would need three builds to see three
  // offenders; with this scan in front it is an unreachable backstop. Both
  // raise the same B4_E1005, and this one still runs before any mkdir/write.
  await assertRouteMarkerFileLimits({ appRoot, manifest })

  const discoveries: RouteStaticDiscovery[] = []
  for (const route of manifest.routes) {
    discoveries.push(await collectRouteStaticDiscovery({ appRoot, markerFiles: true, route }))
  }
  // The same resolution the dynamic probe performs — shared, not re-derived,
  // so a present-but-unreadable middleware file cannot drop out of the edge
  // manifest and ship an ungated bundle. The manifest carries the result, and
  // `createRuntimeFetchHandler` prefers `modules.middleware` — which is how
  // app.mjs mounts app middleware without a filesystem probe it could not
  // perform on the edge.
  const middlewareFile = findMiddlewareFile(appRoot)

  const modulesPath = join(outputDir, "modules.edge.mjs")
  const modulesEntry = emitEdgeModulesFile(
    {
      appRoot,
      buildDir: outputDir,
      discoveries,
      ...(middlewareFile ? { middlewareFile } : {}),
      ...(threadAccessFile ? { threadAccessFile } : {}),
      ...(authFile ? { authFile } : {}),
    },
    targetName,
  )

  await mkdir(outputDir, { recursive: true })

  await writeFile(modulesPath, modulesEntry, "utf8")

  const storesPath = join(outputDir, "stores.mjs")
  await writeFile(storesPath, storesEntry, "utf8")

  const appPath = join(outputDir, "app.mjs")
  await writeFile(appPath, appEntry, "utf8")

  // stderr, matching the node target's `warnIfCliNotRuntimeDependency`: this
  // is a ⚠ about a deploy that will fail to resolve an import, not part of the
  // artifact report a caller parses off stdout.
  if (io) {
    const notice = await collectEdgeDependencyNotice(appRoot, targetName)
    if (notice) writeLine(io.stderr, notice)
  }

  return {
    appPath,
    artifacts: [modulesPath, storesPath, appPath],
    modulesPath,
    storesPath,
  }
}

// ---------------------------------------------------------------------------
// stores.mjs
// ---------------------------------------------------------------------------

/**
 * The per-request store factory.
 *
 * Postgres over `@neondatabase/serverless`'s WebSocket pool is the only durable
 * combination proven on workerd (raw TCP `pg` needs Hyperdrive), so it is what
 * the scaffold emits. The Vercel variant — a Node function with real TCP —
 * additionally falls back to a pooled `pg` connection for any DATABASE_URL that
 * is not a Neon host (or on `B4_PG_DRIVER=pg`), so the bundle runs against a
 * local Postgres with no WebSocket proxy; `selectPostgresDriver` in
 * `@b4run/cli/fetch` holds that decision. It is generated rather than
 * hand-written because the lifetime rule below is not obvious and getting it
 * wrong fails intermittently.
 */
const STORES_ENTRY = (targetName: WebRuntimeEmitOptions["targetName"]): string => {
  const databaseUrlError =
    targetName === "hono"
      ? `"hono target: DATABASE_URL is not set on this worker's env, so no store can be built. " +
        "Add it as a Wrangler secret (\`wrangler secret put DATABASE_URL\`) or a [vars] entry — " +
        "or, on a host that passes no bindings (Node, Bun), set it in the environment."`
      : `"vercel target: DATABASE_URL is not set in the Vercel runtime environment, so no store can be built. " +
        "Add DATABASE_URL to this Vercel project's Environment Variables for the deployment environment, then redeploy."`
  // Kept target-specific for the same reason `databaseUrlError` is: the Vercel
  // bundle must carry no Workers/Wrangler vocabulary, which a test pins.
  const nonStringNamingHint =
    targetName === "hono"
      ? `"On Workers, check that it is a vars entry or a secret rather than another kind of binding."`
      : `"Check that it is set to a plain string in this Vercel project's Environment Variables."`
  const requestWithArticle = targetName === "hono" ? "an edge request" : "a Vercel function request"
  const runtimeLogTarget = targetName === "hono" ? "edge" : "vercel"
  // Only the Vercel variant can open a TCP `pg` pool: `@b4run/postgres-storage/node`
  // has a value import of `pg`, which pulls net/tls/dns into the graph — exactly
  // what the hono bundle must not link (workerd has no TCP sockets anyway).
  const pgPoolImport =
    targetName === "vercel"
      ? `// The pg pool builder, imported through @b4run/postgres-storage's own declared
// dependency rather than a bare \`pg\` this app never declared.
import { createPostgresPool } from "@b4run/postgres-storage/node"
`
      : ""
  const openPool =
    targetName === "vercel"
      ? `selection.driver === "pg"
      ? createPgPool(databaseUrl)
      : createNeonPool(databaseUrl, selection.wsProxy)`
      : "createNeonPool(databaseUrl, selection.wsProxy)"
  const pgPoolFactory =
    targetName === "vercel"
      ? `
/**
 * A pooled TCP connection through node \`pg\` — the driver a Vercel function
 * uses for any DATABASE_URL that is not a Neon host (a local Postgres, RDS,
 * Supabase, …), or whenever \`B4_PG_DRIVER=pg\` says so. \`@neondatabase/serverless\`
 * can only speak WebSocket, so without this branch a plain Postgres was only
 * reachable through a WebSocket proxy (B4_PG_WS_PROXY), including for running
 * this very bundle locally.
 *
 * Same lifetime as the neon pool: one per request, ended on dispose. Vercel
 * functions are Node processes with real TCP, so the workerd I/O-context hazard
 * that forces that lifetime does not apply here — but a module-scope pool would
 * make the two branches behave differently under the same \`requestStores\`
 * contract, so they share one rule.
 *
 * \`createPostgresPool\` attaches the pool's 'error' listener itself, for the
 * same reason \`createNeonPool\` attaches one below. pg's default BYTEA parser
 * returns a Buffer (a Uint8Array), so no type override is needed here.
 */
function createPgPool(databaseUrl) {
  return createPostgresPool({ connectionString: databaseUrl })
}
`
      : ""

  return `// Generated by b4 build (${targetName} target). Regenerated on every build — do not edit.
//
// Every store ${requestWithArticle} needs, built fresh for that request and torn down
// when it settles. Wired into the runtime through \`requestStores\`, which
// disposes this only after the response body AND any run that outlived it have
// finished — never mid-stream.
import {
  describeConnectionTarget,
  formatErrorChain,
  readRuntimeEnv,
  selectPostgresDriver,
} from "@b4run/cli/fetch"
import {
  createPostgresClientToolCallStore,
  createPostgresRunAdmission,
  createPostgresPermissionsStore,
  createPostgresThreadsStore,
  postgresCheckpointer,
} from "@b4run/postgres-storage"
import { Client, Pool, types } from "@neondatabase/serverless"
${pgPoolImport}
/**
 * One binding, read the way B4.run reads every other knob.
 *
 * \`env\` is whatever the HOST passes as the fetch handler's second argument, and
 * only Workers makes that a bindings object. \`@hono/node-server\` passes
 * \`{ incoming, outgoing }\`, so \`env.DATABASE_URL\` is \`undefined\` there and a
 * Workers-shaped read would make this file Workers-ONLY — while the entry beside
 * it advertises Workers, Vercel and Bun.
 *
 * \`readRuntimeEnv\` closes that gap without reintroducing a \`process\` global: it
 * prefers \`globalThis.process?.env\` (a Node or Bun host, where the operator sets
 * DATABASE_URL in the environment) and otherwise falls back to the map app.mjs
 * seeded. On workerd \`env\` supplies the value and neither fallback is consulted.
 */
const binding = (env, name) => env?.[name] ?? readRuntimeEnv(name)

/**
 * The one shape a schema or table prefix may take — the same pattern
 * \`@b4run/postgres-storage\` enforces at construction. Checked HERE as well so
 * the error names the binding that was set, not the store option it fed.
 *
 * Lowercase only: the stores interpolate these unquoted, and Postgres folds an
 * unquoted identifier to lowercase, so a mixed-case value would never name the
 * tables it appeared to.
 */
const IDENTIFIER_PATTERN = /^[a-z_][a-z0-9_]*$/

/**
 * Resolve a naming binding to the identifier a store receives.
 *
 * Three cases, and the middle one is why this exists:
 *
 *  - unset → \`fallback\` (\`public\` / \`b4\`): a deployment that sets nothing keeps
 *    writing where it always has;
 *  - \`$NAME\` → the value of binding \`NAME\`, read through the same lookup as
 *    every other knob. \`B4_PG_SCHEMA=$VERCEL_ENV\` is one setting that puts a
 *    preview deployment in \`preview\` and a production deployment in
 *    \`production\`, which is exactly what stops the two sharing one table set
 *    when they share one database;
 *  - anything else → a literal identifier.
 *
 * A literal that is not an identifier, a reference to an unset binding, or a
 * reference whose value is not an identifier THROWS. It does not fall back to
 * the default: a mistyped setting silently writing production data into the
 * shared default schema is the failure this binding exists to prevent, so the
 * request fails and says which binding to fix.
 */
const namingBinding = (env, name, fallback) => {
  const raw = binding(env, name)
  if (raw === undefined || raw === "") return fallback
  // A binding is not necessarily a string. A host can bind this name to
  // something else entirely — a namespace handle rather than a plain value,
  // from one typo in a deployment config — and calling a string method on that
  // would throw a TypeError naming no binding at all, defeating the whole point
  // of the errors below.
  if (typeof raw !== "string") {
    throw new Error(
      \`${targetName} target: \${name} must be a string, got \${typeof raw}. \` +
        ${nonStringNamingHint},
    )
  }
  let value = raw
  if (raw.startsWith("$")) {
    const source = raw.slice(1)
    // \`$\` alone names nothing, so it is never looked up — otherwise the error
    // would read "references , which is not set".
    const resolved = source === "" ? undefined : binding(env, source)
    if (typeof resolved !== "string" || resolved === "") {
      throw new Error(
        \`${targetName} target: \${name} is \${JSON.stringify(raw)}, which references \` +
          \`\${source === "" ? "an empty variable name" : source + ", and that variable is not set to a non-empty string here"}. \` +
          \`Set \${name} to a literal identifier, or to $NAME for a variable this deployment sets.\`,
      )
    }
    value = resolved
  }
  if (!IDENTIFIER_PATTERN.test(value)) {
    throw new Error(
      \`${targetName} target: \${name} must resolve to a lowercase SQL identifier (\${IDENTIFIER_PATTERN}), \` +
        \`got \${JSON.stringify(value)}\${raw === value ? "" : \` from \${raw}\`}.\`,
    )
  }
  // The validated string, not the original binding: the two differ for a
  // reference, and only this one has been checked.
  return value
}

/**
 * FNV-1a over the connection string, so a memo key can identify WHICH database
 * without holding its password for the life of the isolate.
 *
 * 32 bits, so two distinct connection strings in one isolate could in principle
 * collide. That is not a silent-corruption risk: a collision skips a migration
 * pass that was needed, and the first query then fails loudly with
 * \`undefined_table\` rather than reading or writing the wrong data.
 */
const hashDatabase = (value) => {
  let hash = 0x811c9dc5
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(36)
}

/**
 * Decode PostgreSQL's canonical hex BYTEA text without the driver's deprecated
 * Buffer constructor. B4.run's checkpoint serializer consumes Uint8Array, so the
 * result retains the driver's byte semantics without a process-global parser
 * override that could affect another request.
 */
const parseB4ByteaText = (value) => {
  if (
    typeof value !== "string" ||
    value.length < 2 ||
    value.charCodeAt(0) !== 92 ||
    value[1] !== "x"
  ) {
    throw new Error("postgres BYTEA text must use canonical hex format")
  }
  const hex = value.slice(2)
  if (hex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(hex)) {
    throw new Error("postgres BYTEA text contains malformed hex")
  }
  const bytes = new Uint8Array(hex.length / 2)
  for (let index = 0; index < hex.length; index += 2) {
    bytes[index / 2] = Number.parseInt(hex.slice(index, index + 2), 16)
  }
  return bytes
}

/**
 * The pool's client class, carrying the local-wsproxy driver switches on the
 * INSTANCE — never on the \`neonConfig\` singleton.
 *
 * \`neonConfig\` is process-wide, and \`useSecureWebSocket\` defaults to TRUE. A
 * request that flipped it from its own \`B4_PG_WS_PROXY\` would therefore leave
 * every LATER request in the isolate connecting in PLAINTEXT, through a proxy it
 * never asked for — including requests carrying no such binding at all, and
 * including a production database, because that binding ships in every generated
 * stores.mjs and is one copied config away from being set by accident. It is
 * also the same cross-request leak app.mjs refuses to take with \`seedRuntimeEnv\`
 * two sections down, and TLS is a worse thing to take it with than configuration.
 *
 * So nothing global is written at all. The driver supports every one of these
 * switches per client (its CONFIG.md: "set options on individual \`Client\`
 * instances using their \`neonConfig\` property"), and \`Pool\` opens each
 * connection with \`new this.Client(this.options)\` — so a client class plus a
 * pool option is what carries a PER-REQUEST setting into a per-request pool,
 * with no shared state for a second request to inherit.
 *
 * Fails CLOSED if the driver ever stops routing through \`this.Client\`: an
 * override that does not apply leaves the secure defaults in place (TLS on, no
 * proxy), so the local wsproxy lane goes red rather than a deploy going quietly
 * plaintext.
 */
class B4PgClient extends Client {
  constructor(config) {
    super(config)
    // Absent on every deploy that is not the local proxy lane — which is the
    // whole point: this branch is per instance, so NOT taking it is not
    // something a previous request can have decided.
    const wsProxy = config?.b4WsProxy
    if (!wsProxy) return
    // \`wsProxy\` is the { address, secure } pair \`selectPostgresDriver\` normalised
    // from B4_PG_WS_PROXY: a bare or ws:// value turns TLS off, wss:// keeps it.
    this.neonConfig.useSecureWebSocket = wsProxy.secure
    this.neonConfig.pipelineTLS = false
    this.neonConfig.pipelineConnect = false
    this.neonConfig.wsProxy = (host, port) => \`\${wsProxy.address}/v1?address=\${host}:\${port}\`
  }
}

/**
 * Which table namespaces THIS ISOLATE has already migrated, keyed by database
 * as well as by \`schema.prefix\`.
 *
 * Module scope is safe here in a way a module-scope POOL is not, and the
 * difference is the whole reason this is a set of strings: a pool holds sockets
 * bound to the I/O context of the request that opened them, and reusing one
 * across requests hangs on workerd. A string holds nothing. Do not "fix" this
 * by hoisting the stores or the pool alongside it.
 *
 * Without it every request would re-run three migration transactions — each
 * taking \`pg_advisory_xact_lock\`, which also SERIALIZES concurrent requests on
 * the same component key — because a store memoizes its migration on the
 * INSTANCE, and instances here are per request.
 *
 * Keyed rather than a single boolean because all three inputs are per-request
 * bindings: a namespace this isolate has not seen yet still needs its own
 * cold-start pass. DATABASE_URL is part of the key for exactly the same reason
 * the schema is — the entry beside this one binds env PER REQUEST precisely so
 * a later request can reach a different database, and a boolean (or a key on
 * the namespace alone) would tell request 2 that a virgin database had already
 * been migrated because request 1 migrated a different one under the same
 * schema and prefix. Every query would then fail with \`undefined_table\` for
 * the life of the isolate.
 *
 * A key is only added after the migration actually succeeded, so a failed cold
 * start does not convince the next request the schema is there.
 */
const migrated = new Set()

/**
 * Connection targets whose initialisation failure this isolate has already
 * reported — host and database only, never the credentials. A misconfigured or
 * unreachable database fails every request identically, and the runtime's own
 * catch-all already logs the cause once; this line adds what that one cannot
 * know — which store kind, against which host — and is deduped the same way.
 */
const reportedInitialisationTargets = new Set()

/**
 * The \`@neondatabase/serverless\` WebSocket pool — for a Neon host, and for the
 * local wsproxy lane. \`wsProxy\` is the normalised B4_PG_WS_PROXY target, or
 * undefined when this request configured none.
 */
function createNeonPool(databaseUrl, wsProxy) {
  // The proxy is a per-request value exactly like DATABASE_URL, so it is handed
  // to the pool as an option rather than written anywhere shared.
  const pool = new Pool({
    connectionString: databaseUrl,
    ...(wsProxy ? { b4WsProxy: wsProxy } : {}),
    types: {
      getTypeParser(id, format = "text") {
        if (id === 17 && format === "text") return parseB4ByteaText
        return types.getTypeParser(id, format)
      },
    },
  })
  // AFTER construction, not as a \`Client\` option: this driver's Pool overwrites
  // \`this.Client\` with its own class in its constructor. This assignment is what
  // makes \`b4WsProxy\` above reach anything.
  pool.Client = B4PgClient
  // Required, not defensive — and required HERE even though the pool is
  // per-request and short-lived.
  //
  // \`@neondatabase/serverless\` vendors \`pg-pool\`: its \`Pool\` re-emits an IDLE
  // client's failure on the POOL (\`makeIdleListener\` → \`pool.emit("error")\`),
  // exactly as node \`pg\` does. It also vendors the \`events\` polyfill rather than
  // importing \`node:events\` — and that shim throws on an 'error' with no
  // listener just like Node's does. So the hazard does NOT go away on an edge
  // runtime that lacks \`nodejs_compat\`; the shim is what is running.
  //
  // A client sits IDLE in this pool between every pair of queries the three
  // stores make, and a WebSocket dropped in that window (Neon autosuspend, a
  // proxy closing it, a blip) walks ws close → Client 'error' → pool 'error' →
  // throw, out of a socket event listener that no query promise is awaiting.
  // The throw therefore does not reject a query — it surfaces as an uncaught
  // exception and takes down the request, or the isolate.
  //
  // It also outlives \`dispose()\`: pg-pool's idle listener is not detached by
  // \`_remove\`, and its pool-level re-emit is not gated on \`ending\`, so a
  // half-open socket erroring during teardown can emit AFTER \`pool.end()\` —
  // when the response may already be sent. Attach once, never remove.
  //
  // Neon's own README prescribes this listener, and its \`Pool\` subclass
  // whitelists 'error' specifically so registering it does not disable
  // fetch-mode querying — the one listener it is safe to add.
  pool.on("error", (error) => {
    console.warn(\`[b4:${runtimeLogTarget}] postgres pool client error (connection dropped): \${formatErrorChain(error)}\`)
  })
  return pool
}
${pgPoolFactory}
/**
 * One pool per request, closed on dispose.
 *
 * NOT module scope: an idle WebSocket returned to a module-scope pool belongs to
 * the PREVIOUS request's I/O context, and picking it up hangs for ~30s until
 * workerd cancels the request — alternating, so half of all requests fail
 * (verified against real workerd, 2026-08-07).
 *
 * Reads every knob through \`binding\` above, never off a bare \`process\` global:
 * \`process\` is not merely empty on workerd without the \`nodejs_compat\` flag
 * (which this target deliberately does not set) — it is undeclared, so touching
 * it is a ReferenceError.
 *
 * Owns the cleanup of a PARTIAL allocation: the runtime only ever disposes a
 * result this returned, so anything opened before a throw must be closed here.
 */
export async function createRequestStores(env) {
  const databaseUrl = binding(env, "DATABASE_URL")
  // Named here rather than surfacing as a driver-level connection error with no
  // hint of which binding is missing.
  if (!databaseUrl) {
    throw new Error(
      ${databaseUrlError},
    )
  }
  // Where this request's tables live. Both default to the package's own
  // defaults, so a deployment that sets neither binding keeps its existing
  // \`public.b4_*\` tables. Resolved BEFORE any pool is opened, so a bad setting
  // fails with nothing to close.
  const schema = namingBinding(env, "B4_PG_SCHEMA", "public")
  const tablePrefix = namingBinding(env, "B4_PG_TABLE_PREFIX", "b4")
  // Which driver talks to this DATABASE_URL, and through what: decided from THIS
  // request's bindings, so a value one request carried cannot leak into the next
  // (the same rule B4PgClient above exists for). A malformed B4_PG_WS_PROXY or
  // B4_PG_DRIVER fails here, by name, before any pool is opened.
  const selection = selectPostgresDriver({
    databaseUrl,
    driver: binding(env, "B4_PG_DRIVER"),
    target: "${targetName}",
    wsProxy: binding(env, "B4_PG_WS_PROXY"),
  })
  const pool = ${openPool}
  try {
    const namespace = \`\${hashDatabase(databaseUrl)}:\${schema}.\${tablePrefix}\`
    const assumeMigrated = migrated.has(namespace)
    const runAdmission = createPostgresRunAdmission({ pool, assumeMigrated, schema, tablePrefix })
    const naming = { pool: runAdmission.pool, assumeMigrated, schema, tablePrefix }
    const stores = {
      checkpointer: postgresCheckpointer(naming),
      clientToolStore: createPostgresClientToolCallStore(naming),
      dispose: async () => {
        try { await runAdmission.close() } finally { await pool.end() }
      },
      runAdmission,
      permissionsStore: createPostgresPermissionsStore(naming),
      threadsStore: createPostgresThreadsStore(naming),
    }
    if (!assumeMigrated) {
      // The cold-start pass. Concurrent cold starts — across isolates AND
      // within this one — are exactly what the advisory lock inside each
      // \`ready()\` exists for; this flag only skips a pass already known to
      // have completed, it never runs a migration unlocked.
      await Promise.all([
        runAdmission.ready(),
        stores.checkpointer.ready(),
        stores.clientToolStore.ready(),
        stores.permissionsStore.ready(),
        stores.threadsStore.ready(),
      ])
      migrated.add(namespace)
    }
    return stores
  } catch (error) {
    // Nothing was handed back, so nothing else will close this pool.
    void pool.end().catch(() => {})
    // Name the store kind and the sanitised target once. The runtime's catch-all
    // renders the same error, but it cannot say WHICH database refused — and a
    // driver-level failure (a refused WebSocket, an ENOTFOUND host) says nothing
    // about the deployment it belongs to (#689).
    const target = describeConnectionTarget(databaseUrl)
    if (!reportedInitialisationTargets.has(target)) {
      reportedInitialisationTargets.add(target)
      console.error(
        \`[b4:${runtimeLogTarget}] postgres store initialisation failed against \${target} — \${formatErrorChain(error)}\`,
      )
    }
    throw error
  }
}
`
}

// ---------------------------------------------------------------------------
// app.mjs
// ---------------------------------------------------------------------------

/**
 * Generate the Hono entry point.
 *
 * The subtlety is that `env` arrives PER INVOCATION on Workers, and the two
 * things that need it have opposite lifetimes:
 *
 *  - `envByRequest`, a WeakMap keyed on `c.req.raw` — the exact object
 *    `requestStores` is later called with, so each request's pool is built from
 *    its own bindings and the entries collect with the Request. A closure over
 *    the first `c.env` would send every later request to the first request's
 *    database, invisible in any single-request test;
 *  - `seedRuntimeEnvOnce`, which fills B4.run's PROCESS-GLOBAL env fallback, and
 *    is therefore seeded once per isolate rather than per request. The emitted
 *    comment carries the full argument; the short form is that re-seeding
 *    global state per request races concurrent in-flight requests, and buys
 *    nothing where the seed is actually read (workerd, whose env is fixed per
 *    deployment version).
 */
function emitAppEntry(options: {
  readonly appRoot: string
  readonly config: B4Config
  readonly providerImports: readonly string[]
  readonly targetName: WebRuntimeEmitOptions["targetName"]
  /** Did this build find a thread-access policy file? See `threadAccessRecord`. */
  readonly threadAccessExpected: boolean
  /** Did this build find a `src/auth.ts`? Same stale-manifest record as `threadAccessExpected`. */
  readonly authExpected: boolean
}): string {
  const namespace = edgeAppNamespace(options.appRoot)
  const serializable = toSerializableConfig(options.config)
  const bundleName = deploymentBundleName(options.targetName)
  const entryDescription =
    options.targetName === "hono"
      ? `// The edge entry point: a Hono app whose single catch-all hands every request to
// B4.run's web-standard fetch handler. Default-exported, the shape Workers, Vercel
// and Bun all accept — import these same pieces yourself to compose it into a
// larger Hono app.`
      : `// The Vercel Node function entry point: a Hono app whose single catch-all hands
// every request to B4.run's web-standard fetch handler. Default-exported for the
// deployment bundler; import these same pieces yourself to compose it into a
// larger Hono app.`
  const runtimeConfiguration =
    options.targetName === "hono"
      ? `// WHERE THE CONFIGURATION COMES FROM depends on the host, and this file works on
// both without a build flag:
//
//  • Workers/workerd hands the fetch handler a BINDINGS object as its second
//    argument. That is the \`env\` seeded and bound below, and it is where
//    DATABASE_URL, OPENAI_BASE_URL and the rest come from;
//  • every other host passes something else, or nothing. \`@hono/node-server\`'s
//    \`serve({ fetch: app.fetch })\` passes \`{ incoming, outgoing }\` — Node request
//    and response handles, with no bindings in them at all. There the values are
//    read from the process environment instead, because stores.mjs and B4.run's own
//    env reads both go through \`readRuntimeEnv\`, which prefers \`process.env\`.
//
// So: set bindings with wrangler on Workers, and ordinary environment variables
// everywhere else. Nothing here reads a bare \`process\` global, which is what
// keeps the Workers half working without \`nodejs_compat\`.`
      : `// The Vercel Node function reads runtime configuration through \`process.env\`.
// Configure DATABASE_URL, provider keys and provider base URLs in the Vercel
// project environment for the deployment environment, then redeploy.`
  const requestEnvironmentError =
    options.targetName === "hono"
      ? `"hono target: no Workers env is bound to this Request, so the database connection cannot " +
        "be resolved. The generated app binds env inside its own catch-all — reaching the B4.run " +
        "handler by another path (Hono's \`mount()\`, which constructs a new Request, or a " +
        "hand-rolled call) skips that. Mount this app with \`app.route(path, b4App)\`, which " +
        "preserves the Request, or call \`createRequestStores(env)\` yourself."`
      : `"vercel target: no request environment is bound to this Request, so the database connection cannot " +
        "be resolved. The generated Vercel function binds request context inside its own catch-all — " +
        "reaching the B4.run handler by another path (Hono's \`mount()\`, which constructs a new Request, " +
        "or a hand-rolled call) skips that. Route this app with \`app.route(path, b4App)\`, which " +
        "preserves the Request, or call \`createRequestStores({})\` yourself so the Vercel project environment can be read."`

  return `// Generated by b4 build (${options.targetName} target). Regenerated on every build — do not edit.
//
${entryDescription}
//
${runtimeConfiguration}
import { createRuntimeFetchHandler, seedModelImporter, seedRuntimeEnv } from "@b4run/cli/fetch"
import { Hono } from "hono"

import modules from "./modules.edge.mjs"
import { createRequestStores } from "./stores.mjs"

// The app's namespace id, identical to the one modules.edge.mjs bakes in.
// Nothing resolves it on a filesystem — it keys threads and caches — but it is
// rooted at "/" because B4.run's pure path helpers reject a relative base.
const APP_ROOT = ${JSON.stringify(namespace)}

// The app's b4.config.ts, inlined at build time minus every field that cannot
// cross a build boundary (functions, class instances, store handles). Store
// instances come from stores.mjs, per request. Encoded through JSON.parse rather
// than as an object literal: a quoted "__proto__" key in a literal performs a
// prototype assignment instead of defining a property.
const config = JSON.parse(${JSON.stringify(JSON.stringify(serializable))})

${emitProviderImporter(options.providerImports, options.targetName)}
// Model packages are loaded through the map above instead of the runtime's
// default \`import(specifier)\`: a bundler cannot follow a variable specifier, so
// the default would leave the provider package out of the ${bundleName} entirely.
seedModelImporter(providerImporter)

// Workers hands \`env\` to the fetch handler PER INVOCATION, so the store factory
// cannot close over one request's env — every later request would then reach the
// first request's database. Keying it on the incoming Request (the same object
// the runtime passes back to \`requestStores\`) binds each request to its own.
const envByRequest = new WeakMap()

// B4.run's own environment reads — \`OPENAI_BASE_URL\` above all, plus the
// B4_DEBUG_* flags — go through \`readRuntimeEnv\`, which prefers \`process.env\`
// and falls back to whatever this seeds. Without the seed an edge deploy has no
// way to set any of them: \`process\` does not exist on workerd without
// \`nodejs_compat\`, which this target deliberately omits.
//
// SEEDED ONCE PER ISOLATE, from the FIRST request's env. Not per request, and
// the difference is not stylistic:
//
//  • unlike \`envByRequest\` above, the seed is process-global. Re-seeding it on
//    request B while request A is awaiting a model call would hand A request B's
//    configuration mid-flight — the same silent cross-request swap a shared pool
//    produces, on configuration instead of sockets.
//  • seeding once is no less correct, because the seed is only ever CONSULTED
//    where there is no \`process\` (\`readRuntimeEnv\` prefers \`process.env\`). The
//    runtime this is for is workerd, where \`env\` carries the deployment's
//    bindings and vars and one isolate serves exactly one deployment version —
//    so every invocation it handles sees identical values. Where env genuinely
//    varies per request (a Node or Bun host, a test harness) \`process\` exists
//    and wins, so a stale seed is not observable.
//  • and what must be right PER request does not come through this seam at all:
//    \`DATABASE_URL\` is read straight off that request's own \`env\` in stores.mjs,
//    which is exactly why that one can vary safely.
//
// So do not "simplify" this into a per-request seed.
let runtimeEnvSeeded = false

const seedRuntimeEnvOnce = (env) => {
  if (runtimeEnvSeeded) return
  runtimeEnvSeeded = true
  // A RuntimeEnv is a map of strings. Only Workers hands the fetch handler a
  // bindings object — a Node adapter's second argument is something else
  // entirely (\`@hono/node-server\` passes { incoming, outgoing }), and those
  // handles have no business in process-global state.
  const values = {}
  for (const [key, value] of Object.entries(env)) {
    if (typeof value === "string") values[key] = value
  }
  seedRuntimeEnv(values)
}

const requestStores = (request) => {
  const env = envByRequest.get(request)
  // A miss is never benign: it means this Request never passed through the
  // catch-all below, so there is no env to read DATABASE_URL from and the pool
  // would silently be built with \`connectionString: undefined\`. Composing this
  // app under Hono's \`mount()\` does exactly that — mount constructs a NEW
  // Request, which is a different WeakMap key than the one bound below.
  if (env === undefined) {
    throw new Error(
      ${requestEnvironmentError},
    )
  }
  return createRequestStores(env)
}

// Built once per isolate and reused: the handler is stateless and does no I/O
// to construct (static manifest, injected config). Only the STORES are per
// request. Lazy so nothing runs in global scope, where I/O is not permitted.
//
// The .catch clears the slot so a rejection is not cached for the isolate's
// life. Construction does no I/O today, so a failure here is deterministic and
// retrying would only re-fail — but that is a property of today's runtime, not
// a guarantee, and this costs nothing.
let handlerPromise

const app = new Hono()

app.all("*", async (c) => {
  const request = c.req.raw
  const env = c.env ?? {}
  // Both BEFORE dispatch: the runtime calls requestStores during fetch(), and
  // a route's model is constructed inside that call.
  envByRequest.set(request, env)
  seedRuntimeEnvOnce(env)
  handlerPromise ??= createRuntimeFetchHandler({
    appRoot: APP_ROOT,
    config,
    modules,
    // A per-request database connection supplies neither a durable executor
    // nor HTTP upgrades. Use the reduced profile on both generated hosts.
    protocolProfile: "host-reduced",
    requestStores,${threadAccessRecord(options.threadAccessExpected)}${options.authExpected ? `\n    authExpected: true,` : ""}
  }).catch((error) => {
    handlerPromise = undefined
    throw error
  })
  const handler = await handlerPromise
  return handler.fetch(request)
})

export default app
`
}

/**
 * The build's record of having seen a policy file, emitted into the ENTRY
 * POINT — which is a different artifact from the manifest that carries the
 * policy itself, and that separation is the whole mechanism.
 *
 * A manifest generated before the app grew a policy, shipped beside a newer
 * entry, otherwise boots with every thread endpoint open and logs that the app
 * has no policy: there is no filesystem here to notice the difference. With
 * this flag set, a manifest carrying no thread-access entry fails the boot
 * instead (see `StaleThreadAccessManifestError`).
 *
 * Emitted only when true, so a policy-less app's entry is unchanged by this
 * existing — and so the flag can never read as "expected: false" for an app
 * whose build did find one.
 */
function threadAccessRecord(expected: boolean): string {
  return expected ? `\n    threadAccessExpected: true,` : ""
}

/**
 * Every model package this app can reach for at runtime, resolved to a sorted,
 * deduped list of literal specifiers — or a build failure naming what stopped
 * us working it out.
 *
 * EXHAUSTIVE is the requirement, not best-effort. Whatever is missing here is
 * missing from the bundle, and the runtime's own fallback message ("rebuild
 * with `b4 build`") would only reproduce the same gap, so every way the set
 * can come out narrower than reality has to fail the build instead:
 *
 *  - a route that will not import (`scanRouteProviders`'s `loadFailures`);
 *  - a route whose provider cannot be inferred from its model id;
 *  - `summarization.model`, which `defaultSummarize` resolves and imports on
 *    its own — an app with openai routes and an anthropic summarization model
 *    otherwise builds green and fails at runtime on `@langchain/anthropic`;
 *  - a provider with no entry in `providerPackages`.
 *
 * `memory.distill.model` is deliberately NOT included: distillation runs only
 * from `b4 memory consolidate`/`reflect`, never inside a request, and route
 * memory is gated off this target entirely.
 */
async function resolveProviderImports(
  manifest: RouteManifest,
  config: B4Config,
  targetName: WebRuntimeEmitOptions["targetName"],
): Promise<readonly string[]> {
  const scan = await scanRouteProviders(manifest)
  const bundleName = deploymentBundleName(targetName)

  if (scan.loadFailures.length > 0) {
    const lines = scan.loadFailures.map(
      ({ route, error }) =>
        `  • ${route.id} (${route.entryFile}): ${error instanceof Error ? error.message : String(error)}`,
    )
    throw new CliError(
      `${targetName} target: ${scan.loadFailures.length} route(s) could not be loaded, so the ${bundleName} ` +
        `cannot know which model package they need:\n\n${lines.join("\n")}\n\n` +
        `A build that skipped them would ship a bundle missing those packages and fail at request ` +
        `time. Fix the routes (\`b4 check\` reports import errors in full) and rebuild.`,
    )
  }

  if (scan.unresolved.length > 0) {
    const lines = scan.unresolved.map((route) => `  • ${route.id} (${route.entryFile})`)
    throw new CliError(
      `${targetName} target: ${scan.unresolved.length} agent route(s) use a model id B4.run cannot map to a ` +
        `provider, so the ${bundleName} cannot know which package to import:\n\n${lines.join("\n")}\n\n` +
        `Set \`provider\` explicitly on each agent().`,
    )
  }

  const providers = new Set<string>(scan.providers)

  const summarizationModel = config.summarization?.model
  if (summarizationModel !== undefined) {
    const provider = inferProvider(summarizationModel)
    if (!provider) {
      throw new CliError(
        `${targetName} target: \`summarization.model\` is "${summarizationModel}", which B4.run cannot map to ` +
          `a provider — so the ${bundleName} cannot know which package to import for it. Use a model ` +
          `id B4.run recognizes, or remove \`summarization.model\` to fall back to each route's own model.`,
      )
    }
    providers.add(provider)
  }

  return [...providers]
    .sort()
    .map((provider) => {
      const packageName = providerPackages[provider as BuiltInModelProviderId]
      if (!packageName) {
        throw new CliError(
          `${targetName} target: provider "${provider}" has no known model package, so the ` +
            `${bundleName} cannot import it. Known providers: ${Object.keys(providerPackages).sort().join(", ")}.`,
        )
      }
      return packageName
    })
    .sort()
}

/**
 * The static provider→package importer, covering exactly the packages
 * {@link resolveProviderImports} found.
 *
 * Every specifier is a literal so a bundler can see it; an app that adds a
 * provider must rebuild, which is also when the gating and the bundle would
 * have to change anyway.
 */
function emitProviderImporter(
  packageNames: readonly string[],
  targetName: WebRuntimeEmitOptions["targetName"],
): string {
  const bundleName = deploymentBundleName(targetName)
  const bundleWithArticle = targetName === "hono" ? "an edge bundle" : "a Vercel deployment bundle"
  const cases = [...new Set(packageNames)]
    .sort()
    .map((packageName) =>
      [
        `    case ${JSON.stringify(packageName)}:`,
        `      return import(${JSON.stringify(packageName)})`,
      ].join("\n"),
    )

  return `/** Static provider imports — the only kind ${bundleWithArticle} can resolve. */
const providerImporter = async (specifier) => {
  switch (specifier) {
${cases.join("\n")}
    default:
      throw new Error(
        \`This build has no ${bundleName} for "\${specifier}". Rebuild with \\\`b4 build\\\` after \` +
          "changing a model or provider — an agent's, or \`summarization.model\`. (The build fails " +
          "rather than narrowing this map, so a rebuild genuinely does re-derive it.)",
      )
  }
}
`
}

/** Load `b4.config.ts` for inlining. A missing/broken config inlines `{}`. */
async function loadBuildConfig(appRoot: string): Promise<B4Config> {
  try {
    return (await loadB4Config({ appRoot })).config
  } catch {
    // Same posture as build.ts's own target-list read: no config is a valid
    // app, and a broken one is reported by `b4 check`, not here.
    return {}
  }
}

/**
 * Everything in the config that survives a build boundary.
 *
 * Drops functions, class instances, and any other non-JSON value wherever they
 * appear — which is exactly the set of fields that cannot be inlined: store
 * handles (`checkpointer`, `threadsStore`, `permissions.store`, `memory.store`),
 * backends, tokenizers, embedders, `resolveScope`. A plain object left EMPTY by
 * that stripping is dropped too, so a config carrying only a store handle does
 * not inline as a bare `{}` that reads like a configured store.
 *
 * Deliberately structural rather than a field blocklist: a new non-serializable
 * config field must not silently start being inlined as `null`.
 */
function toSerializableConfig(config: B4Config): Record<string, unknown> {
  return (stripNonSerializable(config) as Record<string, unknown> | undefined) ?? {}
}

/** `undefined` for anything that cannot be represented in JSON. */
function stripNonSerializable(value: unknown, seen = new Set<object>()): unknown {
  if (value === null) return null
  const kind = typeof value
  if (kind === "string" || kind === "boolean") return value
  if (kind === "number") return Number.isFinite(value as number) ? value : undefined
  if (kind !== "object") return undefined
  const object = value as object
  // Tracks the current ancestor chain only: a value referenced from two sibling
  // positions is legal JSON; only a true cycle is not.
  if (seen.has(object)) return undefined
  seen.add(object)
  try {
    if (Array.isArray(object)) {
      // Holes and dropped entries become null, matching JSON.stringify.
      return object.map((entry) => stripNonSerializable(entry, seen) ?? null)
    }
    const proto = Object.getPrototypeOf(object)
    // Date, Map, Set, class instances (a checkpointer, a store) — JSON mutates
    // or empties them all, so none of them survives a build.
    if (proto !== Object.prototype && proto !== null) return undefined
    const entries = Object.entries(object)
    const kept: Record<string, unknown> = {}
    for (const [key, entry] of entries) {
      const stripped = stripNonSerializable(entry, seen)
      if (stripped !== undefined) kept[key] = stripped
    }
    if (entries.length > 0 && Object.keys(kept).length === 0) return undefined
    return kept
  } finally {
    seen.delete(object)
  }
}
