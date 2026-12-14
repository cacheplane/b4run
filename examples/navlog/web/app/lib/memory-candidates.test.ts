import { describe, expect, test } from "vitest"
import {
  describeApprove,
  readCandidates,
  readOwnerOnlyMessage,
  receiptSchema,
} from "./memory-candidates"

describe("describing an approve", () => {
  test("counts what was replaced, singular and plural", () => {
    expect(describeApprove("superseded", 1)).toBe("Replaced 1 earlier memory.")
    expect(describeApprove("superseded", 3)).toBe("Replaced 3 earlier memories.")
  })

  test("says nothing for a plain activation — the row disappearing is the feedback", () => {
    expect(describeApprove("activated", 0)).toBeNull()
  })

  test("a dedupe is worth a word, because nothing visibly changed", () => {
    expect(describeApprove("deduped", 0)).toBe("Already remembered — nothing changed.")
  })

  test("a superseded action with an empty list is treated as a plain activation", () => {
    // Defensive: the server sends the pre-write snapshot, so this shape should
    // not occur — but "Replaced 0 earlier memories" is worse than silence.
    expect(describeApprove("superseded", 0)).toBeNull()
  })
})

const value = {
  id: "a",
  namespace: "workspace=server|route=/navlog",
  content: "UTC",
  status: "candidate",
  tags: ["tz"],
  createdAt: "a",
  updatedAt: "b",
}
const item = {
  namespace: ["b4", "memory", value.namespace],
  key: "a",
  value,
  created_at: "a",
  updated_at: "b",
}

test("checks candidate addresses, timestamps, status and metadata before displaying any page", () => {
  expect(readCandidates({ items: [item] })).toEqual([value])
  for (const body of [
    null,
    {},
    { items: [null] },
    { items: [{ ...item, key: "b" }] },
    { items: [{ ...item, namespace: ["other", "memory", value.namespace] }] },
    { items: [{ ...item, created_at: "b" }] },
    { items: [{ ...item, value: { ...value, status: "active" } }] },
    { items: [{ ...item, value: { ...value, tags: [2] } }] },
  ]) {
    expect(() => readCandidates(body)).toThrow()
  }
})
test("requires a full canonical receipt, including removed addresses and replay status", () => {
  const receipt = {
    item: { ...item, value: { ...value, status: "active" } },
    action: "activated",
    superseded: [],
    removed: [],
    replayed: false,
  }
  expect(receiptSchema.parse(receipt)).toEqual(receipt)
  for (const patch of [
    { item },
    { replayed: null },
    { removed: [{}] },
    { superseded: [{}] },
    { action: "unknown" },
  ])
    expect(receiptSchema.safeParse({ ...receipt, ...patch }).success).toBe(false)
})

describe("reading the owner-only refusal", () => {
  test("returns the proxy's own message", () => {
    expect(readOwnerOnlyMessage({ error: "owner_only", message: "Only the owner can." })).toBe(
      "Only the owner can.",
    )
  })

  test("anything else is not an owner-only refusal", () => {
    expect(readOwnerOnlyMessage({ error: "forbidden", message: "No." })).toBeNull()
    expect(readOwnerOnlyMessage({ error: "owner_only" })).toBeNull()
    expect(readOwnerOnlyMessage(null)).toBeNull()
  })
})
