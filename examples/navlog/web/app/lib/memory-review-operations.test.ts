// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest"
import { createMemoryReview, listCandidates } from "./memory-review-operations"

const card = {
  id: "a/b",
  namespace: "workspace=a%7Cb|route=/navlog",
  content: "UTC",
  status: "candidate" as const,
  tags: ["tz"],
  createdAt: "a",
  updatedAt: "b",
}
const address = { namespace: ["b4", "memory", card.namespace], key: card.id }
const item = { ...address, value: card, created_at: "a", updated_at: "b" }
const read = () => Response.json(item, { headers: { etag: '"tag"' } })
const send = vi.fn<typeof fetch>()
const review = (scope = "owner", receiptRetentionMs = 1000) =>
  createMemoryReview({ scope, receiptRetentionMs, storage: sessionStorage, send })

afterEach(() => {
  vi.useRealTimers()
  send.mockReset()
  sessionStorage.clear()
})

test("deduplicates full addresses across page seams and retains an equal key in a different scope", async () => {
  const scope = "workspace=other|route=/navlog"
  send.mockResolvedValueOnce(Response.json({ items: Array(50).fill(item) })).mockResolvedValueOnce(
    Response.json({
      items: [
        item,
        { ...item, namespace: ["b4", "memory", scope], value: { ...card, namespace: scope } },
      ],
    }),
  )
  expect(await listCandidates(undefined, send)).toEqual([card, { ...card, namespace: scope }])
  expect(JSON.parse(String(send.mock.calls[1]?.[1]?.body))).toEqual({
    namespace_prefix: ["b4", "memory"],
    filter: { status: "candidate" },
    limit: 50,
    offset: 50,
  })
})

test("persists before sending and retries the original request even after deduplication removed its card", async () => {
  send.mockResolvedValueOnce(read()).mockImplementationOnce(async () => {
    expect(sessionStorage.length).toBe(1)
    throw new Error("lost acknowledgement")
  })
  await expect(review().decide(card, "approve")).rejects.toThrow()
  const saved = sessionStorage.getItem(sessionStorage.key(0) ?? "")
  expect(saved).not.toContain("UTC")
  const first = send.mock.calls[1]?.[1]
  expect(JSON.parse(String(first?.body))).toEqual({ ...address, if_revision: '"tag"' })
  expect(new Headers(first?.headers).get("idempotency-key")).toMatch(/^[0-9a-f-]{36}$/)
  expect(await review("different").recover()).toBeNull()
  await expect(review().decide(card, "reject")).rejects.toThrow()
  expect(send).toHaveBeenCalledTimes(2)
  const survivor = {
    ...item,
    key: "canonical",
    value: { ...card, id: "canonical", status: "active" },
  }
  send
    .mockResolvedValueOnce(
      Response.json({
        item: survivor,
        removed: [address],
        superseded: [],
        action: "deduped",
        replayed: true,
      }),
    )
    .mockResolvedValueOnce(
      Response.json(
        { ...survivor, value: { ...survivor.value, status: "superseded" } },
        { headers: { etag: '"now"' } },
      ),
    )
  expect((await review().recover())?.message).toContain("Already remembered")
  expect(send.mock.calls[2]?.[1]).toEqual(first)
  expect(send.mock.calls[3]?.[0]).toBe(
    "/api/b4/store/items?namespace=b4&namespace=memory&namespace=workspace%3Da%257Cb%7Croute%3D%2Fnavlog&key=canonical",
  )
  expect(sessionStorage.length).toBe(0)
})

test("rejects a mutated pending request before reusing its key", async () => {
  send.mockResolvedValueOnce(read()).mockRejectedValueOnce(new Error("lost"))
  await expect(review().decide(card, "approve")).rejects.toThrow()
  const slot = sessionStorage.key(0) ?? ""
  const pending = JSON.parse(sessionStorage.getItem(slot) ?? "")
  pending.request.key = "different"
  sessionStorage.setItem(slot, JSON.stringify(pending))
  await expect(review().recover()).rejects.toThrow()
  expect(send).toHaveBeenCalledTimes(2)
})

