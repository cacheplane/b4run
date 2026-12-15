import { type MemoryRecord, sqliteMemoryStore } from "@b4run/memory"
import { createSqliteStore } from "@b4run/sqlite-storage"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import {
  createStoreService,
  type StoreServiceOptions,
} from "../src/lib/dev/protocol/store-service.ts"

const prefix = ["b4", "memory"]
const shared = "workspace=app|route=/notes"
const own = `${shared}|user=a%7Cb%3Dc%25`
const foreign = `${shared}|user=bob`
const principal = { id: "a|b=c%" }
const address = { namespace: [...prefix, own], key: "candidate" }
const now = "2026-10-10T00:00:00.000Z"
function record(id: string, namespace = own): MemoryRecord {
  return {
    id,
    namespace,
    status: "candidate",
    kind: "semantic",
    data: { subject: "tea", predicate: "type", value: ["green", null] },
    source: { type: "human", id: "fixture" },
    content: "tea",
    tags: ["drink"],
    confidence: 0.8,
    createdAt: now,
    updatedAt: now,
    effectiveAt: now,
    expiresAt: "2030-01-01T00:00:00.000Z",
    supersedes: ["old"],
  }
}

let generic: ReturnType<typeof createSqliteStore>
let memory: ReturnType<typeof sqliteMemoryStore>
beforeEach(async () => {
  generic = createSqliteStore({ path: ":memory:" })
  memory = sqliteMemoryStore({ path: ":memory:" })
  await memory.put(record(address.key))
})
afterEach(async () => {
  vi.useRealTimers()
  await generic.close()
})
function service(options: Partial<StoreServiceOptions> = {}) {
  return createStoreService({
    appRoot: "/apps/app",
    principal,
    authenticatedApp: true,
    reviewAll: async () => false,
    resolveScope: ({ principal }) => (principal ? { user: principal.id } : {}),
    scopeRoutes: async (namespace) => (namespace.includes("route=/notes") ? ["/notes"] : []),
    identityKeys: async () => ["subject", "predicate"],
    generic,
    policy: undefined,
    memory: async () => memory,
    ...options,
  })
}

it("keeps generic access separate from memory review-all and honors policy even in open apps", async () => {
  const root = { key: address.key, namespace: [], value: { ok: true } }
  await generic.put(root)
  const owner = service({ reviewAll: async () => true })
  await expect(owner.get({ key: root.key })).rejects.toMatchObject({ code: "not_found" })
  await expect(owner.put(root)).rejects.toMatchObject({ code: "not_found" })
  await expect(owner.delete(root, "*")).rejects.toMatchObject({ code: "not_found" })
  await expect(owner.search({ namespace_prefix: ["generic"] })).rejects.toMatchObject({
    code: "permission_denied",
  })
  expect((await owner.search({})).map((item) => item.namespace)).toEqual([address.namespace])
  const policy = vi.fn(() => false)
  await expect(
    service({ authenticatedApp: false, policy }).get({ key: root.key }),
  ).rejects.toMatchObject({ code: "not_found" })
  expect(policy).toHaveBeenCalledWith({
    operation: "read",
    principal,
    address: { key: root.key, namespace: [] },
  })
  expect((await service({ authenticatedApp: false }).get({ key: root.key })).item).toMatchObject(
    root,
  )
})

it("hides forged, noncanonical and unrelated scopes even from reviewers", async () => {
  const scopes = [
    "workspace=other|route=/notes",
    "workspace=app|route=/other",
    `${shared}|agent=`,
    `${shared}|unknown=value`,
    `${shared}|user=bob|user=alice`,
    "route=/notes|workspace=app",
    `${shared}|user=bad%3d`,
    `${shared}|user=raw=equals`,
  ]
  const reviewer = service({ reviewAll: async () => true })
  for (const [i, scope] of scopes.entries()) {
    const key = String(i)
    await memory.put(record(key, scope))
    await expect(reviewer.get({ namespace: [...prefix, scope], key })).rejects.toMatchObject({
      code: "not_found",
    })
  }
  expect(await reviewer.namespaces({})).toEqual([address.namespace])
  await expect(reviewer.get({ ...address, namespace: [...prefix, shared] })).rejects.toMatchObject({
    code: "not_found",
  })
  await expect(reviewer.get({ ...address, namespace: prefix })).rejects.toMatchObject({
    code: "invalid_argument",
  })
})

