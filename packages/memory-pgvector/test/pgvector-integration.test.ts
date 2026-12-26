import { approveWithReconcile, memoryCoordinator, prepareMemoryBatch } from "@b4run/memory"
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql"
import pg, { Pool } from "pg"
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest"
import { initSchema, pgvectorMemoryStore } from "../src/index.js"

const enabled = process.env.B4_TEST_PGVECTOR === "1"
let container: StartedPostgreSqlContainer
let url: string

function rec(id: string, namespace: string, content: string) {
  return {
    id,
    kind: "semantic" as const,
    namespace,
    content,
    data: {},
    source: { type: "eval" as const, id: "seed" },
    confidence: 1,
    tags: [] as string[],
    status: "active" as const,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  }
}

test("reindex sends one token INSERT per 1024 distinct tokens", async () => {
  const inserts: unknown[][] = []
  const client = {
    async query(sql: string, params: unknown[]) {
      if (sql.startsWith("INSERT INTO public.batch_tokens")) inserts.push(params)
    },
    release() {},
  }
  const pool = { connect: async () => client } as unknown as Pool
  const store = pgvectorMemoryStore({ pool, dimensions: 3, tablePrefix: "batch" })
  const tokens = Array.from({ length: 1024 }, (_, i) => `term${i}`)
  const record = rec("one", "ns", tokens.join(" "))
  await store.put(record)
  expect(inserts).toHaveLength(1)
  expect(inserts[0]).toEqual([record.id, tokens])

  inserts.length = 0
  await store.put({ ...record, tags: ["term0", "extra"] })
  expect(inserts).toEqual([
    [record.id, tokens],
    [record.id, ["extra"]],
  ])

  inserts.length = 0
  await store.put({ ...record, content: "!" })
  expect(inserts).toHaveLength(0)
})

