import { createHash } from "node:crypto"
import { expect, it } from "vitest"
import { sqliteMemoryStore } from "../src/index.js"
import { memoryCoordinator } from "../src/reconcile.js"
import { digest } from "../src/revision.js"
import { fact, namespace, now, policy } from "./review-fixture.js"

it("preserves the SHA-256 base64url format of existing revisions and receipt keys", () => {
  for (const fields of [
    [],
    ["approve", "domain", "reviewer", "request-id"],
    ["🌎", "é", "123", ["first", "second"]],
    [{ data: { city: "東京".repeat(100) } }, "policy", undefined],
  ]) {
    expect(digest(...fields)).toBe(
      createHash("sha256").update(JSON.stringify(fields)).digest("base64url"),
    )
  }
})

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

it("rejects a conditional edit that would resolve to another active record without saving a receipt", async () => {
  const store = sqliteMemoryStore({ path: ":memory:" })
  const c = memoryCoordinator(store, policy)
  const candidate = fact("candidate", "red")
  await store.put(candidate)
  await store.put(fact("active", "red", "active"))
  const before = await c.get(namespace, candidate.id)
  await expect(c.propose(candidate, "edit", before.etag)).rejects.toMatchObject({
    status: 409,
    code: "not_candidate",
  })
  expect(await c.get(namespace, candidate.id)).toEqual(before)
  await c.delete(namespace, "active")
  expect(await c.propose(candidate, "edit", before.etag)).toEqual({
    action: "candidate",
    record: candidate,
  })
})

it("retains a candidate vector across metadata edits and invalidates it on changed text", async () => {
  const store = sqliteMemoryStore({ path: ":memory:" })
  const c = memoryCoordinator(store, policy)
  const original = fact("vector", "red")
  const embedding = new Float32Array([1, 0])
  await store.put(original, { embedding, embeddingModel: "test" })
  const nearest = () =>
    store.search({
      namespace,
      query: "unrelated",
      queryEmbedding: embedding,
      embedderId: "test",
      status: "candidate",
    })
  const tagged = { ...original, tags: ["reviewed"] }
  await c.propose(tagged, "tags", (await c.get(namespace, original.id)).etag)
  expect(await nearest()).toEqual([tagged])
  await c.propose(
    { ...tagged, content: "changed" },
    "text",
    (await c.get(namespace, original.id)).etag,
  )
  expect(await nearest()).toEqual([])
})
