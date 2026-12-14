import { describe, expect, it } from "vitest"
import {
  approveWithReconcile,
  createMemoryWriter,
  deleteInspectedMemory,
  inspectMemory,
  sqliteMemoryStore,
} from "../src/index.js"
import { fact, namespace, now, policy } from "./review-fixture.js"

describe("coordinated memory writers", () => {
  it("guards CLI and local review against identical candidate recreation", async () => {
    const store = sqliteMemoryStore({ path: ":memory:" })
    await store.put(fact("a", "red"))
    const inspected = await inspectMemory(store, "a")
    if (!inspected) throw Error("missing")
    await store.delete("a")
    await store.put(inspected.record)
    await expect(
      approveWithReconcile(store, "a", { ...policy, now, inspected }),
    ).rejects.toMatchObject({ code: "item_changed" })
    await expect(
      deleteInspectedMemory(store, inspected, { candidateOnly: true }),
    ).rejects.toMatchObject({ code: "item_changed" })
    expect(await store.get("a")).toEqual(inspected.record)
  })

  it("never demotes an active fact and keeps A → B → A history across operation replay", async () => {
    const store = sqliteMemoryStore({ path: ":memory:" })
    const remember = store.remember!
    const a = fact("a", "red", "active")
    await remember(a, { ...policy, operationId: "op1" })
    expect(await remember(fact("a", "red"), { ...policy, operationId: "queue" })).toMatchObject({
      action: "already_active",
    })
    await remember(fact("b", "blue", "active"), { ...policy, operationId: "op2" })
    const result = await remember(a, { ...policy, operationId: "op3" })
    expect(result).toMatchObject({ action: "superseded", previousId: "b" })
    expect(result.id).not.toBe("a")
    expect(await remember(a, { ...policy, operationId: "op3" })).toEqual(result)
    expect(await store.search({ namespace })).toMatchObject([{ id: result.id, supersedes: ["b"] }])
    expect((await store.get("a"))?.status).toBe("superseded")
  })

  it("rechecks the exact predecessor after a human decision even at equal timestamps", async () => {
    const store = sqliteMemoryStore({ path: ":memory:" })
    const a = fact("a", "red", "active")
    await store.put(a)
    const decisions: string[] = []
    const result = await store.remember!(fact("b", "blue", "active"), {
      ...policy,
      operationId: "ask",
      async authorize(previous, token) {
        decisions.push(token)
        if (decisions.length === 1) {
          await store.put(previous)
          return { allowed: true }
        }
        return { allowed: false, reason: "changed" }
      },
    })
    expect(result).toMatchObject({ action: "denied" })
    expect(new Set(decisions).size).toBe(2)
    expect(
      await store.remember!(fact("b", "blue", "active"), {
        ...policy,
        operationId: "ask",
        async authorize() {
          throw new Error("denial must be final")
        },
      }),
    ).toEqual(result)
    expect(await store.get("b")).toBeNull()
  })

  it("refuses a four-argument adapter before it can demote an active record", async () => {
    const store = sqliteMemoryStore({ path: ":memory:" })
    await store.put(fact("a", "red", "active"))
    const legacy = createMemoryWriter({
      ...store,
      transact(request) {
        return store.transact!({
          ...request,
          decide(current, matches, receipt, proposal) {
            return Reflect.apply(request.decide, undefined, [current, matches, receipt, proposal])
          },
        })
      },
    })
    await expect(legacy(fact("b", "blue", "active"), policy)).rejects.toMatchObject({
      code: "storage_unavailable",
    })
    expect((await store.get("a"))?.status).toBe("active")
  })
  it("refuses to transfer a parked approval to another scope", async () => {
    const store = sqliteMemoryStore({ path: ":memory:" })
    await store.put(fact("a", "red", "active"))
    const record = fact("b", "blue", "active")
    const options = {
      ...policy,
      operationId: "park",
      async authorize(): Promise<never> {
        throw Error("parked")
      },
    }
    await expect(store.remember!(record, options)).rejects.toThrow("parked")
    await expect(
      store.remember!({ ...record, namespace: "route=/another" }, options),
    ).rejects.toMatchObject({ code: "idempotency_conflict" })
    expect(await store.get("b")).toBeNull()
  })

  it("does not turn a pending supersession into an add after forget", async () => {
    const store = sqliteMemoryStore({ path: ":memory:" })
    await store.put(fact("a", "red", "active"))
    await expect(
      store.remember!(fact("b", "blue", "active"), {
        ...policy,
        async authorize() {
          await store.delete("a")
          return { allowed: true }
        },
      }),
    ).rejects.toMatchObject({ code: "item_changed" })
    expect((await store.browse()).total).toBe(0)
  })

  it("refuses a changed candidate while embedding without holding the writer lock", async () => {
    const store = sqliteMemoryStore({ path: ":memory:" })
    const a = fact("a", "red")
    await store.put(a)
    await expect(
      store.remember!(a, {
        ...policy,
        operationId: "embed",
        async embed() {
          await store.update("a", { content: "newer" })
          return undefined
        },
      }),
    ).rejects.toMatchObject({ code: "item_changed" })
    expect((await store.get("a"))?.content).toBe("newer")
  })
})