test("expiry reconciles even an absent card without inferring rejection or retrying the old decision", async () => {
  vi.useFakeTimers()
  send.mockResolvedValueOnce(read()).mockRejectedValueOnce(new Error("lost"))
  await expect(review().decide(card, "approve")).rejects.toThrow()
  vi.advanceTimersByTime(1000)
  send.mockResolvedValueOnce(new Response(null, { status: 404 }))
  expect((await review().recover())?.message).toMatch(/expired/i)
  expect(String(send.mock.calls[2]?.[0])).toContain("?namespace=")
  expect(sessionStorage.length).toBe(0)
  send.mockResolvedValueOnce(read()).mockRejectedValueOnce(new Error("lost"))
  await expect(review().decide(card, "approve")).rejects.toThrow()
  const ids = send.mock.calls
    .map((call) => new Headers(call[1]?.headers).get("idempotency-key"))
    .filter(Boolean)
  expect(new Set(ids).size).toBe(2)
})

test("a second writer winning a conditional delete requires fresh review", async () => {
  send.mockResolvedValueOnce(read()).mockResolvedValueOnce(new Response(null, { status: 412 }))
  expect((await review().decide(card, "reject")).message).toMatch(/changed/i)
  expect(send).toHaveBeenCalledTimes(2)
})

test("a hidden receipt cannot be mistaken for a rejection or release the pending intent", async () => {
  send.mockResolvedValueOnce(read()).mockRejectedValueOnce(new Error("lost"))
  await expect(review().decide(card, "approve")).rejects.toThrow("lost")
  send.mockResolvedValueOnce(new Response(null, { status: 404 }))
  await expect(review().recover()).rejects.toThrow(/unavailable/i)
  expect(review().hasPending()).toBe(true)
  await expect(review().decide(card, "reject")).rejects.toThrow()
  expect(send).toHaveBeenCalledTimes(3)
})

test("the server can expire a receipt before the browser clock does", async () => {
  send.mockResolvedValueOnce(read()).mockRejectedValueOnce(new Error("lost"))
  await expect(review().decide(card, "approve")).rejects.toThrow("lost")
  send
    .mockResolvedValueOnce(Response.json({ code: "receipt_expired" }, { status: 409 }))
    .mockResolvedValueOnce(read())
  expect((await review().recover())?.message).toMatch(/expired/i)
  expect(String(send.mock.calls[3]?.[0])).toContain("?namespace=")
  expect(review().hasPending()).toBe(false)
})

test("a changed policy invalidates the old request and requires a deliberate new approval", async () => {
  send.mockResolvedValueOnce(read()).mockRejectedValueOnce(new Error("lost"))
  await expect(review().decide(card, "approve")).rejects.toThrow("lost")
  send
    .mockResolvedValueOnce(Response.json({ code: "idempotency_conflict" }, { status: 409 }))
    .mockResolvedValueOnce(read())
  expect((await review().recover())?.message).toMatch(/review/i)
  expect(String(send.mock.calls[3]?.[0])).toContain("?namespace=")
  expect(review().hasPending()).toBe(false)
})

test("a definitive conflict on recovery releases the review for a new decision", async () => {
  send.mockResolvedValueOnce(read()).mockRejectedValueOnce(new Error("lost"))
  await expect(review().decide(card, "approve")).rejects.toThrow("lost")
  send.mockResolvedValueOnce(Response.json({ code: "memory_invariant_conflict" }, { status: 409 }))
  expect((await review().recover())?.message).toMatch(/conflict/i)
  expect(review().hasPending()).toBe(false)
  send.mockResolvedValueOnce(read()).mockResolvedValueOnce(new Response(null, { status: 204 }))
  expect(await review().decide(card, "reject")).toEqual({ message: null })
})
