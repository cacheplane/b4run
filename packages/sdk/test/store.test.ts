import { expect, it } from "vitest"
import type { Item } from "../src/agent-protocol/types.js"
import { compareStoreItems, compareStorePaths, storeFilter } from "../src/index.js"

function item(namespace: string[], key: string, value: Item["value"] = {}): Item {
  const now = "2026-01-01T00:00:00.000Z"
  return { namespace, key, value, created_at: now, updated_at: now }
}

it("orders Store paths by UTF-8 segments and ranks items by recency, path, then key", () => {
  const paths = [["𐀀"], ["\ue000"], ["a", "b"], ["a"], []]
  expect(paths.sort(compareStorePaths)).toEqual([[], ["a"], ["a", "b"], ["\ue000"], ["𐀀"]])
  const latest = { ...item(["z"], "z"), updated_at: "2026-01-02T00:00:00.000Z" }
  const root = item([], "z")
  const managed = item(["b4", "memory", "scope"], "a")
  const sibling = { ...managed, key: "b" }
  expect([sibling, managed, root, latest].sort(compareStoreItems)).toEqual([
    latest,
    root,
    managed,
    sibling,
  ])
})

it("matches top-level own fields by exact JSON value and rejects operators before scanning", () => {
  const record = item([], "a", { data: { a: 1, b: 2 }, status: "candidate" })
  expect(storeFilter(null)(record)).toBe(true)
  expect(storeFilter({ data: { b: 2, a: 1 }, status: "candidate" })(record)).toBe(true)
  expect(storeFilter({ data: { a: 1 } })(record)).toBe(false)
  expect(storeFilter({ toString: null })(record)).toBe(false)
  expect(() => storeFilter({ $or: [] })).toThrow(TypeError)
})
