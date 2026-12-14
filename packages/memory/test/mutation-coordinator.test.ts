import { execFile } from "node:child_process"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { promisify } from "node:util"
import { expect, it } from "vitest"
import { approveWithReconcile, memoryCoordinator, sqliteMemoryStore } from "../src/index.js"
import { fact, namespace, now, policy } from "./review-fixture.js"

it("finds stale matches past both scan limits and fails closed on inherited duplicates", async ({
  onTestFinished,
}) => {
  const dir = mkdtempSync(join(tmpdir(), "b4-review-"))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, "m.db")
  const store = sqliteMemoryStore({ path })
  const original = fact("z", "old", "active")
  await store.put(original)
  // Seed the unrelated identities in one statement. Make them all newer
  // than the target so the old newest-first scan cannot see it.
  const db = new DatabaseSync(path)
  try {
    db.exec(`WITH RECURSIVE filler(i) AS (
      VALUES (1) UNION ALL SELECT i+1 FROM filler WHERE i<10001
    )
    INSERT INTO memories(id,kind,namespace,content,data,source,confidence,tags,status,created_at,updated_at)
    SELECT CAST(i AS TEXT),kind,namespace,content,json_object('subject',i),source,confidence,tags,status,created_at,'2026-07-04T00:00:00.000Z'
    FROM memories CROSS JOIN filler WHERE id='z'`)
  } finally {
    db.close()
  }
  await store.put(fact("new", "new"))
  const approved = await approveWithReconcile(store, "new", { ...policy, now })
  expect(approved.superseded).toEqual([{ ...original, status: "superseded" }])
  for (let i = 0; i < 51; i++) await store.put({ ...original, id: `dup${i}` })
  await store.put(fact("next", "third"))
  await expect(approveWithReconcile(store, "next", { ...policy, now })).rejects.toMatchObject({
    status: 409,
    code: "memory_invariant_conflict",
  })
  expect(await store.get("next")).toEqual(fact("next", "third"))
}, 15000)

it("matches custom typed identities within the byte-exact scope and normalizes absent to null", async () => {
  const store = sqliteMemoryStore({ path: ":memory:" })
  for (const [id, who] of [
    ["text", "1"],
    ["number", 1],
    ["bool", true],
  ] as const)
    await store.put({ ...fact(id, id, "active"), data: { who } })
  await store.put({ ...fact("other", "same", "active"), data: { who: 1 }, namespace: "route=/a/b" })
  await store.put({ ...fact("new", "new"), data: { who: 1, missing: null } })
  const result = await approveWithReconcile(store, "new", { identityKeys: ["who", "missing"], now })
  expect(result.superseded.map((r) => r.id)).toEqual(["number"])
})

it("keeps escaped surrogate identities byte-exact", async () => {
  const store = sqliteMemoryStore({ path: ":memory:" })
  const data = { subject: "a\ud800b", predicate: "test" }
  await store.put({ ...fact("old", "old", "active"), data })
  await store.put({ ...fact("new", "new"), data: { ...data, value: "new" } })
  const result = await approveWithReconcile(store, "new", { ...policy, now })
  expect(result.action).toBe("superseded")
})

it("preserves A → B → A history and stable proposal identity without demoting active facts", async () => {
  const store = sqliteMemoryStore({ path: ":memory:" })
  const coordinator = memoryCoordinator(store, policy)
  await store.put(fact("a", "red", "active"))
  expect(await coordinator.propose(fact("a", "red"), "op1")).toMatchObject({
    action: "already_active",
    record: { id: "a", status: "active" },
  })
  await store.put(fact("b", "blue"))
  await approveWithReconcile(store, "b", { ...policy, now })
  const proposal = await coordinator.propose(fact("a", "red"), "op2")
  expect(proposal.record.id).not.toBe("a")
  await approveWithReconcile(store, proposal.record.id, { ...policy, now })
  expect(
    await coordinator.propose({ ...fact("a", "red"), updatedAt: "2026-07-03T00:01:00Z" }, "op2"),
  ).toEqual(proposal)
  expect((await store.get("a"))?.status).toBe("superseded")
  expect((await store.get("b"))?.status).toBe("superseded")
  expect(await store.search({ namespace })).toMatchObject([
    { id: proposal.record.id, supersedes: ["b"] },
  ])
})

it("serializes independent writer processes on the same database", async () => {
  const dir = mkdtempSync(join(tmpdir(), "b4-review-"))
  try {
    const path = join(dir, "m.db")
    const store = sqliteMemoryStore({ path })
    const ids = ["a", "b", "c"]
    for (const id of ids) await store.put(fact(id, id))
    await Promise.all(
      ids.map((id) =>
        promisify(execFile)(process.execPath, [
          "--input-type=module",
          "-e",
          "const {sqliteMemoryStore,approveWithReconcile} = await import(process.argv[1]); await approveWithReconcile(sqliteMemoryStore({path:process.argv[2]}),process.argv[3],JSON.parse(process.argv[4]))",
          new URL("../dist/index.js", import.meta.url).href,
          path,
          id,
          JSON.stringify({ ...policy, now }),
        ]),
      ),
    )
    expect(await store.search({ namespace })).toHaveLength(1)
    expect(await store.search({ namespace, status: "superseded" })).toHaveLength(2)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

it("rolls back both status transitions and revisions when receipt insertion fails", async () => {
  const dir = mkdtempSync(join(tmpdir(), "b4-review-"))
  const path = join(dir, "m.db")
  const store = sqliteMemoryStore({ path })
  const db = new DatabaseSync(path)
  try {
    const c = memoryCoordinator(store, policy)
    await store.put(fact("old", "old", "active"))
    await store.put(fact("new", "new"))
    const before = await c.get(namespace, "new")
    const old = await c.get(namespace, "old")
    db.exec(
      "CREATE TRIGGER fail BEFORE INSERT ON memory_receipts BEGIN SELECT RAISE(ABORT,'injected'); END",
    )
    await expect(
      c.approve({
        namespace,
        key: "new",
        ifRevision: before.etag,
        now,
        receipt: { securityDomain: "test", reviewer: "user", idempotencyKey: "once" },
      }),
    ).rejects.toThrow(/injected/)
    expect(await c.get(namespace, "new")).toEqual(before)
    expect(await c.get(namespace, "old")).toEqual(old)
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

it.each(["episodic", "reflection"] as const)(
  "keeps distinct %s proposals when derived IDs collide",
  async (kind) => {
    const store = sqliteMemoryStore({ path: ":memory:" })
    const c = memoryCoordinator(store, policy)
    const input = { ...fact("same", "value"), kind }
    const first = await c.propose(input, "first")
    const second = await c.propose(input, "second")
    expect(second.record.id).not.toBe(first.record.id)
    expect(await c.propose(input, "second")).toEqual(second)
    await approveWithReconcile(store, first.record.id, { ...policy, now })
    const third = await c.propose(input, "third")
    expect(third.action).toBe("candidate")
    expect(third.record.id).not.toBe(first.record.id)
    expect(await store.search({ namespace, status: "candidate" })).toHaveLength(2)
  },
)