describe.skipIf(!enabled)("pgvector integration", () => {
  beforeAll(async () => {
    container = await new PostgreSqlContainer("pgvector/pgvector:pg16").start()
    url = container.getConnectionUri()
  }, 120_000)

  afterAll(async () => {
    await container?.stop()
  })

  test("a failed second token batch rolls back the record and its keyword index", async () => {
    const pool = new Pool({ connectionString: url })
    const store = pgvectorMemoryStore({ pool, dimensions: 3, tablePrefix: "batch" })
    const terms = Array.from({ length: 1022 }, (_, i) => `term${i}`)
    const original = {
      ...rec("one", "ns", `${terms.join(" ")} NULL null`),
      tags: ["term0", "green"],
      data: { topic: "green leaves" },
    }
    const expected = [...terms, "null", "green", "leaves"].sort()
    async function tokens() {
      const result = await pool.query<{ token: string }>(
        "SELECT token FROM batch_tokens WHERE memory_id = $1",
        [original.id],
      )
      return result.rows.map((row) => row.token).sort()
    }
    try {
      await store.put(original)
      expect(await tokens()).toEqual(expected)
      await pool.query("ALTER TABLE batch_tokens ADD CONSTRAINT injected CHECK (token <> 'fail')")
      await expect(store.put({ ...original, data: { topic: "fail" } })).rejects.toThrow(/injected/)
      expect(await store.get(original.id)).toEqual(original)
      expect(await tokens()).toEqual(expected)

      await store.put(rec(original.id, "ns", "!"))
      expect(await tokens()).toEqual([])
    } finally {
      await pool.end()
    }
  })

  test("survives Postgres terminating an idle pooled connection", async () => {
    // `pg` emits 'error' on the POOL when an IDLE client fails. With no listener,
    // Node treats an EventEmitter 'error' as an uncaught exception and takes the
    // process down. Managed Postgres terminates idle connections routinely
    // (restart, failover, idle_session_timeout), so an unhandled pool error is a
    // production crash — and it is what fails the CI lane after every test passes:
    // stopping the container terminates idle clients with 57P01.
    const store = pgvectorMemoryStore({
      connectionString: url,
      dimensions: 3,
      tablePrefix: "t_idle_kill",
    })
    const uncaught: unknown[] = []
    const onUncaught = (error: unknown) => uncaught.push(error)
    process.on("uncaughtException", onUncaught)
    // Capture the warning too: without this the test would also pass if the pool
    // error never happened at all, which would quietly stop exercising the fix.
    const warnings: string[] = []
    const realWarn = console.warn
    console.warn = (...args: unknown[]) => warnings.push(args.map(String).join(" "))

    try {
      // Round-trips a connection so the pool holds it IDLE.
      await store.put(rec("idle-a", "ns", "hello billing"))

      const admin = new Pool({ connectionString: url })
      try {
        await admin.query(
          "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE pid <> pg_backend_pid() AND datname = current_database()",
        )
      } finally {
        await admin.end()
      }
      // Let the terminated client's 'error' reach the pool.
      await new Promise((resolve) => setTimeout(resolve, 250))

      expect(uncaught).toEqual([])
      // Proves the pool error actually fired and was handled, not that it never came.
      expect(warnings.some((w) => w.includes("pgvector pool client error"))).toBe(true)
      // pg discards the broken client, so the store keeps working on a new one.
      expect((await store.get("idle-a"))?.content).toBe("hello billing")
    } finally {
      console.warn = realWarn
      process.off("uncaughtException", onUncaught)
      await store.close()
    }
  })

  test("rechecks an ask after concurrent approval, serializes conflicting writers and isolates retention", async () => {
    const pool = new Pool({ connectionString: url, max: 2 })
    const store = pgvectorMemoryStore({ pool, dimensions: 3, tablePrefix: "writers" })
    const identityKeys = ["key"]
    const fact = (value: string) => ({
      ...rec(value, "scope", value),
      data: { key: "color", value },
    })
    try {
      const remember = store.remember!
      await remember(fact("red"), { identityKeys })
      await remember({ ...fact("blue"), status: "candidate" }, { identityKeys })
      const seen: string[] = []
      const outcome = await remember(fact("green"), {
        identityKeys,
        operationId: "ask",
        async authorize(previous) {
          seen.push(previous.id)
          if (seen.length === 1)
            await approveWithReconcile(store, "blue", { identityKeys, now: previous.updatedAt })
          return { allowed: true }
        },
        async embed() {
          return { embedding: new Float32Array([1, 0, 0]), embeddingModel: "test" }
        },
      })
      expect(seen).toEqual(["red", "blue"])
      expect(outcome).toMatchObject({ action: "superseded", previousId: "blue" })
      const write = () => remember(fact("red"), { identityKeys, operationId: "back" })
      const [first, retry] = await Promise.all([write(), write()])
      expect(first).toEqual(retry)
      expect(first.id).not.toBe("red")
      expect((await store.browse({ status: "active" })).total).toBe(1)
      const episode = { ...rec("e", "scope", "event"), kind: "episodic" as const }
      await remember(episode, { identityKeys: [] })
      await remember({ ...episode, id: "sibling", namespace: "scope2" }, { identityKeys: [] })
      const commit = await prepareMemoryBatch(store, [episode])
      await store.prune({ namespace: "scope", cap: 0, now: episode.createdAt })
      await expect(
        commit([{ ...episode, id: "summary" }], episode.updatedAt),
      ).rejects.toMatchObject({ code: "item_changed" })
      expect(await store.get("summary")).toBeNull()
      expect(await store.get("sibling")).not.toBeNull()
    } finally {
      await pool.end()
    }
  })

  test("serializes approval against auto add on an initially empty identity", async () => {
    const pool = new Pool({ connectionString: url, max: 2 })
    const store = pgvectorMemoryStore({ pool, dimensions: 3, tablePrefix: "auto_review" })
    const identityKeys = ["key"]
    const queued = {
      ...rec("queued", "ns", "tea"),
      data: { key: "drink", value: "tea" },
      status: "candidate" as const,
    }
    try {
      await store.put(queued)
      await Promise.all([
        approveWithReconcile(store, queued.id, { identityKeys, now: queued.updatedAt }),
        store.remember!(
          { ...rec("auto", "ns", "coffee"), data: { key: "drink", value: "coffee" } },
          { identityKeys },
        ),
      ])
      const active = await store.browse({ status: "active" })
      const history = await store.browse({ status: "superseded" })
      expect(active.total).toBe(1)
      expect(history.total).toBe(1)
      expect(active.records[0]?.supersedes).toEqual([history.records[0]?.id])
    } finally {
      await pool.end()
    }
  })

  test("serializes competing reviews and returns durable canonical snapshots on retry", async () => {
    const pool = new Pool({ connectionString: url })
    const store = pgvectorMemoryStore({ pool, dimensions: 3, tablePrefix: "review" })
    const c = memoryCoordinator(store, {
      identityKeys: ["subject", "predicate"],
      policyVersion: "v1",
    })
    const namespace = "scope%2Fone"
    const now = "2026-10-01T00:00:00Z"
    function candidate(id: string, value: string) {
      return {
        ...rec(id, namespace, value),
        updatedAt: now,
        createdAt: now,
        data: { subject: 1, predicate: "color", value },
        status: "candidate" as const,
      }
    }
    async function request(key: string) {
      return {
        namespace,
        key,
        now,
        ifRevision: (await c.get(namespace, key)).etag,
        receipt: { reviewer: "alice", securityDomain: "team", idempotencyKey: key },
      }
    }
    try {
      await c.propose(candidate("a", "red"), "candidate-a")
      const original = await request("a")
      await c.propose(
        { ...candidate("a", "red"), content: "edited" },
        "edit-a",
        original.ifRevision,
      )
      await expect(c.approve(original)).rejects.toMatchObject({ code: "item_changed" })
      await store.put(candidate("b", "blue"))
      const requests = await Promise.all(["a", "b"].map(request))
      const results = await Promise.all(requests.map((r) => c.approve(r)))
      expect(results.map((r) => r.action).sort()).toEqual(["activated", "superseded"])
      const winner = results.find((r) => r.action === "superseded")
      expect(winner?.superseded[0]?.value.status).toBe("superseded")
      const [active] = await store.search({ namespace })
      expect(active).toEqual(winner?.item.value)
      const key = active?.id ?? ""
      const stale = requests.find((r) => r.key === key)
      await expect(c.delete(namespace, key, stale?.ifRevision)).rejects.toMatchObject({
        status: 412,
      })
      const duplicate = candidate("dup", String(active?.data.value))
      expect(await c.propose(duplicate, "active")).toMatchObject({
        action: "already_active",
        record: active,
      })
      await store.put(duplicate)
      const approval = await request("dup")
      const [first, retry] = await Promise.all([c.approve(approval), c.approve(approval)])
      expect(first.item.value).toEqual(active)
      expect([first.replayed, retry.replayed].sort()).toEqual([false, true])
      expect(await store.get("dup")).toBeNull()
      await c.delete(namespace, key)
      expect(await c.approve(approval)).toEqual({ ...first, replayed: true })
      await expect(c.approve({ ...approval, namespace: "another" })).rejects.toMatchObject({
        code: "idempotency_conflict",
      })
      await expect(c.approve({ ...approval, now: "2026-10-08T00:00:00Z" })).rejects.toMatchObject({
        code: "receipt_expired",
      })
      expect(
        (
          await pool.query(
            "SELECT snapshot FROM review_receipts WHERE expires_at IS NOT NULL AND snapshot IS NOT NULL",
          )
        ).rowCount,
      ).toBe(0)
    } finally {
      await pool.end()
    }
  })

  test("sees identities beyond the old scan cap and rolls back a failed review including its revision", async () => {
    const pool = new Pool({ connectionString: url })
    const store = pgvectorMemoryStore({ pool, dimensions: 3, tablePrefix: "rollback" })
    const c = memoryCoordinator(store, { identityKeys: ["who"], policyVersion: "v1" })
    const namespace = "ns"
    const now = "2026-10-01T00:00:00Z"
    try {
      const previous = { ...rec("z", namespace, "old"), data: { who: 1 } }
      await store.put(previous)
      await pool.query(`INSERT INTO rollback_memories(id,kind,namespace,content,data,source,confidence,tags,status,created_at,updated_at)
 SELECT i::text,kind,namespace,content,'{"who":"1"}',source,confidence,tags,status,created_at,updated_at FROM rollback_memories CROSS JOIN generate_series(1,10001) i WHERE id='z'`)
      await store.put({
        ...rec("a", namespace, "new"),
        data: { who: 1, value: 2 },
        status: "candidate",
      })
      const before = await c.get(namespace, "a")
      const review = {
        namespace,
        key: "a",
        ifRevision: before.etag,
        now,
        receipt: { reviewer: "r", securityDomain: "d", idempotencyKey: "k" },
      }
      await pool.query("ALTER TABLE rollback_receipts ADD CONSTRAINT injected CHECK (false)")
      await expect(c.approve(review)).rejects.toThrow(/injected/)
      expect(await c.get(namespace, "a")).toEqual(before)
      expect(await store.get("z")).toEqual(previous)
      await pool.query("ALTER TABLE rollback_receipts DROP CONSTRAINT injected")
      expect((await c.approve(review)).superseded.map((item) => item.key)).toEqual(["z"])
      await store.put({ ...previous, id: "extra" })
      await store.put({ ...previous, id: "other", status: "candidate" })
      await expect(
        approveWithReconcile(store, "other", { identityKeys: ["who"], now }),
      ).rejects.toMatchObject({ code: "memory_invariant_conflict" })
    } finally {
      await pool.end()
    }
  }, 30000)

  test("initSchema is idempotent (running twice does not error)", async () => {
    const pool = new Pool({ connectionString: url })
    try {
      const c = await pool.connect()
      try {
        const args = {
          prefix: "idem_a",
          schema: "public",
          dimensions: 3,
          m: 16,
          efConstruction: 64,
        }
        await initSchema(c, args)
        await initSchema(c, args)
      } finally {
        c.release()
      }
    } finally {
      await pool.end()
    }
  })

  test("dimension branch on real PG: 1536 vector + 3072 halfvec both init cleanly", async () => {
    const small = pgvectorMemoryStore({
      connectionString: url,
      dimensions: 1536,
      tablePrefix: "dim_small",
    })
    const large = pgvectorMemoryStore({
      connectionString: url,
      dimensions: 3072,
      tablePrefix: "dim_large",
    })
    try {
      await small.put(rec("s", "ns", "small vector row"))
      await large.put(rec("l", "ns", "halfvec row"))
      expect((await small.get("s"))?.id).toBe("s")
      expect((await large.get("l"))?.id).toBe("l")
    } finally {
      await small.close()
      await large.close()
    }
  })

  test("an HNSW index exists on the memories table", async () => {
    const store = pgvectorMemoryStore({
      connectionString: url,
      dimensions: 3,
      tablePrefix: "hnsw_check",
    })
    // Force schema init.
    await store.put(rec("x", "ns", "row"))
    const pool = new Pool({ connectionString: url })
    try {
      const res = await pool.query(
        "SELECT indexname FROM pg_indexes WHERE tablename = $1 AND indexdef LIKE '%hnsw%'",
        ["hnsw_check_memories"],
      )
      expect(res.rows.length).toBeGreaterThan(0)
    } finally {
      await pool.end()
      await store.close()
    }
  })

  test("initSchema creates the browse ordering and C-collated namespace indexes", async () => {
    const prefix = "browse_idx"
    const pool = new Pool({ connectionString: url })
    try {
      const client = await pool.connect()
      try {
        await initSchema(client, {
          prefix,
          schema: "public",
          dimensions: 3,
          m: 16,
          efConstruction: 64,
        })
        const res = await client.query<{ indexname: string; indexdef: string }>(
          "SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename = $1",
          [`${prefix}_memories`],
        )
        const byName = new Map(res.rows.map((r) => [r.indexname, r.indexdef]))
        expect(byName.has(`${prefix}_updated_id`)).toBe(true)
        expect(byName.get(`${prefix}_updated_id`)).toContain("updated_at DESC")
        // Which column carries the collation is the whole point: `id` must be
        // C-collated to match SQLite's BINARY tie-break, `updated_at` must not be
        // or the store's uncollated ORDER BY stops matching this index.
        expect(byName.get(`${prefix}_updated_id`)).toContain('id COLLATE "C"')
        expect(byName.get(`${prefix}_updated_id`)).not.toContain("updated_at COLLATE")
        expect(byName.has(`${prefix}_ns_c`)).toBe(true)
        expect(byName.get(`${prefix}_ns_c`)).toContain('namespace COLLATE "C"')
        // Idempotent: a second init must not throw.
        await initSchema(client, {
          prefix,
          schema: "public",
          dimensions: 3,
          m: 16,
          efConstruction: 64,
        })
      } finally {
        client.release()
      }
    } finally {
      await pool.end()
    }
  })

  test("keyword recall fetches counts for the full filtered corpus in one query after a hit", async () => {
    const pool = new Pool({ connectionString: url })
    const store = pgvectorMemoryStore({
      pool,
      dimensions: 3,
      tablePrefix: "recall_counts",
      recall: { candidatePool: 2 },
    })
    const scope = {
      namespace: "ns",
      kind: "semantic" as const,
      since: "2026-01-01T00:00:00.000Z",
      until: "2026-02-01T00:00:00.000Z",
      now: "2026-01-15T00:00:00.000Z",
    }
    try {
      await store.put(rec("a", "ns", "common"))
      await store.put(rec("b", "ns", "rare"))
      await store.put(rec("c", "ns", "common"))
      await store.put(rec("d", "ns", "!"))
      await store.put(rec("other", "elsewhere", "rare"))
      await store.put({ ...rec("pending", "ns", "rare"), status: "candidate" })
      await store.put({ ...rec("event", "ns", "rare"), kind: "episodic" })
      await store.put({ ...rec("early", "ns", "rare"), effectiveAt: "2025-12-31T00:00:00.000Z" })
      await store.put({ ...rec("late", "ns", "rare"), effectiveAt: scope.until })
      await store.put({ ...rec("expired", "ns", "rare"), expiresAt: scope.now })

      const query = vi.spyOn(pool, "query")
      const hits = await store.search({ ...scope, query: "common rare missing" })
      expect(hits.map((hit) => hit.id)).toEqual(["b", "a"])
      expect(query).toHaveBeenCalledTimes(2)
      // The corpus includes "c" outside the candidate pool and "d" with no indexed tokens.
      await expect(query.mock.results[1]?.value).resolves.toMatchObject({
        rowCount: 3,
        rows: expect.arrayContaining([
          { token: null, n: 4 },
          { token: "common", n: 2 },
          { token: "rare", n: 1 },
        ]),
      })

      query.mockClear()
      expect(await store.search({ ...scope, query: "missing" })).toEqual([])
      expect(query).toHaveBeenCalledTimes(1)
      query.mockClear()
      expect(await store.search({ ...scope, query: "" })).toHaveLength(4)
      expect(query).toHaveBeenCalledTimes(1)
    } finally {
      await pool.end()
    }
  })

  test("hybrid recall uses at most six queries on a keyword hit and five on a miss", async () => {
    // Both pool.query and the checked-out vector transaction reach this pool's clients.
    class RecallClient extends pg.Client {}
    const pool = new Pool({ connectionString: url, Client: RecallClient })
    const store = pgvectorMemoryStore({ pool, dimensions: 3, tablePrefix: "hybrid_budget" })
    const query = vi.spyOn(RecallClient.prototype, "query")
    const scope = {
      namespace: "ns",
      queryEmbedding: new Float32Array([1, 0, 0]),
      embedderId: "test",
      now: "2026-01-15T00:00:00.000Z",
    }
    try {
      await store.put(rec("keyword", "ns", "shipping"))
      await store.put(rec("vector", "ns", "delivery"), {
        embedding: scope.queryEmbedding,
        embeddingModel: scope.embedderId,
      })

      // Four vector transaction calls plus keyword candidates and, only on a hit, counts.
      query.mockClear()
      const hits = await store.search({ ...scope, query: "shipping" })
      expect(hits.map((hit) => hit.id).sort()).toEqual(["keyword", "vector"])
      expect(query).toHaveBeenCalled()
      expect(query.mock.calls.length).toBeLessThanOrEqual(6)

      query.mockClear()
      const vectorOnly = await store.search({ ...scope, query: "missing" })
      expect(vectorOnly.map((hit) => hit.id)).toEqual(["vector"])
      expect(query).toHaveBeenCalled()
      expect(query.mock.calls.length).toBeLessThanOrEqual(5)
    } finally {
      query.mockRestore()
      await pool.end()
    }
  })

  test("halfvec update preserves the stored embedding without recomputing changed content", async () => {
    const store = pgvectorMemoryStore({
      connectionString: url,
      dimensions: 3072,
      tablePrefix: "halfvec_update",
    })
    try {
      // A 3072-dim halfvec embedding; only the first axis is 1 so a matching
      // query vector recalls it via the vector path.
      const embedding = Float32Array.from({ length: 3072 }, (_, i) => (i === 0 ? 1 : 0))
      await store.put(rec("h", "ns", "faster shipping"), {
        embedding,
        embeddingModel: "fake:halfvec",
      })
      // Updating semantic content does not call an embedder. putRecord rewrites
      // the row while getEmbeddingRow preserves the previously supplied vector.
      await store.update("h", {
        content: "quarterly tax filing",
        data: { topic: "tax" },
        confidence: 0.5,
      })
      const out = await store.search({
        namespace: "ns",
        query: "expedite delivery",
        queryEmbedding: embedding,
        embedderId: "fake:halfvec",
        now: "2026-07-05T00:00:00.000Z",
      })
      expect(out.map((r) => r.id)).toContain("h")
      expect(await store.get("h")).toMatchObject({
        content: "quarterly tax filing",
        data: { topic: "tax" },
        confidence: 0.5,
      })
    } finally {
      await store.close()
    }
  })

  test("full scans match counted windows for empty, populated and filtered data", async () => {
    const store = pgvectorMemoryStore({
      connectionString: url,
      dimensions: 3,
      tablePrefix: "browse_full",
    })
    const limit = Number.MAX_SAFE_INTEGER
    try {
      expect(await store.browse({ limit })).toEqual({ records: [], total: 0, continuation: null })
      const low = { ...rec("c", "team", "match"), confidence: 0.5 }
      const high = rec("a", "team", "match")
      for (const record of [low, high, rec("b", "team", "other"), rec("d", "outside", "match")]) {
        await store.put(record)
      }
      expect(await store.browse({ limit })).toEqual(await store.browse({ limit: 10 }))
      const query = {
        namespace: "team",
        filters: [{ field: "content", op: "equals", value: "match" }],
        orderBy: [{ field: "confidence", dir: "asc" }],
      } as const
      const result = await store.browse({ ...query, limit, offset: 0 })
      expect(result).toEqual(await store.browse({ ...query, limit: 10 }))
      expect(result).toEqual({ records: [low, high], total: 2, continuation: null })
    } finally {
      await store.close()
    }
  })

  test("browse reads records and total from one snapshot when a writer commits between them", async () => {
    const prefix = "browse_snapshot"
    const pool = new Pool({ connectionString: url })
    // The store treats an injected pool as someone else's to manage, and pg turns a
    // listener-less pool 'error' into an uncaught exception.
    pool.on("error", () => {})
    const writer = new Pool({ connectionString: url })
    let armed = false
    let committedMidBrowse = 0

    // Wrapping the client is the only way to commit INSIDE the window between
    // browse's two statements: the gap is one event-loop turn wide, so no
    // wall-clock race can be aimed at it. Without the transaction the two
    // statements take a READ COMMITTED snapshot each, and that is exactly the skew
    // under test — a mutant that drops the BEGIN passes every other test here.
    const hooked = new Proxy(pool, {
      get(target, prop) {
        const value = Reflect.get(target, prop)
        // Bound to the real pool, not to the proxy: pg's internals must never see a
        // proxied `this`.
        if (prop !== "connect") return typeof value === "function" ? value.bind(target) : value
        // Unwrapped unless armed, and returned without an extra turn, so the
        // proxy changes nothing about how schema init sees the pool.
        return () =>
          armed
            ? target.connect().then(
                (client) =>
                  new Proxy(client, {
                    get(c, p) {
                      const inner = Reflect.get(c, p)
                      if (p !== "query") return typeof inner === "function" ? inner.bind(c) : inner
                      return async (...args: unknown[]) => {
                        const query = inner as (...a: unknown[]) => Promise<unknown>
                        const result = await query.apply(c, args)
                        const sql = typeof args[0] === "string" ? args[0] : ""
                        // The ordered window is the statement that takes the
                        // snapshot; the COUNT runs after this delete has committed.
                        if (sql.includes("ORDER BY") && sql.includes("OFFSET")) {
                          committedMidBrowse += 1
                          await writer.query(
                            `DELETE FROM public.${prefix}_memories WHERE id = $1`,
                            ["r0"],
                          )
                        }
                        return result
                      }
                    },
                  }),
              )
            : target.connect()
      },
    })
    const store = pgvectorMemoryStore({ pool: hooked, dimensions: 3, tablePrefix: prefix })

    try {
      for (const id of ["r0", "r1", "r2", "r3", "r4"]) await store.put(rec(id, "ns", `row ${id}`))
      armed = true
      const page = await store.browse({ limit: 100 })
      armed = false

      // Positive control: a browse that stopped issuing the ordered statement would
      // satisfy the equality below by never having raced at all.
      expect(committedMidBrowse).toBe(1)
      expect(page.records.length).toBe(page.total)
      expect(page.total).toBe(5)
      // And the delete really did commit, so the agreement above came from the
      // snapshot rather than from nothing having happened.
      expect((await store.browse({ limit: 100 })).total).toBe(4)
    } finally {
      await store.close()
      await pool.end()
      await writer.end()
    }
  })

  test("concurrency: 10 parallel puts + a search all resolve", async () => {
    const store = pgvectorMemoryStore({
      connectionString: url,
      dimensions: 3,
      tablePrefix: "concurrency",
    })
    try {
      await Promise.all(
        Array.from({ length: 10 }, (_, i) => store.put(rec(`p${i}`, "ns", `parallel row ${i}`))),
      )
      const out = await store.search({ namespace: "ns", query: "parallel" })
      expect(out.length).toBeGreaterThan(0)
    } finally {
      await store.close()
    }
  })

  test("never sends a statement to a pooled client that is still running one", async () => {
    // pg@8 queues such a statement with a deprecation warning and pg@9 rejects it.
    // The store used to fire pgvector.registerTypes from the pool's 'connect'
    // event, un-awaited, so every freshly opened connection reached its caller
    // while that lookup was still in flight (#956). Parallel puts on a cold store
    // open several connections at once, which is the shape that surfaced it.
    const proto = pg.Client.prototype as unknown as {
      query: (...args: unknown[]) => unknown
    }
    const original = proto.query
    const inFlight = new WeakMap<object, number>()
    const overlaps: string[] = []
    proto.query = function (this: object, ...args: unknown[]) {
      const busy = inFlight.get(this) ?? 0
      if (busy > 0) overlaps.push(typeof args[0] === "string" ? args[0].slice(0, 60) : "query")
      inFlight.set(this, busy + 1)
      const settle = () => inFlight.set(this, (inFlight.get(this) ?? 1) - 1)
      const result = original.apply(this, args)
      if (result instanceof Promise) result.then(settle, settle)
      else settle()
      return result
    }
    const store = pgvectorMemoryStore({
      connectionString: url,
      dimensions: 3,
      tablePrefix: "overlap",
    })
    try {
      await Promise.all(
        Array.from({ length: 8 }, (_, i) => store.put(rec(`o${i}`, "ns", `overlap row ${i}`))),
      )
      await store.search({ namespace: "ns", query: "overlap" })
      expect(overlaps).toEqual([])
    } finally {
      proto.query = original
      await store.close()
    }
  })
})
