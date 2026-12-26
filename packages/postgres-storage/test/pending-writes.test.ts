import { describe, expect, it, vi } from "vitest"
import { postgresCheckpointer } from "../src/checkpointer.ts"
import { createFencedPool } from "../src/internal/fenced-pool.ts"
import type { SqlClient } from "../src/sql.ts"

const config = { configurable: { thread_id: "thread", checkpoint_ns: "ns", checkpoint_id: "cp" } }
const task = "task"

function recordingSaver(failAt?: number) {
  const events: string[] = []
  const inserts: { sql: string; values: readonly unknown[] }[] = []
  const client: SqlClient = {
    async query(sql) {
      events.push(sql.startsWith("INSERT") ? "INSERT" : sql)
      return { rows: [] }
    },
    release() {
      events.push("release")
    },
  }
  const pool = createFencedPool(
    { connect: async () => client, query: client.query, end: async () => {} },
    {
      active: () => true,
      assertUsable: () => {},
      validate: async () => {},
      async authorize(_client, sql, values = []) {
        inserts.push({ sql, values })
        if (inserts.length === failAt) throw new Error("stale fence")
      },
    },
  )
  return { saver: postgresCheckpointer({ pool, assumeMigrated: true }), events, inserts }
}

describe("postgresCheckpointer pending writes", () => {
  it("shares the fenced identity across every row and preserves indexes across batches", async () => {
    const { saver, events, inserts } = recordingSaver()
    const writes = Array.from({ length: 513 }, (_, i): [string, unknown] => [
      "channel '$5",
      new Uint8Array([0, i, 255]),
    ])
    await saver.putWrites(config, writes, task)
    expect(events).toEqual(["BEGIN", "INSERT", "INSERT", "INSERT", "COMMIT", "release"])
    expect(inserts.map(({ values }) => values.length)).toEqual([1028, 1028, 8])
    let idx = 0
    for (const { sql, values } of inserts) {
      expect(sql).toMatch(/^INSERT INTO public\.b4_writes/)
      expect(values.slice(0, 4)).toEqual(["thread", "ns", "cp", task])
      const rows = []
      for (let p = 4; p < values.length; p += 4) {
        rows.push(`($1, $2, $3, $4, $${p + 1}, $${p + 2}, $${p + 3}, $${p + 4})`)
        expect(values.slice(p, p + 4)).toEqual([idx, writes[idx]?.[0], "bytes", writes[idx]?.[1]])
        idx++
      }
      expect(sql).toContain(`VALUES ${rows.join(", ")}`)
    }
    expect(idx).toBe(writes.length)
  })

  it("bounds payload bytes and sends an oversized value alone", async () => {
    const { saver, inserts } = recordingSaver()
    await saver.putWrites(
      config,
      [
        ["a", "before\0"],
        ["b", new Uint8Array(1024 * 1024 + 1)],
        ["c", new Uint8Array(600_000)],
        ["d", new Uint8Array(500_000)],
        ["e", "after\0"],
      ],
      task,
    )
    expect(inserts.map(({ values }) => values[4])).toEqual([0, 1, 2, 3])
    expect(inserts.at(-1)?.values[8]).toBe(4)
  })

  it("rolls back the whole call if authorization fails on a later batch", async () => {
    const { saver, events } = recordingSaver(2)
    const writes = Array.from({ length: 513 }, (): [string, unknown] => ["channel", 1])
    await expect(saver.putWrites(config, writes, task)).rejects.toThrow("stale fence")
    expect(events).toEqual(["BEGIN", "INSERT", "ROLLBACK", "release"])
  })

  it("serializes before BEGIN and keeps the empty transaction", async () => {
    const { saver, events } = recordingSaver()
    vi.spyOn(saver.serde, "dumpsTyped").mockRejectedValueOnce(new Error("serialization failed"))
    await expect(saver.putWrites(config, [["channel", 1]], task)).rejects.toThrow(
      "serialization failed",
    )
    expect(events).toEqual([])
    await saver.putWrites(config, [], task)
    expect(events).toEqual(["BEGIN", "COMMIT", "release"])
  })
})
