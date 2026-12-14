import { expect, it } from "vitest"
import { memoryCoordinator, sqliteMemoryStore } from "../src/index.js"
import { fact, namespace, now, policy } from "./review-fixture.js"

it("binds strong validators to address, generation and policy, even at identical times", async () => {
  const store = sqliteMemoryStore({ path: ":memory:" })
  const c = memoryCoordinator(store, policy)
  const candidate = fact("a", "red")
  await store.put(candidate)
  const { etag } = await c.get(namespace, "a")
  expect(etag).toMatch(/^"[^"]+"$/)
  await expect(c.get("other", "a")).rejects.toMatchObject({ status: 404 })
  const changedPolicy = memoryCoordinator(store, { ...policy, policyVersion: "other" })
  await expect(
    changedPolicy.approve({ namespace, key: "a", ifRevision: etag, now }),
  ).rejects.toMatchObject({ code: "item_changed" })
  await c.propose({ ...candidate, content: "edited" }, "edit", etag)
  await expect(c.propose(candidate, "stale", etag)).rejects.toMatchObject({ status: 412 })
  await expect(c.delete(namespace, "a", etag)).rejects.toMatchObject({ status: 412 })
  await c.delete(namespace, "a")
  await store.put(candidate)
  await expect(c.approve({ namespace, key: "a", ifRevision: etag, now })).rejects.toMatchObject({
    status: 409,
    code: "item_changed",
  })
  const fresh = (await c.get(namespace, "a")).etag
  await c.approve({ namespace, key: "a", ifRevision: fresh, now })
  await expect(c.delete(namespace, "a", fresh)).rejects.toMatchObject({ status: 412 })
  await expect(c.approve({ namespace, key: "a", ifRevision: fresh, now })).rejects.toMatchObject({
    code: "not_candidate",
  })
})

it("rejects managed addresses that native text bindings would alias", async () => {
  const store = sqliteMemoryStore({ path: ":memory:" })
  const c = memoryCoordinator(store, policy)
  const original = fact("a\ufffdb", "red")
  await store.put(original)
  await expect(c.delete(namespace, "a\ud800b")).rejects.toMatchObject({ status: 422 })
  await expect(c.propose({ ...original, namespace: "\ud800" }, "one")).rejects.toMatchObject({
    status: 422,
  })
  expect(await store.get(original.id)).toEqual(original)
})
