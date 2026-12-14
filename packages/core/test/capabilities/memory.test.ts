import { createHash } from "node:crypto"
import { sqliteMemoryStore } from "@b4run/memory"
import { describe, expect, it } from "vitest"
import { z } from "zod"
import { createMemoryMarker, MEMORY_DISPLAY } from "../../src/capabilities/built-in/memory.js"

function testStore() {
  return sqliteMemoryStore({ path: ":memory:" })
}
async function rows(store: ReturnType<typeof testStore>) {
  return (await store.browse()).records
    .slice()
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

const baseCtx = (store: any) => ({
  routeManifest: {} as never,
  descriptor: undefined,
  appRoot: "/x",
  memory: {
    store,
    namespace: "ws=a|route=/r",
    writes: "candidate" as const,
    defined: { kind: "semantic" as const, scope: ["route"], identity: ["subject", "predicate"] },
    validate: (data: unknown) => ({ ok: true as const, value: data as Record<string, unknown> }),
    now: () => "2026-01-01T00:00:00.000Z",
  },
})

function ctxWith(store: any, writes: "auto" | "candidate" | "off" | "ask") {
  const ctx = baseCtx(store)
  ctx.memory = { ...ctx.memory, writes: writes as any }
  return ctx
}

function fakePermissions(
  mode: "interactive" | "non-interactive" | "bypass",
  matchResult: "allow" | "deny" | "unknown" = "unknown",
) {
  const added: Array<{ tool: string; pattern: string }> = []
  return {
    added,
    async load() {},
    match: () => matchResult,
    async addAllow(tool: string, pattern: string) {
      added.push({ tool, pattern })
    },
    mode,
  }
}

function askCtx(store: any, permissions?: any) {
  const ctx = ctxWith(store, "ask" as any) as any
  if (permissions) ctx.permissions = permissions
  return ctx
}

describe("memory capability", () => {
  it("does not activate without context.memory", async () => {
    expect(
      await createMemoryMarker().detect("/r", {
        routeManifest: {} as never,
        descriptor: undefined,
        appRoot: "/x",
      }),
    ).toBe(false)
  })
  it("contributes recall + remember tools and a memory-index fragment", async () => {
    const c = await createMemoryMarker().load("/r", baseCtx(testStore()))
    expect(c.tools?.map((t) => t.name).sort()).toEqual(["recall", "remember"])
    expect(c.promptFragment).toBeDefined()
  })
  it("renders the loaded snapshot synchronously and refreshes it asynchronously", async () => {
    const store = testStore()
    await store.put({
      source: { type: "tool", id: "seed" },
      confidence: 1,
      createdAt: "2025-12-12T00:00:00Z",
      updatedAt: "2025-12-12T00:00:00Z",
      id: "memory_initial",
      namespace: "ws=a|route=/r",
      status: "active",
      content: "loaded before materialization",
      data: {},
      kind: "semantic",
      tags: [],
    })
    const c = await createMemoryMarker().load("/r", baseCtx(store))
    const fragment = c.promptFragment
    expect(fragment).toBeDefined()

    expect(fragment?.render({})).toContain("loaded before materialization")
    await store.put({
      source: { type: "tool", id: "seed" },
      confidence: 1,
      createdAt: "2025-12-12T00:00:00Z",
      updatedAt: "2025-12-12T00:00:00Z",
      id: "memory_late",
      namespace: "ws=a|route=/r",
      status: "active",
      content: "written after materialization",
      data: {},
      kind: "semantic",
      tags: [],
    })

    expect(fragment?.render({})).not.toContain("written after materialization")
    await fragment?.renderAsync?.({})
    expect(fragment?.render({})).toContain("written after materialization")
  })
  it("remember writes a candidate row in candidate mode", async () => {
    const store = testStore()
    const c = await createMemoryMarker().load("/r", baseCtx(store))
    const remember = c.tools!.find((t) => t.name === "remember")!
    expect(remember.display).toBe(MEMORY_DISPLAY.remember)
    await remember.run(
      { data: { subject: "billing", predicate: "escalate", value: "500" }, content: "esc" },
      { signal: new AbortController().signal },
    )
    expect(await rows(store)).toHaveLength(1)
    expect((await rows(store))[0]?.status).toBe("candidate")
    expect((await rows(store))[0]?.namespace).toBe("ws=a|route=/r")
  })
  // VALUE PIN (characterization): record ids are PERSISTED, so the derivation
  // is a compatibility contract, not an implementation detail — a store written
  // by one build must still resolve `get(id)`/`supersede(id)` from the next.
  // The other id assertions in this suite check only the `memory_<16 hex>`
  // SHAPE, which any hash would satisfy; this one fixes the exact bytes for a
  // fixed input, both against a literal and against node:crypto's own sha1.
  it("derives the record id as sha1(namespace|json(data)) truncated to 16 hex", async () => {
    const store = testStore()
    const c = await createMemoryMarker().load("/r", baseCtx(store))
    const remember = c.tools!.find((t) => t.name === "remember")!
    const data = { subject: "billing", predicate: "escalate", value: "500" }
    await remember.run({ data, content: "esc" }, { signal: new AbortController().signal })
    const expected = `memory_${createHash("sha1")
      .update(`ws=a|route=/r|${JSON.stringify(data)}`)
      .digest("hex")
      .slice(0, 16)}`
    expect((await rows(store))[0]?.id).toBe("memory_f9f0ec98c633f611")
    expect((await rows(store))[0]?.id).toBe(expected)
  })
  it("recall returns namespace-scoped active rows", async () => {
    const store = testStore()
    await store.put({
      source: { type: "tool", id: "seed" },
      confidence: 1,
      createdAt: "2025-12-12T00:00:00Z",
      updatedAt: "2025-12-12T00:00:00Z",
      id: "m1",
      namespace: "ws=a|route=/r",
      status: "active",
      content: "x",
      data: {},
      kind: "semantic",
      tags: [],
    })
    const c = await createMemoryMarker().load("/r", baseCtx(store))
    const recall = c.tools!.find((t) => t.name === "recall")!
    expect(recall.display).toBe(MEMORY_DISPLAY.recall)
    const out = (await recall.run({ query: "x" }, { signal: new AbortController().signal })) as {
      result: string
    }
    expect(out.result).toContain("m1")
  })
  it("wraps tool returns in {result} so the bridge doesn't JSON-quote/escape them", async () => {
    // Bare-string returns hit unwrapToolResult's JSON.stringify path — the model
    // then sees a quoted string with literal \n. The {result} wrapper makes the
    // string the ToolMessage content verbatim.
    const store = testStore()
    for (const id of ["m1", "m2"]) {
      await store.put({
        source: { type: "tool", id: "seed" },
        confidence: 1,
        createdAt: "2025-12-12T00:00:00Z",
        updatedAt: "2025-12-12T00:00:00Z",
        id,
        namespace: "ws=a|route=/r",
        status: "active",
        content: `note ${id}`,
        data: {},
        kind: "semantic",
        tags: [],
      })
    }
    const c = await createMemoryMarker().load("/r", baseCtx(store))
    const recall = c.tools!.find((t) => t.name === "recall")!
    const out = (await recall.run({ query: "note" }, { signal: new AbortController().signal })) as {
      result: string
    }
    expect(typeof out.result).toBe("string")
    expect(out.result).toContain("\n") // real newline between rows, not "\\n"
    expect(out.result.startsWith('"')).toBe(false) // not a JSON-quoted string

    const remember = c.tools!.find((t) => t.name === "remember")!
    const stored = (await remember.run(
      { data: { subject: "s", predicate: "p", value: "v" }, content: "c" },
      { signal: new AbortController().signal },
    )) as { result: string }
    expect(stored.result).toMatch(/Stored memory candidate/)
  })

  it("falls back to a permissive data schema when context.memory.schema is not a Zod type", async () => {
    const ctx = baseCtx(testStore())
    // A non-Zod value (e.g. a plain JSON-Schema object slipping through
    // loadRouteMemory) must NOT be handed to z.object() as the remember tool's
    // `data` shape — that would blow up opaquely at tool-schema use time. The
    // guard falls back to a permissive record instead.
    ;(ctx.memory as { schema?: unknown }).schema = { type: "object", properties: {} }
    const c = await createMemoryMarker().load("/r", ctx)
    const remember = c.tools!.find((t) => t.name === "remember")!
    // safeParse must not throw and must accept arbitrary data under the fallback.
    const parsed = (remember.schema as z.ZodTypeAny).safeParse({
      data: { anything: "goes" },
      content: "x",
    })
    expect(parsed.success).toBe(true)
  })

  it("uses the route's Zod schema as the remember `data` shape when provided", async () => {
    const ctx = baseCtx(testStore())
    ;(ctx.memory as { schema?: unknown }).schema = z.object({ subject: z.string() })
    const c = await createMemoryMarker().load("/r", ctx)
    const remember = c.tools!.find((t) => t.name === "remember")!
    const schema = remember.schema as z.ZodTypeAny
    expect(schema.safeParse({ data: { subject: "acme" }, content: "x" }).success).toBe(true)
    // The real schema is actually exercised — a wrong-typed field is rejected.
    expect(schema.safeParse({ data: { subject: 5 }, content: "x" }).success).toBe(false)
  })

  it("auto mode ADDs a new active record", async () => {
    const store = testStore()
    const c = await createMemoryMarker().load("/r", ctxWith(store, "auto"))
    const remember = c.tools!.find((t) => t.name === "remember")!
    await remember.run(
      { data: { subject: "billing", predicate: "escalate", value: "500" }, content: "esc" },
      { signal: new AbortController().signal },
    )
    expect((await rows(store)).filter((r: any) => r.status === "active")).toHaveLength(1)
  })

  it("reads the memory clock once per remember invocation", async () => {
    const store = testStore()
    const timestamps = [
      "2025-12-31T23:59:59.000Z",
      "2026-01-01T00:00:00.000Z",
      "2026-01-01T00:00:01.000Z",
    ]
    const ctx = ctxWith(store, "auto")
    ctx.memory = { ...ctx.memory, now: () => timestamps.shift() ?? "clock exhausted" }
    const c = await createMemoryMarker().load("/r", ctx)
    const remember = c.tools!.find((t) => t.name === "remember")!

    await remember.run(
      { data: { subject: "first", predicate: "value" }, content: "one" },
      { signal: new AbortController().signal },
    )
    await remember.run(
      { data: { subject: "second", predicate: "value" }, content: "two" },
      { signal: new AbortController().signal },
    )

    expect((await rows(store)).map((row: any) => row.createdAt)).toEqual([
      "2026-01-01T00:00:00.000Z",
      "2026-01-01T00:00:01.000Z",
    ])
    expect(timestamps).toEqual([])
  })

  it("auto mode UPDATEs idempotently for identical data (no second row)", async () => {
    const store = testStore()
    const c = await createMemoryMarker().load("/r", ctxWith(store, "auto"))
    const remember = c.tools!.find((t) => t.name === "remember")!
    const data = { subject: "billing", predicate: "escalate", value: "500" }
    await remember.run({ data, content: "esc" }, { signal: new AbortController().signal })
    await remember.run({ data, content: "esc again" }, { signal: new AbortController().signal })
    expect(await rows(store)).toHaveLength(1)
    expect((await rows(store))[0]?.status).toBe("active")
  })

  it("auto mode SUPERSEDEs a contradicting value (old superseded, new active)", async () => {
    const store = testStore()
    const c = await createMemoryMarker().load("/r", ctxWith(store, "auto"))
    const remember = c.tools!.find((t) => t.name === "remember")!
    await remember.run(
      { data: { subject: "billing", predicate: "escalate", value: "500" }, content: "v1" },
      { signal: new AbortController().signal },
    )
    await remember.run(
      { data: { subject: "billing", predicate: "escalate", value: "750" }, content: "v2" },
      { signal: new AbortController().signal },
    )
    const active = (await rows(store)).filter((r: any) => r.status === "active")
    const superseded = (await rows(store)).filter((r: any) => r.status === "superseded")
    expect(active).toHaveLength(1)
    expect(active[0]?.data.value).toBe("750")
    expect(superseded).toHaveLength(1)
    expect(superseded[0]?.data.value).toBe("500")
  })
})

describe("ask mode", () => {
  const first = { subject: "billing", predicate: "escalate", value: "500" }
  const second = { subject: "billing", predicate: "escalate", value: "750" }
  const run = async (tool: any, data: any, content: string) =>
    (await tool.run({ data, content }, { signal: new AbortController().signal })).result

  it("ADD lands active with no gate consulted", async () => {
    const store = testStore()
    const permissions = fakePermissions("non-interactive", "deny") // would block if consulted
    const c = await createMemoryMarker().load("/r", askCtx(store, permissions))
    const remember = c.tools!.find((t) => t.name === "remember")!
    const result = await run(remember, first, "v1")
    expect(String(result)).toContain("Stored memory")
    expect((await rows(store)).filter((r: any) => r.status === "active")).toHaveLength(1)
  })

  it("idempotent UPDATE refreshes with no gate consulted", async () => {
    const store = testStore()
    const permissions = fakePermissions("non-interactive", "deny")
    const c = await createMemoryMarker().load("/r", askCtx(store, permissions))
    const remember = c.tools!.find((t) => t.name === "remember")!
    await run(remember, first, "v1")
    const result = await run(remember, first, "v1 refreshed")
    expect(String(result)).toContain("Updated memory")
  })

  it("SUPERSEDE with explicit deny keeps the old value active and reports it", async () => {
    const store = testStore()
    const permissions = fakePermissions("non-interactive", "deny")
    const c = await createMemoryMarker().load("/r", askCtx(store, permissions))
    const remember = c.tools!.find((t) => t.name === "remember")!
    await run(remember, first, "v1")
    const result = await run(remember, second, "v2")
    expect(String(result)).toContain("Kept existing memory")
    const active = (await rows(store)).filter((r: any) => r.status === "active")
    expect(active).toHaveLength(1)
    expect(active[0]?.data.value).toBe("500")
    expect((await rows(store)).filter((r: any) => r.status === "superseded")).toHaveLength(0)
  })

  it("SUPERSEDE proceeds headless on unknown (ask ≡ auto non-interactive)", async () => {
    const store = testStore()
    const permissions = fakePermissions("non-interactive", "unknown")
    const c = await createMemoryMarker().load("/r", askCtx(store, permissions))
    const remember = c.tools!.find((t) => t.name === "remember")!
    await run(remember, first, "v1")
    const result = await run(remember, second, "v2")
    expect(String(result)).toContain("Superseded")
    const active = (await rows(store)).filter((r: any) => r.status === "active")
    expect(active).toHaveLength(1)
    expect(active[0]?.data.value).toBe("750")
  })

  it("SUPERSEDE proceeds when no permissions store is in context (ask ≡ auto)", async () => {
    const store = testStore()
    const c = await createMemoryMarker().load("/r", askCtx(store))
    const remember = c.tools!.find((t) => t.name === "remember")!
    await run(remember, first, "v1")
    const result = await run(remember, second, "v2")
    expect(String(result)).toContain("Superseded")
  })
})
