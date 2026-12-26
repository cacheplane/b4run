import { mkdirSync } from "node:fs"
import { dirname } from "node:path"
import type { SQLInputValue } from "node:sqlite"
import { DatabaseSync } from "node:sqlite"
import { identityOf, MemoryMutationError } from "./approval.js"
import {
  browseCursorKey,
  browseQueryFingerprint,
  decodeBrowseCursor,
  encodeBrowseCursor,
} from "./browse-cursor.js"
import { normalizeSetFilter } from "./browse-filter.js"
import { resolveBrowseOrder } from "./browse-order.js"
import { namespacePrefixUpperBound } from "./browse-range.js"
import { BROWSE_DEFAULT_LIMIT, validateBrowseQuery } from "./browse-validate.js"
import { fuseHybrid, rankKeywordCandidates } from "./hybrid.js"
import { createMemoryWriter } from "./runtime-writer.js"
import { DEFAULT_CANDIDATE_POOL, type RecallRankingOptions, type RecallWeights } from "./score.js"
import { appendSqliteBrowseFilter, sqliteKeysetWhere } from "./sqlite-browse-sql.js"
import { tokenize } from "./tokenize.js"
import type {
  MemoryQuery,
  MemoryReceipt,
  MemoryRecord,
  MemoryStore,
  VectorRankingOptions,
} from "./types.js"
import { cosineSimilarity, DEFAULT_VECTOR_K } from "./vector.js"

// ---------------------------------------------------------------------------
// Inline DB helpers (mirrors packages/sqlite-storage/src/internal — not
// re-exported from that package's public API, so we replicate the tiny shim).
// ---------------------------------------------------------------------------

function openDb(path: string): DatabaseSync {
  const isMemory = path === ":memory:"
  if (!isMemory) {
    mkdirSync(dirname(path), { recursive: true })
  }
  const db = new DatabaseSync(path)
  db.exec("PRAGMA busy_timeout=5000")
  if (!isMemory) {
    db.exec("PRAGMA journal_mode = WAL")
  }
  db.exec("PRAGMA foreign_keys = ON")
  db.exec("PRAGMA synchronous = NORMAL")
  return db
}

// Roll back best-effort — a failing ROLLBACK must not mask the original error.
function rollbackQuietly(db: DatabaseSync): void {
  try {
    db.exec("ROLLBACK")
  } catch {
    // Swallow: propagate the root-cause error from the caller's catch instead.
  }
}

interface Migration {
  readonly version: number
  readonly up: string
}

function runMigrations(db: DatabaseSync, migrations: readonly Migration[]): void {
  db.exec("CREATE TABLE IF NOT EXISTS schema_version (version INTEGER PRIMARY KEY)")
  const row = db.prepare("SELECT max(version) AS v FROM schema_version").get() as {
    v: number | null
  }
  const current = row?.v ?? 0
  const sorted = [...migrations].sort((a, b) => a.version - b.version)
  for (const m of sorted) {
    if (m.version <= current) continue
    db.exec("BEGIN IMMEDIATE")
    try {
      if (db.prepare("SELECT 1 FROM schema_version WHERE version=?").get(m.version)) {
        db.exec("COMMIT")
        continue
      }
      db.exec(m.up)
      db.prepare("INSERT INTO schema_version(version) VALUES (?)").run(m.version)
      db.exec("COMMIT")
    } catch (err) {
      rollbackQuietly(db)
      throw err
    }
  }
}

// ---------------------------------------------------------------------------
// Schema
// ---------------------------------------------------------------------------