it("requires all tenant, user and agent dimensions and limits anonymous callers to shared scopes", async () => {
  const scope = `${shared}|tenant=t|user=a%7Cb%3Dc%25|agent=assistant`
  await memory.put(record("multi", scope))
  await memory.put(record("everyone", shared))
  const query = { namespace_prefix: prefix }
  expect(
    (
      await service({ principal: undefined, resolveScope: () => ({ user: principal.id }) }).search(
        query,
      )
    ).map((item) => item.key),
  ).toEqual(["everyone"])
  expect((await service().search(query)).map((item) => item.key)).toEqual(["everyone", address.key])
  const resolveScope = vi.fn(() => ({ user: principal.id, agent: "assistant", tenant: "t" }))
  expect(await service({ resolveScope }).namespaces({ suffix: [scope] })).toEqual([
    [...prefix, scope],
  ])
  expect(resolveScope).toHaveBeenCalledWith({
    appRoot: "/apps/app",
    principal,
    routePath: "/notes",
  })
})

it("authorizes both sources before global item and namespace windows, including bytewise ties and depth collisions", async () => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date(now))
  const value = { status: "candidate" }
  for (const name of ["hidden", "a", "b4", "z"])
    await generic.put({ namespace: [name, "docs"], key: name, value })
  await memory.put(record("hidden-memory", foreign))
  await memory.put(record("visible", shared))
  const store = service({
    policy: ({ operation }) =>
      operation === "search" || operation === "namespaces"
        ? (item) => item.key !== "hidden"
        : false,
  })
  const query = { filter: value, limit: 2 }
  expect((await store.search(query)).map((item) => item.key)).toEqual(["a", "b4"])
  expect((await store.search({ ...query, offset: 2 })).map((item) => item.key)).toEqual([
    "visible",
    address.key,
  ])
  expect((await store.search({ ...query, offset: 4 })).map((item) => item.key)).toEqual(["z"])
  expect(await store.namespaces({ max_depth: 1, offset: 1, limit: 2 })).toEqual([["b4"], ["z"]])
  expect(await store.namespaces({ max_depth: 0, suffix: [foreign] })).toEqual([])
  expect(await store.namespaces({ max_depth: 0, suffix: [own] })).toEqual([[]])
  expect(
    await store.search({
      namespace_prefix: prefix,
      filter: { data: { value: ["green", null], predicate: "type", subject: "tea" } },
    }),
  ).toHaveLength(2)
  expect(await store.search({ namespace_prefix: prefix, filter: { missing: null } })).toEqual([])
})

it("does not return partial collections when a required backend fails", async () => {
  await generic.put({ namespace: [], key: "doc", value: {} })
  const store = service({
    policy: () => true,
    memory: async () => {
      throw new Error("unavailable")
    },
  })
  await expect(store.search({})).rejects.toThrow()
  await expect(store.namespaces({})).rejects.toThrow()
  await expect(
    service({ memory: undefined }).search({ namespace_prefix: prefix }),
  ).rejects.toMatchObject({ code: "storage_unavailable" })
})

it("returns a public memory projection and reauthorizes before replaying a deduped receipt", async () => {
  const active = { ...record("active"), status: "active" as const }
  await memory.put(active)
  let canReview = true
  const reviewer = service({ principal: { id: "owner" }, reviewAll: async () => canReview })
  const { item, etag } = await reviewer.get(address)
  expect(item).toEqual({ ...address, value: record(address.key), created_at: now, updated_at: now })
  const body = { ...address, if_revision: etag }
  const outcome = await reviewer.approve(body, "once")
  expect(outcome).toMatchObject({
    action: "deduped",
    item: { key: active.id, value: active },
    removed: [address],
    replayed: false,
  })
  expect(await memory.get(address.key)).toBeNull()
  expect(await reviewer.approve(body, "once")).toEqual({ ...outcome, replayed: true })
  await expect(
    reviewer.approve({ ...body, if_revision: '"changed"' }, "once"),
  ).rejects.toMatchObject({ code: "idempotency_conflict" })
  await expect(service().approve(body, "once")).rejects.toMatchObject({ code: "not_found" })
  canReview = false
  await expect(reviewer.approve(body, "once")).rejects.toMatchObject({ code: "not_found" })
})

