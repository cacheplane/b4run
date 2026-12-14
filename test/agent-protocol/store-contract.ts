import type { StoreAdapter } from "@b4run/sdk"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const address = { namespace: [], key: "k" }
const initial = { ...address, value: { x: 1 } }

export function declareStoreContract(fresh: () => () => StoreAdapter) {
  describe("generic Agent Protocol Store", () => {
    let store: StoreAdapter
    let open: () => StoreAdapter
    beforeEach(async () => {
      open = fresh()
      store = open()
      await store.ready()
    })
    afterEach(async () => {
      vi.useRealTimers()
      await store?.close()
    })

    it("round-trips literal tuples, root omission and equal keys after reopening", async () => {
      const namespaces = [
        [],
        [""],
        ["a", "b"],
        ["a.b"],
        ["a/b"],
        ["a", "", "b"],
        ["é"],
        ["é"],
        ["É"],
        ["\0", "🌙"],
      ]
      for (const [i, namespace] of namespaces.entries()) {
        await store.put({ namespace, key: "", value: { i } })
      }
      const longKey = Array.from({ length: 160 }, () => crypto.randomUUID()).join("")
      await store.put({ namespace: [], key: longKey, value: { long: true } })
      await store.put({ namespace: [], key: "\0", value: { "\0": "\0" } })
      await store.close()
      store = open()
      for (const [i, namespace] of namespaces.entries()) {
        expect((await store.get({ namespace, key: "" }))?.item).toMatchObject({
          namespace,
          key: "",
          value: { i },
        })
      }
      expect((await store.get({ key: longKey }))?.item.value).toEqual({ long: true })
      expect((await store.get({ key: "\0" }))?.item.value).toEqual({ "\0": "\0" })
      expect((await store.get({ key: "" }))?.item.namespace).toEqual([])
      expect(await store.delete({ key: "" })).toBe("ok")
      expect(await store.delete({ key: "" })).toBe("not_found")
      expect(await store.get({ key: "" })).toBeUndefined()
      expect(await store.get({ namespace: [""], key: "" })).toBeDefined()
    })

    it("replaces a value completely, preserving timestamps and ETag only on no-op", async () => {
      vi.useFakeTimers({ toFake: ["Date"] })
      const now = new Date().toISOString()
      await store.put({ ...address, value: { old: true, v: { a: 1, b: [true, 2] } } })
      const original = await store.get(address)
      expect(original?.item.created_at).toBe(now)
      expect(original?.item.updated_at).toBe(now)
      expect(original?.etag).toMatch(/^"[^"]+"$/)
      expect(
        await store.put(
          { ...address, value: { v: { b: [true, 2], a: 1 }, old: true } },
          original?.etag,
        ),
      ).toBe("ok")
      expect(await store.get(address)).toEqual(original)
      await store.put(initial)
      const changed = await store.get(address)
      expect(changed?.item.value).toEqual(initial.value)
      expect(changed?.item.created_at).toBe(now)
      expect((changed?.item.updated_at ?? "") > now).toBe(true)
      expect(changed?.etag).not.toBe(original?.etag)
      expect(await store.search({})).toEqual([
        { ...initial, created_at: now, updated_at: changed?.item.updated_at },
      ])
    })

    it("rejects stale conditions including absent and identically recreated addresses", async () => {
      vi.useFakeTimers({ toFake: ["Date"] })
      await store.put(initial)
      const old = await store.get(address)
      expect(await store.put({ ...address, value: {} }, old?.etag)).toBe("ok")
      expect(await store.put(initial, old?.etag)).toBe("precondition_failed")
      expect(await store.delete(address, old?.etag)).toBe("precondition_failed")
      expect((await store.get(address))?.item.value).toEqual({})
      expect(await store.delete(address)).toBe("ok")
      expect(await store.put(initial, old?.etag)).toBe("precondition_failed")
      expect(await store.delete(address, old?.etag)).toBe("precondition_failed")
      expect(await store.get(address)).toBeUndefined()
      await store.put(initial)
      const recreated = await store.get(address)
      expect(recreated?.item).toEqual(old?.item)
      expect(recreated?.etag).not.toBe(old?.etag)
      expect(await store.delete(address, old?.etag)).toBe("precondition_failed")
      expect(await store.get(address)).toEqual(recreated)
    })

    it("checks existence, weak validators and the exact selected address", async () => {
      expect(await store.put(initial, "*")).toBe("precondition_failed")
      expect(await store.delete(address, "*")).toBe("precondition_failed")
      await store.put(initial)
      const first = await store.get(address)
      if (!first) throw new Error("Expected an item")
      expect(await store.delete(address, `W/${first.etag}`)).toBe("precondition_failed")
      const second = { ...initial, namespace: ["other"] }
      await store.put(second)
      expect(await store.put(second, first.etag)).toBe("precondition_failed")
      expect(await store.delete(second, first.etag)).toBe("precondition_failed")
      expect(await store.put(second, "*")).toBe("ok")
      expect(await store.delete(second, "*")).toBe("ok")
      expect(await store.get(address)).toEqual(first)
    })

    it("rejects invalid documents without losing a prior version", async () => {
      await store.put(initial)
      const original = await store.get(address)
      const sparse = Object.assign(Array<number>(2), { 0: 1, extra: 2 })
      for (const value of [{ n: Infinity }, { x: undefined }, { nested: [NaN] }, { sparse }]) {
        await expect(store.put({ ...address, value })).rejects.toThrow()
      }
      expect(await store.get(address)).toEqual(original)
    })

    it("serializes competing clients using the same observed ETag", async () => {
      const other = open()
      try {
        await other.ready()
        await store.put(initial)
        const observed = await other.get(address)
        const outcomes = await Promise.all([
          store.put({ ...address, value: {} }, observed?.etag),
          other.delete(address, observed?.etag),
        ])
        expect([...outcomes].sort()).toEqual(["ok", "precondition_failed"])
        expect((await store.get(address))?.item.value).toEqual(
          outcomes[0] === "ok" ? {} : undefined,
        )
      } finally {
        await other.close()
      }
    })

    it("orders by newest first, breaking ties by UTF-8 component and key bytes", async () => {
      vi.useFakeTimers({ toFake: ["Date"] })
      const labels = [["a"], ["a", ""], ["a", "x"], ["aa"], ["z"], ["\ue000"], ["𐀀"]]
      for (const namespace of [...labels].reverse()) await store.put({ ...initial, namespace })
      for (const key of ["𐀀", "\ue000", "a", "Z", ""]) await store.put({ ...initial, key })
      await store.put({ ...initial, namespace: ["z"], value: {} })
      const items = await store.search({ limit: 50 })
      expect(items.map((i) => i.namespace)).toEqual([
        ["z"],
        [],
        [],
        [],
        [],
        [],
        ...labels.filter((n) => n[0] !== "z"),
      ])
      expect(items.filter((i) => !i.namespace.length).map((i) => i.key)).toEqual([
        "",
        "Z",
        "a",
        "\ue000",
        "𐀀",
      ])
      expect(await store.listNamespaces({})).toEqual([[], ...labels])
      expect(await store.search({ namespace_prefix: null, filter: null })).toEqual(
        items.slice(0, 10),
      )
      expect(await store.search({ namespace_prefix: [], filter: {} })).toEqual(items.slice(0, 10))
      expect(await store.search({ namespace_prefix: ["a"] })).toHaveLength(3)
    })

    it("compares literal own properties with type-sensitive, nested JSON equality", async () => {
      const value = {
        "a.b": 1,
        obj: { x: 1, y: null },
        tags: ["a", "b"],
        flag: false,
        missing: null,
      }
      await store.put({ ...initial, value })
      await store.put({
        ...initial,
        key: "other",
        value: { a: { b: 1 }, tags: ["b", "a"], flag: 0 },
      })
      for (const filter of [
        { "a.b": 1, flag: false },
        { obj: { y: null, x: 1 } },
        { tags: ["a", "b"] },
        { missing: null },
      ]) {
        expect((await store.search({ filter })).map((i) => i.key)).toEqual(["k"])
      }
      for (const filter of [
        { "a.b": "1" },
        { obj: { x: 1 } },
        { tags: ["a"] },
        { flag: false, "a.b": 2 },
        { constructor: null },
      ]) {
        expect(await store.search({ filter })).toEqual([])
      }
      await expect(store.search({ filter: { $and: [] } })).rejects.toThrow()
    })

    it("authorizes items before filtering, truncating namespaces, deduplicating and paging", async () => {
      vi.useFakeTimers({ toFake: ["Date"] })
      const paths = [
        ["a", "0", "x"],
        ["a", "1", "x"],
        ["a", "1", "b", "x"],
        ["a", "2", "x"],
        ["a", "3", "xx"],
        ["ab", "4", "x"],
      ]
      for (const [i, namespace] of paths.entries())
        await store.put({ namespace, key: String(i), value: { yes: i !== 2 } })
      const visible = ({ key }: { key: string }) => key !== "0"
      const query = { prefix: ["a"], suffix: ["x"], max_depth: 2 }
      expect(await store.listNamespaces(query, visible)).toEqual([
        ["a", "1"],
        ["a", "2"],
      ])
      expect(await store.listNamespaces({ ...query, offset: 1, limit: 1 }, visible)).toEqual([
        ["a", "2"],
      ])
      expect(await store.listNamespaces({ ...query, max_depth: 0 }, visible)).toEqual([[]])
      expect(await store.listNamespaces({ ...query, max_depth: 0 }, () => false)).toEqual([])
      expect(
        (
          await store.search(
            { namespace_prefix: ["a"], filter: { yes: true }, offset: 1, limit: 1 },
            visible,
          )
        ).map((i) => i.key),
      ).toEqual(["3"])
      expect(await store.listNamespaces({ limit: 0 })).toEqual([])
      expect(await store.search({ limit: 0 })).toEqual([])
      for (const bad of [-1, 1.5, NaN, Infinity]) {
        await expect(store.search({ offset: bad })).rejects.toThrow()
        await expect(store.listNamespaces({ limit: bad })).rejects.toThrow()
        await expect(store.listNamespaces({ max_depth: bad })).rejects.toThrow()
      }
    })

    it("reserves the entire managed prefix while retaining adjacent addresses", async () => {
      for (const namespace of [
        ["b4", "memory"],
        ["b4", "memory", "scope"],
        ["b4", "memory", "scope", "extra"],
      ]) {
        const entry = { ...initial, namespace }
        await expect(store.put(entry)).rejects.toThrow()
        await expect(store.get(entry)).rejects.toThrow()
        await expect(store.delete(entry)).rejects.toThrow()
        await expect(store.search({ namespace_prefix: namespace })).rejects.toThrow()
        await expect(store.listNamespaces({ prefix: namespace })).rejects.toThrow()
      }
      await store.put({ ...initial, namespace: ["b4", "memory-extra"] })
      expect(await store.listNamespaces({ prefix: ["b4"] })).toEqual([["b4", "memory-extra"]])
      expect((await store.search({ namespace_prefix: ["b4"] })).map((i) => i.namespace)).toEqual([
        ["b4", "memory-extra"],
      ])
    })
  })
}