const MIGRATIONS: Migration[] = [
  {
    version: 1,
    up: `
      CREATE TABLE memories (
        id TEXT PRIMARY KEY, kind TEXT NOT NULL, namespace TEXT NOT NULL,
        content TEXT NOT NULL, data TEXT NOT NULL, source TEXT NOT NULL,
        confidence REAL NOT NULL, tags TEXT NOT NULL, status TEXT NOT NULL,
        supersedes TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
        effective_at TEXT, expires_at TEXT
      );
      CREATE INDEX idx_mem_ns_status_updated ON memories(namespace, status, updated_at DESC);
      CREATE TABLE memory_tokens (
        memory_id TEXT NOT NULL REFERENCES memories(id) ON DELETE CASCADE, token TEXT NOT NULL
      );
      CREATE INDEX idx_memtok_token ON memory_tokens(token);
      CREATE INDEX idx_memtok_mem ON memory_tokens(memory_id);
    `,
  },
  {
    version: 2,
    up: `
      ALTER TABLE memories ADD COLUMN embedding BLOB;
      ALTER TABLE memories ADD COLUMN embedding_model TEXT;
    `,
  },
  {
    // Equality filter for kind-scoped windows; COALESCE(effective_at, created_at)
    // ordering is intentionally unindexed at this scale.
    version: 3,
    up: `
      CREATE INDEX IF NOT EXISTS idx_mem_ns_kind_effective ON memories (namespace, kind, effective_at DESC);
    `,
  },
  {
    // The global browse order — every poll tick's hot path, and the index the keyset
    // guard seeks on. Directions are declared: a plain-ASC composite scanned backward
    // reverses the id tie-break, which would make windows non-deterministic.
    version: 4,
    up: `
      CREATE INDEX IF NOT EXISTS idx_mem_updated_id ON memories (updated_at DESC, id ASC);
    `,
  },
  {
    version: 5,
    up: `
      CREATE INDEX IF NOT EXISTS idx_mem_identity ON memories
        (namespace, json_extract(data,'$.subject'), json_extract(data,'$.predicate'))
        WHERE kind='semantic' AND status='active';
      CREATE TABLE IF NOT EXISTS memory_versions (
        generation INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT UNIQUE NOT NULL REFERENCES memories(id) ON DELETE CASCADE
      );
      INSERT OR IGNORE INTO memory_versions(id) SELECT id FROM memories;
      CREATE TRIGGER IF NOT EXISTS memory_insert_revision AFTER INSERT ON memories BEGIN
        INSERT INTO memory_versions(id) VALUES(NEW.id);
      END;
      CREATE TRIGGER IF NOT EXISTS memory_update_revision AFTER UPDATE ON memories BEGIN
        DELETE FROM memory_versions WHERE id=OLD.id;
        INSERT INTO memory_versions(id) VALUES(NEW.id);
      END;
      CREATE TABLE IF NOT EXISTS memory_receipts (
        key TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, expires_at INTEGER, snapshot TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_memory_receipt_expiry ON memory_receipts(expires_at)
        WHERE snapshot IS NOT NULL AND expires_at IS NOT NULL;
    `,
  },
]

// ---------------------------------------------------------------------------
// Row ↔ record conversion
// ---------------------------------------------------------------------------

// Only the fields consumed by rowToRecord. Fetching a 1,536-dimensional
// embedding would copy another 6 KiB per row into JavaScript.
const RECORD_COLUMNS = `m.id, m.kind, m.namespace, m.content, m.data, m.source, m.confidence,
  m.tags, m.status, m.supersedes, m.created_at, m.updated_at, m.effective_at, m.expires_at`

function rowToRecord(row: Record<string, unknown>): MemoryRecord {
  return {
    id: row.id as string,
    kind: row.kind as MemoryRecord["kind"],
    namespace: row.namespace as string,
    content: row.content as string,
    data: JSON.parse(row.data as string) as Record<string, unknown>,
    source: JSON.parse(row.source as string) as MemoryRecord["source"],
    confidence: row.confidence as number,
    tags: JSON.parse(row.tags as string) as string[],
    status: row.status as MemoryRecord["status"],
    ...(row.supersedes ? { supersedes: JSON.parse(row.supersedes as string) as string[] } : {}),
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
    ...(row.effective_at ? { effectiveAt: row.effective_at as string } : {}),
    ...(row.expires_at ? { expiresAt: row.expires_at as string } : {}),
  }
}

// JavaScript compares UTF-16 code units, which can differ from SQLite's UTF-8 order.
function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function tokensFor(rec: MemoryRecord): string[] {
  const values = Object.values(rec.data).filter((v) => typeof v === "string") as string[]
  return tokenize([rec.content, rec.tags.join(" "), values.join(" ")].join(" "))
}

// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------

