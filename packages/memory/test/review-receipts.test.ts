import { expect, it } from "vitest"
import { memoryCoordinator, sqliteMemoryStore } from "../src/index.js"
import { fact, namespace, now, policy, reviewer } from "./review-fixture.js"

it("replays the original removed and canonical snapshots before looking up a deleted candidate", async () => {
  const store = sqliteMemoryStore({ path: ":memory:" })
  const c = memoryCoordinator(store, policy)
  const original = fact("canonical", "red", "active")
  await store.put(original)
  await store.put(fact("a", "red"))
  const request = {
    namespace,
    key: "a",
    ifRevision: (await c.get(namespace, "a")).etag,
    receipt: reviewer,
    now: "2026-07-04T00:00:00.000Z",
  }
  const result = await c.approve(request)
  expect(result).toMatchObject({
    action: "deduped",
    item: { key: "canonical", value: original, updated_at: now },
    removed: [{ namespace: ["b4", "memory", namespace], key: "a" }],
    superseded: [],
    replayed: false,
  })
  expect(await store.get("a")).toBeNull()
  await c.delete(namespace, "canonical")
  expect(await c.approve(request)).toEqual({ ...result, replayed: true })
  for (const change of [{ namespace: "other" }, { key: "other" }, { ifRevision: "other" }])
    await expect(c.approve({ ...request, ...change })).rejects.toMatchObject({
      code: "idempotency_conflict",
    })
  await expect(
    c.approve({ ...request, receipt: { ...reviewer, reviewer: "bob" } }),
  ).rejects.toMatchObject({ status: 404 })
  await expect(c.approve({ ...request, now: "2026-07-11T00:00:00.000Z" })).rejects.toMatchObject({
    code: "receipt_expired",
  })
})