it("requires an explicit candidate policy, exact revision and unchanged identity and provenance", async () => {
  const reviewer = service({ reviewAll: async () => true })
  const { item, etag } = await reviewer.get(address)
  const request = { ...address, value: { ...item.value, content: "edited" } }
  await expect(reviewer.put(request, etag)).rejects.toMatchObject({ code: "permission_denied" })
  const editor = service({ candidateWrite: () => true })
  await expect(editor.put(request, "*")).rejects.toMatchObject({ code: "precondition_failed" })
  for (const forged of [
    { source: { type: "human", id: "other" } },
    { data: {} },
    { status: "active" },
    { namespace: foreign },
    { embedding: [0] },
  ]) {
    await expect(
      editor.put({ ...request, value: { ...request.value, ...forged } }, etag),
    ).rejects.toMatchObject({ code: "permission_denied" })
  }
  await editor.put(request, etag)
  expect((await editor.get(address)).item.value).toMatchObject({
    content: "edited",
    status: "candidate",
  })
  await expect(editor.approve({ ...address, if_revision: etag })).rejects.toMatchObject({
    code: "item_changed",
  })
  await expect(editor.delete(address, etag)).rejects.toMatchObject({ code: "precondition_failed" })
  const next = await editor.get(address)
  await editor.approve({ ...address, if_revision: next.etag })
  await expect(editor.put(request, (await editor.get(address)).etag)).rejects.toMatchObject({
    code: "permission_denied",
  })
  await editor.delete(address)
  expect(await memory.get(address.key)).toBeNull()
})

it("checks registered routes even on an open app and never opens generic storage for denied access", async () => {
  const load = vi.fn(() => generic)
  const store = service({ authenticatedApp: false, policy: () => false, generic: load })
  const badRoute = "workspace=app|route=/secret"
  await memory.put(record("secret", badRoute))
  await expect(
    store.get({ namespace: [...prefix, badRoute], key: "secret" }),
  ).rejects.toMatchObject({ code: "not_found" })
  await expect(store.put({ key: "doc", namespace: [], value: {} })).rejects.toMatchObject({
    code: "not_found",
  })
  expect((await store.search({})).map((item) => item.key)).toEqual([address.key])
  expect(load).not.toHaveBeenCalled()
})

it("isolates receipts by security domain, fingerprints policy and honors expiry", async () => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date(now))
  const first = service({ receiptRetentionMs: 500 })
  const body = { ...address, if_revision: (await first.get(address)).etag }
  const changed = service({ policyVersion: "v2" })
  await expect(changed.approve(body, "review")).rejects.toMatchObject({ code: "item_changed" })
  expect((await first.approve(body, "review")).replayed).toBe(false)
  await expect(changed.approve(body, "review")).rejects.toMatchObject({
    code: "idempotency_conflict",
  })
  await expect(service({ securityDomain: "other" }).approve(body, "review")).rejects.toMatchObject({
    code: "not_candidate",
  })
  vi.setSystemTime(Date.parse(now) + 501)
  await expect(first.approve(body, "review")).rejects.toMatchObject({ code: "receipt_expired" })
})

it("never edits a candidate that became active during the app policy decision", async () => {
  const review = service()
  const { etag, item } = await review.get(address)
  const editor = service({
    candidateWrite: async () => {
      await review.approve({ ...address, if_revision: etag })
      return true
    },
  })
  await expect(
    editor.put({ ...address, value: { ...item.value, content: "edited" } }, etag),
  ).rejects.toMatchObject({ code: "precondition_failed" })
  expect(await memory.get(address.key)).toMatchObject({ content: "tea", status: "active" })
})

it("does not report an incomplete managed scan as a complete Store page", async () => {
  const truncated = service({
    memory: async () => ({
      ...memory,
      browse: async () => ({ total: 2, records: [record(address.key)], continuation: null }),
    }),
  })
  await expect(truncated.search({})).rejects.toMatchObject({ code: "storage_unavailable" })
  await expect(truncated.namespaces({})).rejects.toMatchObject({ code: "storage_unavailable" })
})
