import {
  BROWSE_DEFAULT_LIMIT,
  browseCursorKey,
  browseQueryFingerprint,
  createMemoryWriter,
  DEFAULT_CANDIDATE_POOL,
  DEFAULT_VECTOR_K,
  decodeBrowseCursor,
  encodeBrowseCursor,
  fuseHybrid,
  identityOf,
  MemoryMutationError,
  type MemoryQuery,
  type MemoryReceipt,
  type MemoryRecord,
  type MemoryStore,
  type MemoryTransaction,
  namespacePrefixUpperBound,
  normalizeSetFilter,
  type RecallRankingOptions,
  rankKeywordCandidates,
  resolveBrowseOrder,
  tokenize,
  type VectorRankingOptions,
  validateBrowseQuery,
} from "@b4run/memory"
import { Pool, type PoolClient, type QueryResult } from "pg"
import pgvector from "pgvector/pg"
import { appendPgBrowseFilter, pgKeysetWhere } from "./browse-sql.js"
import {
  identityFilter,
  pageAndTagFilter,
  RECORD_COLUMNS,
  recordColumns,
  rowToRecord,
  tokensFor,
} from "./queries.js"
import { assertIdentifier, initSchema, vectorColumnDef } from "./schema.js"

// Default HNSW build/search parameters (pgvector defaults; overridable per store).
const DEFAULT_M = 16
const DEFAULT_EF_CONSTRUCTION = 64
const DEFAULT_EF_SEARCH = 40

const TOKEN_BATCH_SIZE = 1024

export interface PgvectorMemoryStore extends MemoryStore {
  /** Close the underlying pool. No-op if an external pool was injected. */
  close(): Promise<void>
}

