import type { Pool } from "pg"
import { expect, it } from "vitest"
import { pgvectorMemoryStore } from "../src/index.js"

const limit = Number.MAX_SAFE_INTEGER
const row = {
  id: "r1",
  kind: "semantic",
  namespace: "team",
  content: "hello",
  data: {},
  source: { type: "eval", id: "seed" },
  confidence: 1,
  tags: [],
  status: "active",
  created_at: "2026-01-01T00:00:00.000Z",
  updated_at: "2026-01-01T00:00:00.000Z",
}

// Inject pg results that a normal SELECT cannot produce, including truncated rows.
async function setup(rows: (typeof row)[], rowCount: number | null, total: number) {
  const statements: string[] = []
  async function query(sql: string) {
    statements.push(sql)
    if (sql.startsWith("SELECT COUNT")) return { rows: [{ n: total }] }
    return { rows, rowCount }
  }
  const pool = { query, connect: async () => ({ query, release() {} }) }
  const store = pgvectorMemoryStore({ pool: pool as unknown as Pool, dimensions: 3 })
  await store.get("warmup")
  statements.length = 0
  return { store, statements }
}

it.each([
  { rows: [], rowCount: 0, total: 0 },
  { rows: [row], rowCount: 1, total: 1 },
  { rows: [row], rowCount: null, total: 1 },
  { rows: [row], rowCount: 2, total: 2 },
])(
  "uses one ordered SELECT for a full scan with rowCount $rowCount",
  async ({ rows, rowCount, total }) => {
    const { store, statements } = await setup(rows, rowCount, total)
    const page = await store.browse({ limit })
    expect(page.records).toHaveLength(rows.length)
    expect(page.total).toBe(total)
    expect(page.continuation).toBeNull()
    expect(statements).toEqual([expect.stringContaining("ORDER BY")])
  },
)

it("keeps the separate count for bounded windows, offsets and cursors", async () => {
  const { store, statements } = await setup([row], 1, 2)
  const first = await store.browse({ limit: 1 })
  expect(first.total).toBe(2)
  const cursor = first.continuation
  if (!cursor) throw new Error("Expected a continuation for the filled window")
  for (const page of [{ limit: limit - 1 }, { limit, offset: 1 }, { limit, cursor }]) {
    statements.length = 0
    const result = await store.browse(page)
    expect(result.total).toBe(2)
    expect(result.continuation).toBeNull()
    expect(statements).toEqual([
      "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY",
      expect.stringContaining("ORDER BY"),
      expect.stringContaining("SELECT COUNT"),
      "COMMIT",
    ])
  }
})
