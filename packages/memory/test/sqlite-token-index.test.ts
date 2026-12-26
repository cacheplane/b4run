import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync, StatementSync } from "node:sqlite"
import { describe, expect, it, onTestFinished, vi } from "vitest"
import { sqliteMemoryStore } from "../src/sqlite-store.js"
import { fact, namespace } from "./review-fixture.js"

function terms(count: number) {
  return Array.from({ length: count }, (_, i) => `term${i}`)
}

function openStore() {
  const dir = mkdtempSync(join(tmpdir(), "b4-tokens-"))
  const path = join(dir, "store.sqlite")
  const store = sqliteMemoryStore({ path })
  const db = new DatabaseSync(path)
  onTestFinished(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })

  return { store, db }
}

const record = { ...fact("one", "", "active"), data: {} }

describe("SQLite keyword indexing", () => {
  it.each([
    { operation: "put", count: 31, width: 8, inserts: 31 },
    { operation: "put", count: 32, width: 64, inserts: 1 },
    { operation: "put", count: 32, width: 65, inserts: 32 },
    { operation: "put", count: 513, width: 8, inserts: 2 },
    { operation: "update", count: 32, width: 8, inserts: 32 },
  ])(
    "$operation indexes $count distinct tokens (last length $width) in $inserts statements",
    async ({ operation, count, width, inserts }) => {
      const store = sqliteMemoryStore({ path: ":memory:" })
      if (operation === "update") await store.put(record)
      const last = "a".repeat(width)
      const content = [...terms(count - 1), last, "TERM0"].join(" ")
      const run = vi.spyOn(StatementSync.prototype, "run")
      try {
        if (operation === "update") await store.update(record.id, { content })
        else await store.put({ ...record, content })
        const writes = run.mock.contexts.filter(
          (stmt) =>
            stmt instanceof StatementSync && stmt.sourceSQL.startsWith("INSERT INTO memory_tokens"),
        )
        expect(writes).toHaveLength(inserts)
      } finally {
        run.mockRestore()
      }
      expect(await store.search({ namespace, query: last })).toHaveLength(1)
    },
  )

  it("indexes distinct text across fields and clears it on a tokenless replacement", async () => {
    const { store, db } = openStore()
    const content = [...terms(511), "00042"]
    await store.put({
      ...record,
      content: content.join(" "),
      tags: ["TERM0", "1e99"],
      data: { label: "00042 9007199254740993", ignored: 123 },
    })
    const rows = db.prepare("SELECT token FROM memory_tokens WHERE memory_id=? ORDER BY token")
    expect(rows.all(record.id).map((row) => row.token)).toEqual(
      [...content, "1e99", "9007199254740993"].sort(),
    )
    await store.put({ ...record, content: "a ! ?" })
    expect(rows.all(record.id)).toEqual([])
  })

  it("rolls back the record and earlier batch when a later insert fails", async () => {
    const { store, db } = openStore()
    const original = { ...record, content: "original" }
    await store.put(original)
    db.exec(`CREATE TRIGGER reject_term BEFORE INSERT ON memory_tokens
      WHEN NEW.token='term512' BEGIN SELECT RAISE(ABORT, 'rejected token'); END`)
    await expect(store.put({ ...record, content: terms(513).join(" ") })).rejects.toThrow(
      "rejected token",
    )
    expect(await store.get(record.id)).toEqual(original)
    expect(db.prepare("SELECT token FROM memory_tokens").all()).toEqual([{ token: "original" }])
  })
})