export function pgvectorMemoryStore(opts: {
  /** Postgres connection string; used to build an owned pool. */
  connectionString?: string
  /** An existing pool to use instead of building one from `connectionString`. */
  pool?: Pool
  /** Embedding dimensions (≤2000 → `vector`, ≤4000 → `halfvec`). */
  dimensions: number
  /** HNSW index/search tuning; all fields defaulted. */
  index?: { m?: number; efConstruction?: number; efSearch?: number }
  /** Postgres schema to place tables in; must match `IDENTIFIER_PATTERN`. */
  schema?: string
  /** Table name prefix (isolates multiple stores in one database); must match `IDENTIFIER_PATTERN`. */
  tablePrefix?: string
  /** Recall ranking tuning; all fields defaulted. See @b4run/memory score.ts. */
  recall?: RecallRankingOptions
  /** Store-level hybrid tuning; used when a query omits `vector`. All fields defaulted. */
  vector?: VectorRankingOptions
}): PgvectorMemoryStore {
  const schema = opts.schema ?? "public"
  const prefix = opts.tablePrefix ?? "b4_memory"
  assertIdentifier("schema", schema)
  assertIdentifier("tablePrefix", prefix)
  vectorColumnDef(opts.dimensions)
  const m = opts.index?.m ?? DEFAULT_M
  const efConstruction = opts.index?.efConstruction ?? DEFAULT_EF_CONSTRUCTION
  const efSearch = opts.index?.efSearch ?? DEFAULT_EF_SEARCH

  // Fully-qualified table identifiers (both parts validated above).
  const T = `${schema}.${prefix}_memories`
  const receipts = `${schema}.${prefix}_receipts`
  const TK = `${schema}.${prefix}_tokens`

  const ownsPool = !opts.pool
  const pool =
    opts.pool ?? new Pool(opts.connectionString ? { connectionString: opts.connectionString } : {})

  if (ownsPool) {
    // `pg` emits 'error' on the POOL when an IDLE client fails — and an EventEmitter
    // 'error' with no listener is an uncaught exception, i.e. the process dies. Idle
    // connections are dropped as a matter of course (server restart, failover,
    // `idle_session_timeout`, a container stopping), so without this a routine
    // Postgres blip takes the whole app down rather than the pool quietly replacing
    // one connection.
    //
    // Nothing to recover here: pg has already discarded the broken client, and the
    // next query transparently opens a new one. Warn rather than swallow, so a
    // genuinely unhealthy database is still visible in the logs.
    //
    // Only for pools this store created. A caller who passes `opts.pool` owns its
    // lifecycle and its error handling — pg requires every pool to have a listener,
    // so attaching one to someone else's pool would mask that contract.
    pool.on("error", (error) => {
      console.warn(`[b4:memory] pgvector pool client error (connection dropped): ${String(error)}`)
    })
  }

  // Memoized idempotent schema init. Every method awaits ready() first so the
  // first call to touch the store creates the extension/tables/indexes exactly
  // once; concurrent callers share the single in-flight promise.
  let initP: Promise<void> | undefined
  function ready(): Promise<void> {
    initP ??= (async () => {
      const c = await pool.connect()
      try {
        await initSchema(c, { prefix, schema, dimensions: opts.dimensions, m, efConstruction })
      } finally {
        c.release()
      }
    })()
    return initP
  }

  // No pgvector type parsers are registered, on purpose. Nothing here reads a
  // vector-typed column: records never select `embedding`, getEmbeddingRow casts
  // it `::text` and parses the literal itself, and writes send `pgvector.toSql`
  // strings. Registering them from the pool's 'connect' event, as this store used
  // to, cannot be awaited: pg hands the new client to the caller while
  // `registerTypes` is still querying it, so the caller's first statement lands
  // on a busy client, which is pg's "Calling client.query() when the client is
  // already executing a query" deprecation and an error from pg@9 (#956).

  // -------------------------------------------------------------------------
  // Row-level helpers
  // -------------------------------------------------------------------------

  async function getById(id: string): Promise<MemoryRecord | null> {
    const res = await pool.query(`SELECT ${RECORD_COLUMNS} FROM ${T} WHERE id = $1`, [id])
    const row = res.rows[0] as Record<string, unknown> | undefined
    return row ? rowToRecord(row) : null
  }

  // Roll back best-effort — a failing ROLLBACK must not mask the original error.
  async function rollbackQuietly(client: PoolClient): Promise<void> {
    try {
      await client.query("ROLLBACK")
    } catch {
      // Swallow: propagate the root-cause error from the caller's catch instead.
    }
  }

  async function reindex(client: PoolClient, rec: MemoryRecord): Promise<void> {
    await client.query(`DELETE FROM ${TK} WHERE memory_id = $1`, [rec.id])
    const tokens = tokensFor(rec)
    for (let i = 0; i < tokens.length; i += TOKEN_BATCH_SIZE) {
      await client.query(`INSERT INTO ${TK} (memory_id, token) SELECT $1, unnest($2::text[])`, [
        rec.id,
        tokens.slice(i, i + TOKEN_BATCH_SIZE),
      ])
    }
  }

  async function write<TValue>(work: (client: PoolClient) => Promise<TValue>) {
    const client = await pool.connect()
    try {
      await client.query("BEGIN ISOLATION LEVEL READ COMMITTED")
      await client.query("SET LOCAL lock_timeout='5s'")
      const value = await work(client)
      await client.query("COMMIT")
      return value
    } catch (error) {
      await rollbackQuietly(client)
      if (
        error &&
        typeof error === "object" &&
        "code" in error &&
        ["55P03", "40P01", "40001"].includes(String(error.code))
      )
        throw new MemoryMutationError(503, "storage_unavailable", "Memory database busy")
      throw error
    } finally {
      client.release()
    }
  }

  async function transact<Result>(request: MemoryTransaction<Result>) {
    await ready()
    const { namespace, id, receiptKey, nowMs, identity } = request
    return write(async (client) => {
      // Normal writes share this lock. Prefix-wide prune takes it exclusively.
      await client.query("SELECT pg_advisory_xact_lock_shared(hashtextextended($1,0))", [T])
      // Take the locks before reading. Receipts can collide across namespaces,
      // and a data-derived ID can already belong to a different scope.
      for (const key of [
        ["namespace", namespace],
        ...[...new Set([id, ...(request.relatedIds ?? [])])].sort().map((key) => ["id", key]),
        ...(receiptKey ? [["receipt", receiptKey]] : []),
      ]) {
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
          JSON.stringify([T, key]),
        ])
      }
      const saved = receiptKey
        ? (
            await client.query<MemoryReceipt>(
              `SELECT fingerprint,expires_at::float8 AS "expiresAt",snapshot FROM ${receipts} WHERE key=$1`,
              [receiptKey],
            )
          ).rows[0]
        : undefined
      const locked = new Map<string, { record: MemoryRecord; generation: string }>()
      function lock(row: Record<string, unknown>) {
        const record = rowToRecord(row)
        locked.set(record.id, { record, generation: String(row.generation) })
        return record
      }
      const rows = await client.query(
        `SELECT ${RECORD_COLUMNS},generation::text FROM ${T} WHERE id=ANY($1::text[]) ORDER BY id COLLATE "C" FOR UPDATE`,
        [[id, ...(request.relatedIds ?? [])]],
      )
      for (const row of rows.rows) lock(row)
      const current = locked.get(id) ?? null
      // jsonb reorders object keys, including inside custom identity values.
      // Compare in the same representation used for an existing row.
      const input = identity?.proposal
      const proposal =
        input && (!saved || request.resume)
          ? {
              ...input,
              data: (await client.query("SELECT $1::jsonb AS data", [JSON.stringify(input.data)]))
                .rows[0].data as MemoryRecord["data"],
            }
          : undefined
      const probe = proposal ?? current?.record
      let matches: MemoryRecord[] = []
      if (
        (!saved || request.resume) &&
        identity &&
        probe?.namespace === namespace &&
        probe.kind === "semantic"
      ) {
        const result = await client.query(
          `SELECT ${RECORD_COLUMNS},generation::text FROM ${T}
       WHERE namespace COLLATE "C"=$1 AND status='active' AND kind='semantic' AND data @> $2::jsonb FOR UPDATE`,
          [namespace, identityFilter(probe.data, identity.keys)],
        )
        const expected = identityOf(probe.data, identity.keys)
        matches = result.rows
          .map(lock)
          .filter((record) => identityOf(record.data, identity.keys) === expected)
      }
      const change = request.decide(current, matches, saved ?? null, proposal, locked)
      for (const item of change.writes ?? []) {
        const previous = locked.get(item.record.id)?.record
        const embedding =
          item.embedding ??
          (previous?.content === item.record.content
            ? await getEmbeddingRow(item.record.id, client)
            : undefined)
        await writeRecord(client, item.record, embedding)
      }
      if (change.candidate) await writeRecord(client, change.candidate)
      if (change.remove !== undefined)
        await client.query(`DELETE FROM ${T} WHERE id=$1`, [change.remove])
      for (const record of change.transitions ?? []) {
        await client.query(
          `UPDATE ${T} SET status=$1,supersedes=$2,updated_at=$3,expires_at=$5,generation=DEFAULT WHERE id=$4`,
          [
            record.status,
            record.supersedes ? JSON.stringify(record.supersedes) : null,
            record.updatedAt,
            record.id,
            record.expiresAt ?? null,
          ],
        )
      }
      if (nowMs !== undefined)
        await client.query(
          `UPDATE ${receipts} SET snapshot=NULL WHERE expires_at<=$1 AND snapshot IS NOT NULL`,
          [nowMs],
        )
      if (change.receipt && receiptKey) {
        const { fingerprint, expiresAt, snapshot } = change.receipt
        await client.query(
          `INSERT INTO ${receipts}(key,fingerprint,expires_at,snapshot) VALUES($1,$2,$3,$4) ON CONFLICT(key) DO UPDATE SET snapshot=EXCLUDED.snapshot,expires_at=EXCLUDED.expires_at`,
          [receiptKey, fingerprint, expiresAt, snapshot],
        )
      }
      return change.result
    })
  }

  async function writeRecord(
    client: PoolClient,
    rec: MemoryRecord,
    embed?: { embedding?: Float32Array; embeddingModel?: string },
  ): Promise<void> {
    const hasEmbedding = Boolean(embed?.embedding && embed.embeddingModel)
    const vec = hasEmbedding ? pgvector.toSql(Array.from(embed?.embedding ?? [])) : null
    const model = hasEmbedding ? (embed?.embeddingModel ?? null) : null
    await client.query(
      `INSERT INTO ${T}
          (id,kind,namespace,content,data,source,confidence,tags,status,supersedes,created_at,updated_at,effective_at,expires_at,embedding,embedding_model)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
         ON CONFLICT (id) DO UPDATE SET
           generation=DEFAULT, kind = EXCLUDED.kind, namespace = EXCLUDED.namespace, content = EXCLUDED.content,
           data = EXCLUDED.data, source = EXCLUDED.source, confidence = EXCLUDED.confidence,
           tags = EXCLUDED.tags, status = EXCLUDED.status, supersedes = EXCLUDED.supersedes,
           created_at = EXCLUDED.created_at, updated_at = EXCLUDED.updated_at,
           effective_at = EXCLUDED.effective_at, expires_at = EXCLUDED.expires_at,
           embedding = EXCLUDED.embedding, embedding_model = EXCLUDED.embedding_model`,
      [
        rec.id,
        rec.kind,
        rec.namespace,
        rec.content,
        JSON.stringify(rec.data),
        JSON.stringify(rec.source),
        rec.confidence,
        JSON.stringify(rec.tags),
        rec.status,
        rec.supersedes ? JSON.stringify(rec.supersedes) : null,
        rec.createdAt,
        rec.updatedAt,
        rec.effectiveAt ?? null,
        rec.expiresAt ?? null,
        vec,
        model,
      ],
    )
    await reindex(client, rec)
  }

  // Re-read a row's persisted embedding so update() does not drop it (putRecord
  // rewrites the full row; without this the embedding columns would go null).
  // Returns the raw pgvector-serialized string for the embedding column so we can
  // re-INSERT it verbatim without a Float32Array round-trip.
  async function getEmbeddingRow(
    id: string,
    connection: PoolClient | Pool = pool,
  ): Promise<{ embedding?: Float32Array; embeddingModel?: string }> {
    const res = await connection.query(
      `SELECT embedding::text AS embedding, embedding_model FROM ${T} WHERE id = $1`,
      [id],
    )
    const row = res.rows[0] as { embedding?: string; embedding_model?: string } | undefined
    if (row?.embedding && row.embedding_model) {
      // `embedding::text` is a pgvector literal like "[1,0,0]"; parse to floats.
      const floats = row.embedding
        .slice(1, -1)
        .split(",")
        .filter((s) => s.length > 0)
        .map(Number)
      return { embedding: Float32Array.from(floats), embeddingModel: row.embedding_model }
    }
    return {}
  }

  // -------------------------------------------------------------------------
  // Keyword ranking — candidate pool + live corpus stats → shared pure core.
  // -------------------------------------------------------------------------

  async function rankKeyword(
    q: MemoryQuery,
    baseSql: string,
    baseParams: unknown[],
    terms: string[],
    weightsOverride?: RecallRankingOptions["weights"],
  ): Promise<MemoryRecord[]> {
    const rawPool = opts.recall?.candidatePool
    const pool_ =
      typeof rawPool === "number" && Number.isFinite(rawPool) && rawPool > 0
        ? Math.floor(rawPool)
        : DEFAULT_CANDIDATE_POOL

    const n = baseParams.length
    const termPlaceholders = terms.map((_, i) => `$${n + 1 + i}`).join(",")

    // 1) Candidate pool: rows matching ≥1 query token, newest first.
    const candidateRes = await pool.query(
      `SELECT ${recordColumns("m")} FROM ${T} m WHERE ${baseSql}
         AND m.id IN (SELECT memory_id FROM ${TK} WHERE token IN (${termPlaceholders}))
         ORDER BY m.updated_at DESC, m.id ASC LIMIT $${n + 1 + terms.length}`,
      [...baseParams, ...terms, pool_],
    )
    const candidates = (candidateRes.rows as Record<string, unknown>[]).map(rowToRecord)
    if (candidates.length === 0) return []

    // 2) Both live counts share one round trip and snapshot. Tokens are NOT NULL,
    // so a null token marks the full corpus count, including nonmatching rows.
    const stats = await pool.query<{ token: string | null; n: number }>(
      `SELECT NULL::text AS token, COUNT(*)::int AS n FROM ${T} m WHERE ${baseSql}
       UNION ALL
       SELECT t.token, COUNT(DISTINCT t.memory_id)::int AS n
         FROM ${TK} t JOIN ${T} m ON m.id = t.memory_id
         WHERE ${baseSql} AND t.token IN (${termPlaceholders}) GROUP BY t.token`,
      [...baseParams, ...terms],
    )
    let corpusSize = 0
    const dfByToken = new Map<string, number>()
    for (const { token, n } of stats.rows) {
      if (token === null) corpusSize = n
      else dfByToken.set(token, n)
    }

    // 3) Score + sort via the shared pure ranking core.
    const options: RecallRankingOptions | undefined =
      weightsOverride || opts.recall
        ? { ...opts.recall, ...(weightsOverride ? { weights: weightsOverride } : {}) }
        : undefined
    return rankKeywordCandidates(candidates, dfByToken, corpusSize, terms, q.now, options, tokenize)
  }

  // -------------------------------------------------------------------------
  // Store interface
  // -------------------------------------------------------------------------

  const store: PgvectorMemoryStore = {
    transact,
    remember: (record, options) => createMemoryWriter(store)(record, options),
    async put(rec, putOpts) {
      await ready()
      await write((client) => writeRecord(client, rec, putOpts))
    },

    async get(id) {
      await ready()
      return getById(id)
    },

    async search(q: MemoryQuery) {
      await ready()
      const status = q.status ?? "active"
      const limit = q.limit ?? 8
      const terms = q.query ? tokenize(q.query) : []

      // Shared base filter (namespace + status [+ kind] [+ time window]
      // [+ expiry]) — the "corpus". Every search path (query-less, ranked,
      // hybrid) AND the ranked path's df/N corpus stats interpolate this same
      // clause, so window/expiry filtering and IDF stats stay coherent.
      let baseSql = "m.namespace = $1 AND m.status = $2"
      const baseParams: unknown[] = [q.namespace, status]
      if (q.kind) {
        baseParams.push(q.kind)
        baseSql += ` AND m.kind = $${baseParams.length}`
      }
      if (q.since) {
        baseParams.push(q.since)
        baseSql += ` AND COALESCE(m.effective_at, m.created_at) >= $${baseParams.length}`
      }
      if (q.until) {
        baseParams.push(q.until)
        baseSql += ` AND COALESCE(m.effective_at, m.created_at) < $${baseParams.length}`
      }
      if (q.now) {
        baseParams.push(q.now)
        baseSql += ` AND (m.expires_at IS NULL OR m.expires_at > $${baseParams.length})`
      }

      if (terms.length === 0) {
        // Query-less path: unwindowed keeps EXACTLY the pre-ranking recency
        // behavior (byte-stable). A since/until window switches to event-time
        // order — windowed queries are about "what happened then". COLLATE "C"
        // pins the id ASC tiebreak to codepoint order (sqlite BINARY parity).
        const order =
          q.since || q.until
            ? `COALESCE(m.effective_at, m.created_at) DESC, m.id COLLATE "C" ASC`
            : `m.updated_at DESC, m.id COLLATE "C" ASC`
        const res = await pool.query(
          `SELECT ${recordColumns("m")} FROM ${T} m WHERE ${baseSql} ORDER BY ${order} LIMIT $${baseParams.length + 1}`,
          [...baseParams, limit],
        )
        let records = (res.rows as Record<string, unknown>[]).map(rowToRecord)
        if (q.tags && q.tags.length > 0) {
          const want = new Set(q.tags)
          records = records.filter((r) => r.tags.some((t) => want.has(t)))
        }
        return records
      }

      // Hybrid path — active only when the caller supplies a query embedding.
      if (q.queryEmbedding && q.embedderId) {
        const v = q.vector ?? opts.vector ?? {}
        const vectorK =
          typeof v.vectorK === "number" && Number.isFinite(v.vectorK) && v.vectorK > 0
            ? Math.floor(v.vectorK)
            : DEFAULT_VECTOR_K

        // Keyword-ranked records: reuse the ranked pool, ordered by relevance ONLY.
        const kwRecords = await rankKeyword(q, baseSql, baseParams, terms, {
          relevance: 1,
          recency: 0,
          confidence: 0,
        })

        // Vector-ranked records: pgvector HNSW top-K by cosine distance (<=>),
        // filtered to the matching embedder tag with a non-null embedding. Run in
        // a transaction so SET LOCAL hnsw.ef_search applies to just this query.
        const queryVec = pgvector.toSql(Array.from(q.queryEmbedding))
        const client = await pool.connect()
        let vectorRanked: MemoryRecord[]
        try {
          await client.query("BEGIN")
          await client.query(`SET LOCAL hnsw.ef_search = ${efSearch}`)
          const modelIdx = baseParams.length + 1
          const vecIdx = baseParams.length + 2
          const kIdx = baseParams.length + 3
          const vecRes = await client.query(
            `SELECT ${recordColumns("m")} FROM ${T} m
               WHERE ${baseSql} AND m.embedding_model = $${modelIdx} AND m.embedding IS NOT NULL
               ORDER BY m.embedding <=> $${vecIdx} LIMIT $${kIdx}`,
            [...baseParams, q.embedderId, queryVec, vectorK],
          )
          await client.query("COMMIT")
          vectorRanked = (vecRes.rows as Record<string, unknown>[]).map(rowToRecord)
        } catch (err) {
          await rollbackQuietly(client)
          throw err
        } finally {
          client.release()
        }

        // One half-life knob: fall back to the shared recall tuning so a
        // configured recall.recencyHalfLifeMs governs hybrid recency too.
        const recencyHalfLifeMs = v.recencyHalfLifeMs ?? opts.recall?.recencyHalfLifeMs
        return pageAndTagFilter(
          fuseHybrid({
            keywordRanked: kwRecords,
            vectorRanked,
            now: q.now,
            options: {
              ...v,
              ...(recencyHalfLifeMs !== undefined ? { recencyHalfLifeMs } : {}),
            },
          }),
          limit,
          q.tags,
        )
      }

      // Ranked path — keyword-only recall.
      return pageAndTagFilter(await rankKeyword(q, baseSql, baseParams, terms), limit, q.tags)
    },

    async update(id, patch) {
      await ready()
      const current = await getById(id)
      if (!current) throw new Error(`memory not found: ${id}`)
      const embed = await getEmbeddingRow(id)
      await write((client) => writeRecord(client, { ...current, ...patch, id }, embed))
    },

    async supersede(id, bySupersedingId) {
      await ready()
      if (!(await getById(id))) throw new Error(`memory not found: ${id}`)
      await pool.query(`UPDATE ${T} SET generation=DEFAULT,status = 'superseded' WHERE id = $1`, [
        id,
      ])
      const superseding = await getById(bySupersedingId)
      if (superseding) {
        const links = new Set([...(superseding.supersedes ?? []), id])
        await pool.query(`UPDATE ${T} SET generation=DEFAULT,supersedes = $1 WHERE id = $2`, [
          JSON.stringify([...links]),
          bySupersedingId,
        ])
      }
    },

    async delete(id) {
      await ready()
      await pool.query(`DELETE FROM ${T} WHERE id = $1`, [id])
    },

    async listCandidates(namespacePrefix) {
      await ready()
      const res = await pool.query(
        `SELECT ${RECORD_COLUMNS} FROM ${T} WHERE status = 'candidate' AND namespace LIKE $1 ORDER BY created_at DESC`,
        [`${namespacePrefix}%`],
      )
      return (res.rows as Record<string, unknown>[]).map(rowToRecord)
    },

    async browse(q = {}) {
      // Before ready(): a malformed query never pays for a connection.
      validateBrowseQuery(q)
      await ready()
      const where: string[] = []
      const params: unknown[] = []
      if (q.namespace) {
        // COLLATE "C" even for equality, because the documented contract is BYTE-exact
        // and a column under a nondeterministic collation equates strings that differ
        // byte-wise. The cost is the default-collation _ns_status_updated composite;
        // what it buys is _ns_c, the index the prefix range below already needs.
        params.push(q.namespace)
        where.push(`namespace COLLATE "C" = $${params.length}`)
      }
      if (q.namespacePrefix) {
        // Byte-exact, case-sensitive prefix as a half-open range — deliberately NOT
        // LIKE, so %/_/\ stay literal. COLLATE "C" on both bounds or the database's
        // own collation orders them differently to SQLite. Sargable on _ns_c, but the
        // same trade SQLite measures: the ORDER BY picks the plan, so a broad prefix
        // gives up _updated_id's ordered scan for a sort and only a selective one wins.
        const upper = namespacePrefixUpperBound(q.namespacePrefix)
        params.push(q.namespacePrefix)
        const lower = params.length
        if (upper === undefined) {
          where.push(`namespace COLLATE "C" >= $${lower}`)
        } else {
          params.push(upper)
          where.push(
            `namespace COLLATE "C" >= $${lower} AND namespace COLLATE "C" < $${params.length}`,
          )
        }
      }
      // `= ANY($n)` over a text[] rather than expanded placeholders: it keeps
      // one bind per filter, and an EMPTY array is already false, which is the
      // contract's "a set of nothing matches nothing" without a special case.
      const statuses = normalizeSetFilter(q.status)
      if (statuses) {
        params.push(statuses)
        where.push(`status = ANY($${params.length}::text[])`)
      }
      const kinds = normalizeSetFilter(q.kind)
      if (kinds) {
        params.push(kinds)
        where.push(`kind = ANY($${params.length}::text[])`)
      }
      if (q.sourceType) {
        params.push(q.sourceType)
        where.push(`source->>'type' = $${params.length}`)
      }
      if (q.since) {
        params.push(q.since)
        where.push(`COALESCE(effective_at, created_at) >= $${params.length}`)
      }
      if (q.until) {
        params.push(q.until)
        where.push(`COALESCE(effective_at, created_at) < $${params.length}`)
      }
      if (q.now) {
        params.push(q.now)
        where.push(`(expires_at IS NULL OR expires_at > $${params.length})`)
      }
      for (const filter of q.filters ?? []) appendPgBrowseFilter(filter, where, params)
      // The COUNT must see the FILTERS ONLY: `total` is the size of the whole matching
      // set, not of what is left after the cursor.
      const filterParamCount = params.length
      const countClause = where.length > 0 ? `WHERE ${where.join(" AND ")}` : ""

      const order = resolveBrowseOrder(q.orderBy)
      // COLLATE "C" only where SQLite's BINARY order would otherwise differ (namespace,
      // id). Timestamps stay uncollated so the (updated_at DESC, id COLLATE "C" ASC)
      // index keeps serving the hot path.
      const orderSql = [
        ...order.map(
          (entry) =>
            `${entry.collateC ? `${entry.column} COLLATE "C"` : entry.column} ${entry.dir === "desc" ? "DESC" : "ASC"}`,
        ),
        'id COLLATE "C" ASC',
      ].join(", ")

      const fingerprint = browseQueryFingerprint(q)
      const rowWhere = [...where]
      if (q.cursor) {
        const payload = decodeBrowseCursor(q.cursor, fingerprint, order)
        rowWhere.push(pgKeysetWhere(order, payload, params))
      }
      const rowsClause = rowWhere.length > 0 ? `WHERE ${rowWhere.join(" AND ")}` : ""

      // A no-op since validateBrowseQuery rejects non-integers, limit < 1 and offset < 0.
      // Kept as a floor because the two backends fail asymmetrically if one ever slips
      // through: sqlite reads a negative LIMIT as unlimited, Postgres throws.
      const limit = Math.max(0, Math.trunc(q.limit ?? BROWSE_DEFAULT_LIMIT))
      const offset = Math.max(0, Math.trunc(q.offset ?? 0))
      const rowsSql = `SELECT ${RECORD_COLUMNS} FROM ${T} ${rowsClause}
           ORDER BY ${orderSql} LIMIT $${params.length + 1} OFFSET $${params.length + 2}`
      const rowsParams = [...params, limit, offset]
      // The protocol's full scan fits in one statement snapshot. Preserve the server's
      // count so the caller can detect a partial result if rows were dropped in transit.
      if (limit === Number.MAX_SAFE_INTEGER && offset === 0 && q.cursor === undefined) {
        const { rows, rowCount } = await pool.query(rowsSql, rowsParams)
        return {
          records: rows.map(rowToRecord),
          total: rowCount ?? rows.length,
          continuation: null,
        }
      }

      // READ COMMITTED takes a fresh snapshot per STATEMENT, which is exactly the skew
      // we are removing — so this pair runs on one client at REPEATABLE READ. READ ONLY
      // makes "no writes here" enforced rather than asserted, and lets Postgres skip
      // assigning a transaction id.
      const client = await pool.connect()
      // Named QueryResult, not ReturnType<typeof client.query>: query's last overload
      // is the callback form, which returns void.
      let rowsRes: QueryResult
      let totalRes: QueryResult
      try {
        await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY")
        rowsRes = await client.query(rowsSql, rowsParams)
        totalRes = await client.query(
          `SELECT COUNT(*)::int AS n FROM ${T} ${countClause}`,
          params.slice(0, filterParamCount),
        )
        await client.query("COMMIT")
      } catch (err) {
        await rollbackQuietly(client)
        throw err
      } finally {
        client.release()
      }
      const records = (rowsRes.rows as Record<string, unknown>[]).map(rowToRecord)
      const last = records.at(-1)
      // Issued whenever the window FILLED, rather than over-fetching `limit + 1` to
      // learn whether a further row exists: a walk over an exact multiple of `limit`
      // therefore ends in one empty window.
      const continuation =
        last && records.length === limit
          ? encodeBrowseCursor(fingerprint, { key: browseCursorKey(last, order), id: last.id })
          : null
      return { records, total: (totalRes.rows[0] as { n: number }).n, continuation }
    },

    async stats(statsOpts = {}) {
      await ready()
      // Byte-exact prefix match — left(), not LIKE, so %/_/\ stay literal. This is
      // NOT browse's half-open range: it cannot seek _ns_c, and no task owns moving it.
      const clause = statsOpts.namespacePrefix ? "WHERE left(namespace, length($1)) = $2" : ""
      const params: unknown[] = statsOpts.namespacePrefix
        ? [statsOpts.namespacePrefix, statsOpts.namespacePrefix]
        : []
      const group = async (expr: string): Promise<Record<string, number>> => {
        const res = await pool.query(
          `SELECT ${expr} AS k, COUNT(*)::int AS n FROM ${T} ${clause} GROUP BY k`,
          params,
        )
        return Object.fromEntries((res.rows as { k: string; n: number }[]).map((r) => [r.k, r.n]))
      }
      const [totalRes, byStatus, byKind, byNamespace, bySourceType] = await Promise.all([
        pool.query(`SELECT COUNT(*)::int AS n FROM ${T} ${clause}`, params),
        group("status"),
        group("kind"),
        group("namespace"),
        group("source->>'type'"),
      ])
      return {
        total: (totalRes.rows[0] as { n: number }).n,
        byStatus,
        byKind,
        byNamespace,
        bySourceType,
      }
    },

    coordinatedPrune: true,
    async prune(pruneOpts) {
      await ready()
      // Byte-exact prefix match — left(), not LIKE, so %/_/\ stay literal. This is
      // NOT browse's half-open range: it cannot seek _ns_c, and no task owns moving it.
      return write(async (client) => {
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [T])
        const expiredBase = `DELETE FROM ${T} WHERE expires_at IS NOT NULL AND expires_at <= $1`
        const scope =
          pruneOpts.namespace !== undefined
            ? " AND namespace = $2"
            : pruneOpts.namespacePrefix
              ? " AND left(namespace,length($2)) = $2"
              : ""
        const params =
          pruneOpts.namespace !== undefined
            ? [pruneOpts.namespace]
            : pruneOpts.namespacePrefix
              ? [pruneOpts.namespacePrefix]
              : []
        const expired = await client.query(expiredBase + scope, [pruneOpts.now, ...params])
        let deletedOverCap = 0
        if (pruneOpts.cap !== undefined) {
          const cap = Math.max(0, Math.trunc(pruneOpts.cap))
          // Rank episodic rows per namespace by event time (newest first, id ASC
          // C-collation tiebreak — the established cross-backend ordering) and
          // delete beyond cap. Status is deliberately ignored: every episodic row
          // counts against the namespace budget.
          const overBase = `DELETE FROM ${T} WHERE id IN (
           SELECT id FROM (
             SELECT id, ROW_NUMBER() OVER (
               PARTITION BY namespace
               ORDER BY COALESCE(effective_at, created_at) DESC, id COLLATE "C" ASC
             ) AS rn
             FROM ${T} WHERE kind = 'episodic'${scope}
           ) ranked WHERE rn > $1
         )`
          const over = await client.query(overBase, [cap, ...params])
          deletedOverCap = over.rowCount ?? 0
        }
        return { deletedExpired: expired.rowCount ?? 0, deletedOverCap }
      })
    },

    async close() {
      if (ownsPool) await pool.end()
    },
  }
  return store
}