export function sqliteMemoryStore(opts: {
  path: string
  /** Recall ranking tuning; all fields defaulted. See score.ts. */
  recall?: RecallRankingOptions
  /** Store-level hybrid tuning; used when a query omits `vector`. All fields defaulted. */
  vector?: VectorRankingOptions
}): MemoryStore {
  const db = openDb(opts.path)
  runMigrations(db, MIGRATIONS)

  function reindex(rec: MemoryRecord): void {
    db.prepare("DELETE FROM memory_tokens WHERE memory_id = ?").run(rec.id)
    const tokens = tokensFor(rec)
    // JSON overhead can outweigh the saved calls for short lists or long tokens.
    // Preserve per-token commits for update(), which runs outside a transaction.
    if (tokens.length < 32 || !db.isTransaction || tokens.some((token) => token.length > 64)) {
      const ins = db.prepare("INSERT INTO memory_tokens(memory_id, token) VALUES (?, ?)")
      for (const token of tokens) ins.run(rec.id, token)
      return
    }

    // tokenize emits ASCII alphanumerics, so each JSON array stays under 34 KiB.
    const batchSize = 512
    const insertBatch = db.prepare(
      "INSERT INTO memory_tokens(memory_id, token) SELECT ?, value FROM json_each(?)",
    )
    for (let i = 0; i < tokens.length; i += batchSize) {
      insertBatch.run(rec.id, JSON.stringify(tokens.slice(i, i + batchSize)))
    }
  }

  function getById(id: string): MemoryRecord | null {
    const row = db.prepare(`SELECT ${RECORD_COLUMNS} FROM memories m WHERE m.id = ?`).get(id)
    return row ? rowToRecord(row) : null
  }

  function getRankedRecords(ids: string[]): MemoryRecord[] {
    const records: MemoryRecord[] = []
    // Bound the parameter count even for a large caller-supplied vectorK.
    const batchSize = 512
    for (let i = 0; i < ids.length; i += batchSize) {
      const batch = ids.slice(i, i + batchSize)
      const placeholders = batch.map(() => "?").join(",")
      const rows = db
        .prepare(`SELECT ${RECORD_COLUMNS} FROM memories m WHERE m.id IN (${placeholders})`)
        .all(...batch)
      // IN has no ordering guarantee. Replay the ranks, skipping any rows that disappeared.
      const byId = new Map(rows.map((row) => [row.id, rowToRecord(row)]))
      for (const id of batch) {
        const record = byId.get(id)
        if (record) records.push(record)
      }
    }
    return records
  }

  function putRecord(
    rec: MemoryRecord,
    embed?: { embedding?: Float32Array; embeddingModel?: string },
  ): void {
    const blob =
      embed?.embedding && embed.embeddingModel
        ? Buffer.from(
            embed.embedding.buffer.slice(
              embed.embedding.byteOffset,
              embed.embedding.byteOffset + embed.embedding.byteLength,
            ),
          )
        : null
    const model = embed?.embedding && embed.embeddingModel ? embed.embeddingModel : null
    db.prepare(
      `INSERT OR REPLACE INTO memories
       (id,kind,namespace,content,data,source,confidence,tags,status,supersedes,created_at,updated_at,effective_at,expires_at,embedding,embedding_model)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(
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
      blob,
      model,
    )
    reindex(rec)
  }

  // Re-read a row's persisted embedding so update() does not drop it (putRecord
  // rewrites the full row; without this the embedding columns would go null).
  function getEmbeddingRow(id: string): { embedding?: Float32Array; embeddingModel?: string } {
    const row = db
      .prepare("SELECT embedding, embedding_model FROM memories WHERE id = ?")
      .get(id) as { embedding?: Uint8Array; embedding_model?: string } | undefined
    if (row?.embedding && row.embedding_model) {
      return {
        embedding: new Float32Array(
          row.embedding.buffer.slice(
            row.embedding.byteOffset,
            row.embedding.byteOffset + row.embedding.byteLength,
          ),
        ),
        embeddingModel: row.embedding_model,
      }
    }
    return {}
  }

  // Keyword-ranked list: candidate pool → live corpus stats → scoreMemory →
  // stable sort (score DESC, updated_at DESC, id ASC). Returns the FULL sorted
  // list (caller pages + tag-filters). `weightsOverride` lets the hybrid path
  // rank by relevance ONLY; when absent the default recall weights apply — this
  // is the exact behavior the shipped smarter-recall path exercises.
  function rankKeyword(
    q: MemoryQuery,
    baseSql: string,
    baseParams: SQLInputValue[],
    terms: string[],
    weightsOverride?: RecallWeights,
  ): MemoryRecord[] {
    const rawPool = opts.recall?.candidatePool
    const pool =
      typeof rawPool === "number" && Number.isFinite(rawPool) && rawPool > 0
        ? Math.floor(rawPool)
        : DEFAULT_CANDIDATE_POOL
    const placeholders = terms.map(() => "?").join(",")

    // 1) Candidate pool: rows matching ≥1 query token, newest first (pool
    //    truncation by recency is deterministic).
    const candidateRows = db
      .prepare(
        `SELECT ${RECORD_COLUMNS} FROM memories m WHERE ${baseSql}
         AND m.id IN (SELECT memory_id FROM memory_tokens WHERE token IN (${placeholders}))
         ORDER BY m.updated_at DESC, m.id ASC LIMIT ?`,
      )
      .all(...baseParams, ...terms, pool) as Record<string, unknown>[]
    const candidates = candidateRows.map(rowToRecord)
    if (candidates.length === 0) return []

    // 2) Corpus stats, computed live (nothing cached → nothing to go stale).
    const corpusSize = (
      db.prepare(`SELECT COUNT(*) AS n FROM memories m WHERE ${baseSql}`).get(...baseParams) as {
        n: number
      }
    ).n
    const dfRows = db
      .prepare(
        `SELECT t.token AS token, COUNT(DISTINCT t.memory_id) AS df
         FROM memory_tokens t JOIN memories m ON m.id = t.memory_id
         WHERE ${baseSql} AND t.token IN (${placeholders}) GROUP BY t.token`,
      )
      .all(...baseParams, ...terms) as { token: string; df: number }[]
    const dfByToken = new Map(dfRows.map((r) => [r.token, r.df]))

    // 3) Score + sort via the shared pure ranking core. Candidate token sets are
    //    recomputed via the same `tokenize` reindex() uses, so they are
    //    guaranteed consistent with the table.
    const options: RecallRankingOptions | undefined =
      weightsOverride || opts.recall
        ? { ...opts.recall, ...(weightsOverride ? { weights: weightsOverride } : {}) }
        : undefined
    return rankKeywordCandidates(candidates, dfByToken, corpusSize, terms, q.now, options, tokenize)
  }

  // Page (limit) then tag post-filter — today's ranked-path semantics, unchanged.
  function pageAndTagFilter(
    records: MemoryRecord[],
    limit: number,
    q: MemoryQuery,
  ): MemoryRecord[] {
    let out = records.slice(0, limit)
    if (q.tags && q.tags.length > 0) {
      const want = new Set(q.tags)
      out = out.filter((r) => r.tags.some((t) => want.has(t)))
    }
    return out
  }

  // Use the indexed default identity for string facts. Custom keys and other
  // JSON types use the same index's namespace prefix, then typed comparison.
  function activeMatches(namespace: string, record: MemoryRecord, keys: readonly string[]) {
    const { subject, predicate } = record.data
    const fast =
      keys.includes("subject") &&
      keys.includes("predicate") &&
      typeof subject === "string" &&
      typeof predicate === "string" &&
      !/[\uD800-\uDFFF]/u.test(subject) &&
      !/[\uD800-\uDFFF]/u.test(predicate)
    const query = `SELECT id,data FROM memories WHERE namespace=? AND kind='semantic' AND status='active'`
    const rows = fast
      ? db
          .prepare(
            query + " AND json_extract(data,'$.subject')=? AND json_extract(data,'$.predicate')=?",
          )
          .iterate(namespace, subject, predicate)
      : db.prepare(query).iterate(namespace)
    const identity = identityOf(record.data, keys)
    const matches: MemoryRecord[] = []
    for (const row of rows) {
      if (identityOf(JSON.parse(row.data as string), keys) !== identity) continue
      const match = getById(row.id as string)
      if (match) matches.push(match)
    }
    return matches
  }

  function write<T>(fn: () => T): T {
    try {
      db.exec("BEGIN IMMEDIATE")
      try {
        const value = fn()
        db.exec("COMMIT")
        return value
      } catch (error) {
        rollbackQuietly(db)
        throw error
      }
    } catch (error) {
      if (
        error &&
        typeof error === "object" &&
        "errcode" in error &&
        (error.errcode === 5 || error.errcode === 6)
      )
        throw new MemoryMutationError(503, "storage_unavailable", "Memory database busy")
      throw error
    }
  }

  const store: MemoryStore = {
    remember: (record, options) => createMemoryWriter(store)(record, options),
    async transact(request) {
      return write(() => {
        const { id, namespace, identity, receiptKey, nowMs } = request
        const saved = receiptKey
          ? (db
              .prepare(
                "SELECT fingerprint,expires_at AS expiresAt,snapshot FROM memory_receipts WHERE key=?",
              )
              .get(receiptKey) as unknown as MemoryReceipt | undefined)
          : undefined
        const locked = new Map<string, { record: MemoryRecord; generation: string }>()
        const read = db.prepare(
          `SELECT ${RECORD_COLUMNS}, CAST(v.generation AS TEXT) AS generation
           FROM memories m JOIN memory_versions v USING(id) WHERE m.id=?`,
        )
        function lock(key: string) {
          if (locked.has(key)) return
          const row = read.get(key)
          if (row) locked.set(key, { record: rowToRecord(row), generation: String(row.generation) })
        }
        lock(id)
        for (const key of request.relatedIds ?? []) lock(key)
        const current = locked.get(id) ?? null
        const probe = identity?.proposal ?? current?.record
        const matches =
          (!saved || request.resume) &&
          identity &&
          probe?.namespace === namespace &&
          probe.kind === "semantic"
            ? activeMatches(namespace, probe, identity.keys)
            : []
        for (const match of matches) lock(match.id)
        const change = request.decide(current, matches, saved ?? null, identity?.proposal, locked)
        for (const item of change.writes ?? []) {
          const previous = locked.get(item.record.id)?.record
          putRecord(
            item.record,
            item.embedding ??
              (previous?.content === item.record.content
                ? getEmbeddingRow(item.record.id)
                : undefined),
          )
        }
        if (change.candidate) putRecord(change.candidate)
        if (change.remove !== undefined)
          db.prepare("DELETE FROM memories WHERE id=?").run(change.remove)
        for (const record of change.transitions ?? []) {
          db.prepare(
            "UPDATE memories SET status=?, supersedes=?, updated_at=?,expires_at=? WHERE id=?",
          ).run(
            record.status,
            record.supersedes ? JSON.stringify(record.supersedes) : null,
            record.updatedAt,
            record.expiresAt ?? null,
            record.id,
          )
        }
        if (nowMs !== undefined)
          db.prepare(
            "UPDATE memory_receipts SET snapshot=NULL WHERE expires_at<=? AND snapshot IS NOT NULL",
          ).run(nowMs)
        if (change.receipt && receiptKey) {
          const { fingerprint, expiresAt, snapshot } = change.receipt
          db.prepare(
            "INSERT OR REPLACE INTO memory_receipts(key,fingerprint,expires_at,snapshot) VALUES(?,?,?,?)",
          ).run(receiptKey, fingerprint, expiresAt, snapshot)
        }
        return change.result
      })
    },
    async put(rec, opts) {
      write(() => putRecord(rec, opts))
    },
    async get(id) {
      return getById(id)
    },
    async search(q: MemoryQuery) {
      const status = q.status ?? "active"
      const limit = q.limit ?? 8
      const terms = q.query ? tokenize(q.query) : []

      // Shared base filter (namespace + status [+ kind] [+ time window]
      // [+ expiry]) — the "corpus". Every search path (query-less, ranked,
      // hybrid) AND the ranked path's df/N corpus stats interpolate this same
      // clause, so window/expiry filtering and IDF stats stay coherent.
      let baseSql = `m.namespace = ? AND m.status = ?`
      const baseParams: SQLInputValue[] = [q.namespace, status]
      if (q.kind) {
        baseSql += ` AND m.kind = ?`
        baseParams.push(q.kind)
      }
      if (q.since) {
        baseSql += ` AND COALESCE(m.effective_at, m.created_at) >= ?`
        baseParams.push(q.since)
      }
      if (q.until) {
        baseSql += ` AND COALESCE(m.effective_at, m.created_at) < ?`
        baseParams.push(q.until)
      }
      if (q.now) {
        baseSql += ` AND (m.expires_at IS NULL OR m.expires_at > ?)`
        baseParams.push(q.now)
      }

      if (terms.length === 0) {
        // Query-less path: unwindowed keeps EXACTLY the pre-ranking recency
        // behavior (index fragment, listCandidates-adjacent consumers depend
        // on pure recency order). A since/until window switches to event-time
        // order — windowed queries are about "what happened then".
        const order =
          q.since || q.until
            ? "COALESCE(m.effective_at, m.created_at) DESC, m.id ASC"
            : "m.updated_at DESC, m.id ASC"
        const rows = db
          .prepare(
            `SELECT ${RECORD_COLUMNS} FROM memories m WHERE ${baseSql} ORDER BY ${order} LIMIT ?`,
          )
          .all(...baseParams, limit) as Record<string, unknown>[]
        let records = rows.map(rowToRecord)
        if (q.tags && q.tags.length > 0) {
          const want = new Set(q.tags)
          records = records.filter((r) => r.tags.some((t) => want.has(t)))
        }
        return records
      }

      // Hybrid path — active only when the caller supplies a query embedding.
      // Keyword ∪ vector-nearest, RRF-fused, then a bounded recency/confidence
      // multiplier. See docs/superpowers/specs/2026-07-06-vector-recall-design.md.
      if (q.queryEmbedding && q.embedderId) {
        const v = q.vector ?? opts.vector ?? {}
        const vectorK =
          typeof v.vectorK === "number" && Number.isFinite(v.vectorK) && v.vectorK > 0
            ? Math.floor(v.vectorK)
            : DEFAULT_VECTOR_K

        // Keyword-ranked records: reuse the ranked pool, ordered by relevance ONLY.
        const kwRecords = rankKeyword(q, baseSql, baseParams, terms, {
          relevance: 1,
          recency: 0,
          confidence: 0,
        })

        // Vector-ranked records: brute-force cosine over rows with a matching
        // embedder tag and a non-null embedding, cosine-sorted then sliced to K.
        const vecRows = db
          .prepare(
            `SELECT m.id AS id, m.embedding AS embedding FROM memories m
             WHERE ${baseSql} AND m.embedding_model = ? AND m.embedding IS NOT NULL`,
          )
          .all(...baseParams, q.embedderId) as { id: string; embedding: Uint8Array }[]
        const queryEmbedding = q.queryEmbedding
        const vectorIds = vecRows
          .map((r) => {
            const emb = new Float32Array(
              r.embedding.buffer.slice(
                r.embedding.byteOffset,
                r.embedding.byteOffset + r.embedding.byteLength,
              ),
            )
            return { id: r.id, sim: cosineSimilarity(queryEmbedding, emb) }
          })
          .sort((a, b) => b.sim - a.sim || cmp(a.id, b.id))
          .slice(0, vectorK)
          .map((r) => r.id)
        const vectorRanked = getRankedRecords(vectorIds)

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
          q,
        )
      }

      // Ranked path — see docs/superpowers/specs/2026-07-05-smarter-recall-design.md.
      return pageAndTagFilter(rankKeyword(q, baseSql, baseParams, terms), limit, q)
    },
    async update(id, patch) {
      const current = getById(id)
      if (!current) throw new Error(`memory not found: ${id}`)
      putRecord({ ...current, ...patch, id }, getEmbeddingRow(id))
    },
    async supersede(id, bySupersedingId) {
      if (!getById(id)) throw new Error(`memory not found: ${id}`)
      db.prepare("UPDATE memories SET status = 'superseded' WHERE id = ?").run(id)
      const superseding = getById(bySupersedingId)
      if (superseding) {
        const links = new Set([...(superseding.supersedes ?? []), id])
        db.prepare("UPDATE memories SET supersedes = ? WHERE id = ?").run(
          JSON.stringify([...links]),
          bySupersedingId,
        )
      }
    },
    async delete(id) {
      db.prepare("DELETE FROM memories WHERE id = ?").run(id)
    },
    async listCandidates(namespacePrefix) {
      const rows = db
        .prepare(
          `SELECT ${RECORD_COLUMNS} FROM memories m
           WHERE m.status = 'candidate' AND m.namespace LIKE ? ORDER BY m.created_at DESC`,
        )
        .all(`${namespacePrefix}%`) as Record<string, unknown>[]
      return rows.map(rowToRecord)
    },
    async browse(q = {}) {
      // Defence in depth: whatever the caller checked, a store that accepts nonsense
      // returns an empty page that looks like an answer.
      validateBrowseQuery(q)
      const where: string[] = []
      const params: SQLInputValue[] = []
      if (q.namespace) {
        where.push("namespace = ?")
        params.push(q.namespace)
      }
      if (q.namespacePrefix) {
        // Byte-exact, case-sensitive prefix as a half-open range — deliberately NOT
        // LIKE, so %/_/\ stay literal. Sargable, but the ORDER BY picks the plan, so
        // it is a trade: at 100k a selective prefix seeks (6.5 -> 0.13 ms) while a
        // BROAD one gives up idx_mem_updated_id's ordered early exit for a temp
        // B-tree sort (0.05 -> 41 ms). The COUNT(*) below seeks either way.
        const upper = namespacePrefixUpperBound(q.namespacePrefix)
        where.push(upper === undefined ? "namespace >= ?" : "namespace >= ? AND namespace < ?")
        params.push(q.namespacePrefix)
        if (upper !== undefined) params.push(upper)
      }
      // A set becomes IN (?,?,…); an EMPTY set becomes a clause that matches
      // nothing, which is the contract — not an absent filter.
      const statuses = normalizeSetFilter(q.status)
      if (statuses) {
        where.push(statuses.length > 0 ? `status IN (${statuses.map(() => "?").join(",")})` : "0")
        params.push(...statuses)
      }
      const kinds = normalizeSetFilter(q.kind)
      if (kinds) {
        where.push(kinds.length > 0 ? `kind IN (${kinds.map(() => "?").join(",")})` : "0")
        params.push(...kinds)
      }
      if (q.sourceType) {
        where.push("json_extract(source, '$.type') = ?")
        params.push(q.sourceType)
      }
      if (q.since) {
        where.push("COALESCE(effective_at, created_at) >= ?")
        params.push(q.since)
      }
      if (q.until) {
        where.push("COALESCE(effective_at, created_at) < ?")
        params.push(q.until)
      }
      if (q.now) {
        where.push("(expires_at IS NULL OR expires_at > ?)")
        params.push(q.now)
      }
      for (const filter of q.filters ?? []) appendSqliteBrowseFilter(filter, where, params)
      // The COUNT must see the FILTERS ONLY: `total` is the size of the whole matching
      // set, not of what is left after the cursor.
      const filterParamCount = params.length
      const countClause = where.length > 0 ? `WHERE ${where.join(" AND ")}` : ""

      const order = resolveBrowseOrder(q.orderBy)
      // Every order terminates with `id ASC` so the total order is deterministic and
      // a keyset window can never skip or repeat a row.
      const orderSql = [
        ...order.map((entry) => `${entry.column} ${entry.dir === "desc" ? "DESC" : "ASC"}`),
        "id ASC",
      ].join(", ")

      const fingerprint = browseQueryFingerprint(q)
      const rowWhere = [...where]
      if (q.cursor) {
        const payload = decodeBrowseCursor(q.cursor, fingerprint, order)
        rowWhere.push(sqliteKeysetWhere(order, payload, params))
      }
      const rowsClause = rowWhere.length > 0 ? `WHERE ${rowWhere.join(" AND ")}` : ""

      // A no-op since validateBrowseQuery rejects non-integers, limit < 1 and offset < 0.
      // Kept as a floor because the two backends fail asymmetrically if one ever slips
      // through: sqlite reads a negative LIMIT as unlimited, Postgres throws.
      const limit = Math.max(0, Math.trunc(q.limit ?? BROWSE_DEFAULT_LIMIT))
      const offset = Math.max(0, Math.trunc(q.offset ?? 0))
      // One read snapshot across both statements, so `records` and `total` can never
      // describe different versions of the table. The writer this defends against is
      // always on ANOTHER connection — a second process against the same file — because
      // these two statements are synchronous: no caller on this thread can run
      // between them.
      // COUNT(*) OVER () would collapse the pair to one statement and was measured on
      // sqlite and rejected: the window aggregate materializes the entire filtered set
      // (439 ms vs 5.3 ms at 1M rows) and destroys the lazy top-k path for the rows.
      let rows: Record<string, unknown>[]
      let total: number
      // BEGIN sits outside the try: if it fails because a transaction is already open
      // on this long-lived handle, the catch below would send its ROLLBACK into the
      // CALLER's transaction and silently discard their uncommitted work.
      db.exec("BEGIN DEFERRED")
      try {
        rows = db
          .prepare(
            `SELECT ${RECORD_COLUMNS} FROM memories m ${rowsClause}
             ORDER BY ${orderSql} LIMIT ? OFFSET ?`,
          )
          .all(...params, limit, offset) as Record<string, unknown>[]
        total = (
          db
            .prepare(`SELECT COUNT(*) AS n FROM memories ${countClause}`)
            .get(...params.slice(0, filterParamCount)) as { n: number }
        ).n
        db.exec("COMMIT")
      } catch (err) {
        rollbackQuietly(db)
        throw err
      }
      const records = rows.map(rowToRecord)
      const last = records.at(-1)
      // Issued whenever the window FILLED, rather than over-fetching `limit + 1` to
      // learn whether a further row exists: a walk over an exact multiple of `limit`
      // therefore ends in one empty window.
      const continuation =
        last && records.length === limit
          ? encodeBrowseCursor(fingerprint, { key: browseCursorKey(last, order), id: last.id })
          : null
      return { records, total, continuation }
    },
    async stats(opts = {}) {
      // Byte-exact prefix match — substr(), not LIKE, so %/_/\ stay literal. This is
      // NOT browse's half-open range: it cannot seek, and no task owns moving it.
      const clause = opts.namespacePrefix ? "WHERE substr(namespace, 1, length(?)) = ?" : ""
      const params: SQLInputValue[] = opts.namespacePrefix
        ? [opts.namespacePrefix, opts.namespacePrefix]
        : []
      const group = (expr: string): Record<string, number> =>
        Object.fromEntries(
          (
            db
              .prepare(`SELECT ${expr} AS k, COUNT(*) AS n FROM memories ${clause} GROUP BY k`)
              .all(...params) as { k: string; n: number }[]
          ).map((r) => [r.k, r.n]),
        )
      const total = (
        db.prepare(`SELECT COUNT(*) AS n FROM memories ${clause}`).get(...params) as { n: number }
      ).n
      return {
        total,
        byStatus: group("status"),
        byKind: group("kind"),
        byNamespace: group("namespace"),
        bySourceType: group("json_extract(source, '$.type')"),
      }
    },
    coordinatedPrune: true,
    async prune(opts) {
      return write(() => {
        // Byte-exact prefix match — substr(), not LIKE, so %/_/\ stay literal. This is
        // NOT browse's half-open range: it cannot seek, and no task owns moving it.
        const scope =
          opts.namespace !== undefined
            ? " AND namespace = ?"
            : opts.namespacePrefix
              ? " AND substr(namespace, 1, length(?)) = ?"
              : ""
        const prefixParams: SQLInputValue[] =
          opts.namespace !== undefined
            ? [opts.namespace]
            : opts.namespacePrefix
              ? [opts.namespacePrefix, opts.namespacePrefix]
              : []
        const expiredSql =
          "DELETE FROM memories WHERE expires_at IS NOT NULL AND expires_at <= ?" + scope
        const expired = db.prepare(expiredSql).run(opts.now, ...prefixParams)
        let deletedOverCap = 0
        if (opts.cap !== undefined) {
          const cap = Math.max(0, Math.trunc(opts.cap))
          // Rank episodic rows per namespace by event time (newest first, id ASC
          // tiebreak — the established cross-backend ordering) and delete beyond cap.
          const overSql = `DELETE FROM memories WHERE id IN (
               SELECT id FROM (
                 SELECT id, ROW_NUMBER() OVER (
                   PARTITION BY namespace
                   ORDER BY COALESCE(effective_at, created_at) DESC, id ASC
                 ) AS rn
                 FROM memories
                 WHERE kind = 'episodic' ${scope}
               ) WHERE rn > ?
             )`
          const over = db.prepare(overSql).run(...prefixParams, cap)
          deletedOverCap = Number(over.changes)
        }
        return { deletedExpired: Number(expired.changes), deletedOverCap }
      })
    },
  }
  return store
}
