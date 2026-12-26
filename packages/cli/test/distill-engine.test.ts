import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { type MemoryRecord, sqliteMemoryStore } from "@b4run/memory"
import { afterEach, describe, expect, it, vi } from "vitest"
import { runConsolidation, runReflection } from "../src/lib/memory/distill.js"

const dirs: string[] = []
function makeStore() {
  const dir = mkdtempSync(join(tmpdir(), "b4-distill-"))
  dirs.push(dir)
  return sqliteMemoryStore({ path: join(dir, "m.sqlite") })
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})
function ep(id: string, day: number): MemoryRecord {
  const at = `2026-07-0${day}T09:00:00.000Z`
  return {
    id,
    kind: "episodic",
    namespace: "route=/a",
    content: `run ${id}`,
    data: {},
    source: { type: "run", id },
    confidence: 1,
    tags: [],
    status: "active",
    createdAt: at,
    updatedAt: at,
    effectiveAt: at,
  }
}
const CONFIG = {
  model: "stub",
  provider: "openai",
  maxBatches: 5,
  consolidate: { olderThanMs: 0, minBatchSize: 2, maxBatchSize: 50 },
  reflect: { minNewRecords: 2, maxRecords: 100, writes: "candidate" as const },
}
const NOW = "2026-07-20T00:00:00.000Z"
const io = { stdout: () => {}, stderr: () => {} }

describe("runConsolidation", () => {
  it("dry-run makes ZERO model calls and writes nothing", async () => {
    const store = makeStore()
    for (const r of [ep("e1", 7), ep("e2", 8)]) await store.put(r)
    const invoke = vi.fn()
    const res = await runConsolidation({
      store,
      config: CONFIG,
      now: NOW,
      io,
      dryRun: true,
      createModel: async () => ({ invoke }),
    })
    expect(invoke).not.toHaveBeenCalled()
    expect(res.written).toBe(0)
    expect((await store.browse({ kind: "episodic" })).total).toBe(2)
    expect(res.batches).toBe(1)
  })
  it("exits cleanly when nothing qualifies", async () => {
    const store = makeStore()
    await store.put(ep("only", 7)) // below minBatchSize
    const invoke = vi.fn()
    const res = await runConsolidation({
      store,
      config: CONFIG,
      now: NOW,
      io,
      createModel: async () => ({ invoke }),
    })
    expect(invoke).not.toHaveBeenCalled()
    expect(res).toMatchObject({ batches: 0, written: 0, failed: 0 })
  })
  it("writes the summary and supersedes EXACTLY the batch's sources", async () => {
    const store = makeStore()
    for (const r of [ep("e1", 7), ep("e2", 8)]) await store.put(r)
    await store.put({ ...ep("other", 9), namespace: "route=/b" }) // different namespace, untouched
    const invoke = vi.fn(async () => ({ content: '{"summary":"two runs"}' }))
    const res = await runConsolidation({
      store,
      config: CONFIG,
      now: NOW,
      io,
      createModel: async () => ({ invoke }),
    })
    expect(res).toMatchObject({ batches: 1, written: 1, failed: 0 })
    expect(invoke).toHaveBeenCalledTimes(1)
    expect((await store.get("e1"))?.status).toBe("superseded")
    expect((await store.get("e2"))?.status).toBe("superseded")
    expect((await store.get("other"))?.status).toBe("active")
    const summaries = (await store.browse({ status: "active", kind: "episodic" })).records.filter(
      (r) => r.tags.includes("consolidated"),
    )
    expect(summaries.length).toBe(1)
    expect(summaries[0]?.data.derivedFrom).toEqual(["e1", "e2"])
  })
  it("rolls back the entire summary and every link on failure, then retries once", async () => {
    const store = makeStore()
    for (const r of [ep("e1", 7), ep("e2", 8)]) await store.put(r)
    const db = new DatabaseSync(join(dirs.at(-1)!, "m.sqlite"))
    const args = {
      store,
      config: CONFIG,
      now: NOW,
      io,
      createModel: async () => ({ invoke: async () => ({ content: '{"summary":"two runs"}' }) }),
    }
    try {
      db.exec(
        "CREATE TRIGGER fail_link BEFORE UPDATE OF status ON memories WHEN OLD.id='e2' BEGIN SELECT RAISE(ABORT,'injected'); END",
      )
      expect(await runConsolidation(args)).toMatchObject({ failed: 1, written: 0 })
      expect((await store.browse()).total).toBe(2)
      expect((await store.browse({ status: "active" })).total).toBe(2)
      db.exec("DROP TRIGGER fail_link")
      expect(await runConsolidation(args)).toMatchObject({ failed: 0, written: 1 })
      expect((await store.browse({ status: "superseded" })).total).toBe(2)
    } finally {
      db.close()
    }
  })

  it.each(["consolidate", "reflect"])(
    "rejects %s output when a source changes during inference",
    async (mode) => {
      const store = makeStore()
      for (const r of [ep("e1", 7), ep("e2", 8)]) await store.put(r)
      const run = mode === "reflect" ? runReflection : runConsolidation
      const invoke = vi.fn(async () => {
        await store.update("e1", { content: "edited" })
        return { content: mode === "reflect" ? '{"insights":[]}' : '{"summary":"two runs"}' }
      })
      expect(
        await run({ store, config: CONFIG, now: NOW, io, createModel: async () => ({ invoke }) }),
      ).toMatchObject({ failed: 1, written: 0 })
      expect(invoke).toHaveBeenCalledOnce()
      expect((await store.browse()).total).toBe(2)
      expect((await store.get("e1"))?.content).toBe("edited")
    },
  )

  // Without this, superseded sources keep their slice of the per-namespace cap
  // budget forever (nothing else stamps an expiry on them), so the cap keeps
  // reaping rows even though the batch has already been compacted.
  it("stamps the default source TTL on every superseded source, and none on the summary", async () => {
    const store = makeStore()
    for (const r of [ep("e1", 7), ep("e2", 8)]) await store.put(r)
    const invoke = vi.fn(async () => ({ content: '{"summary":"two runs"}' }))
    await runConsolidation({
      store,
      config: CONFIG,
      now: NOW,
      io,
      createModel: async () => ({ invoke }),
    })
    const expected = new Date(Date.parse(NOW) + 7 * 86_400_000).toISOString()
    expect((await store.get("e1"))?.expiresAt).toBe(expected)
    expect((await store.get("e2"))?.expiresAt).toBe(expected)
    // The expiry rides alongside the supersede — it does not undo it.
    expect((await store.get("e1"))?.status).toBe("superseded")
    const summary = (await store.browse({ kind: "episodic" })).records.find((r) =>
      r.tags.includes("consolidated"),
    )
    expect(summary?.expiresAt).toBeUndefined() // no consolidate.ttlMs configured
  })
  it("honors a configured consolidate.sourceTtlMs", async () => {
    const store = makeStore()
    for (const r of [ep("e1", 7), ep("e2", 8)]) await store.put(r)
    const invoke = vi.fn(async () => ({ content: '{"summary":"two runs"}' }))
    await runConsolidation({
      store,
      config: { ...CONFIG, consolidate: { ...CONFIG.consolidate, sourceTtlMs: 3_600_000 } },
      now: NOW,
      io,
      createModel: async () => ({ invoke }),
    })
    expect((await store.get("e1"))?.expiresAt).toBe(
      new Date(Date.parse(NOW) + 3_600_000).toISOString(),
    )
  })
  it("isolates a failing batch and still processes the next", async () => {
    const store = makeStore()
    for (const r of [ep("a1", 7), ep("a2", 8)]) await store.put(r)
    for (const r of [
      { ...ep("b1", 7), namespace: "route=/b" },
      { ...ep("b2", 8), namespace: "route=/b" },
    ])
      await store.put(r)
    let call = 0
    const invoke = vi.fn(async () => {
      call += 1
      if (call === 1) throw new Error("model boom")
      return { content: '{"summary":"ok"}' }
    })
    const res = await runConsolidation({
      store,
      config: CONFIG,
      now: NOW,
      io,
      createModel: async () => ({ invoke }),
    })
    expect(res).toMatchObject({ batches: 2, written: 1, failed: 1 })
  })
  it("honors maxBatches", async () => {
    const store = makeStore()
    for (const ns of ["route=/a", "route=/b", "route=/c"]) {
      for (const d of [7, 8]) await store.put({ ...ep(`${ns}-${d}`, d), namespace: ns })
    }
    const invoke = vi.fn(async () => ({ content: '{"summary":"ok"}' }))
    const res = await runConsolidation({
      store,
      config: { ...CONFIG, maxBatches: 2 },
      now: NOW,
      io,
      createModel: async () => ({ invoke }),
    })
    expect(invoke).toHaveBeenCalledTimes(2)
    expect(res.written).toBe(2)
  })
  // `--max-batches 0` is an explicit off switch, not an absence of work. Printing
  // "nothing to consolidate" over a real backlog tells the operator their memory
  // is compacted when it is not, and hides the one line that would explain why.
  it("--max-batches 0 reports the deferred work instead of claiming there is none", async () => {
    const store = makeStore()
    for (const r of [ep("e1", 7), ep("e2", 8)]) await store.put(r)
    const invoke = vi.fn()
    const out: string[] = []
    const res = await runConsolidation({
      store,
      config: { ...CONFIG, maxBatches: 0 },
      now: NOW,
      io: { stdout: (m) => out.push(m), stderr: () => {} },
      createModel: async () => ({ invoke }),
    })
    expect(res).toMatchObject({ batches: 0, written: 0, failed: 0 })
    expect(invoke).not.toHaveBeenCalled()
    expect(out.join("\n")).toMatch(/1 more batch\(es\) not examined \(maxBatches\)/)
    expect(out.join("\n")).not.toMatch(/nothing to consolidate/)
  })
  it("still says nothing to consolidate when there is genuinely nothing", async () => {
    const store = makeStore()
    await store.put(ep("only", 7)) // below minBatchSize
    const out: string[] = []
    await runConsolidation({
      store,
      config: { ...CONFIG, maxBatches: 0 },
      now: NOW,
      io: { stdout: (m) => out.push(m), stderr: () => {} },
      createModel: async () => ({ invoke: vi.fn() }),
    })
    expect(out.join("\n")).toMatch(/nothing to consolidate/)
    expect(out.join("\n")).not.toMatch(/not examined/)
  })
  it("is idempotent — a second identical run writes no duplicate summary", async () => {
    const store = makeStore()
    for (const r of [ep("e1", 7), ep("e2", 8)]) await store.put(r)
    const invoke = vi.fn(async () => ({ content: '{"summary":"same"}' }))
    const args = { store, config: CONFIG, now: NOW, io, createModel: async () => ({ invoke }) }
    await runConsolidation(args)
    const second = await runConsolidation(args) // sources now superseded → nothing qualifies
    expect(second.batches).toBe(0)
    const summaries = (await store.browse({ kind: "episodic" })).records.filter((r) =>
      r.tags.includes("consolidated"),
    )
    expect(summaries.length).toBe(1)
  })
})

describe("runReflection", () => {
  it("writes candidate insights carrying the watermark and skips below threshold on re-run", async () => {
    const store = makeStore()
    for (const r of [ep("e1", 7), ep("e2", 8)]) await store.put(r)
    const invoke = vi.fn(async () => ({
      content: '{"insights":[{"insight":"fridays are risky","confidence":0.6,"tags":["ops"]}]}',
    }))
    const first = await runReflection({
      store,
      config: CONFIG,
      now: NOW,
      io,
      createModel: async () => ({ invoke }),
    })
    expect(first.written).toBe(1)
    const insights = (await store.browse({ kind: "reflection" })).records
    expect(insights[0]?.status).toBe("candidate")
    expect(insights[0]?.data.coveredUntil).toBe("2026-07-08T09:00:00.000Z")
    const second = await runReflection({
      store,
      config: CONFIG,
      now: NOW,
      io,
      createModel: async () => ({ invoke }),
    })
    expect(second.written).toBe(0) // watermark consumed the input
  })
  it("can reflect again after every candidate watermark was rejected", async () => {
    const store = makeStore()
    for (const r of [ep("e1", 7), ep("e2", 8)]) await store.put(r)
    const invoke = async () => ({
      content: '{"insights":[{"insight":"fridays are risky","confidence":0.6,"tags":[]}]}',
    })
    const args = { store, config: CONFIG, now: NOW, io, createModel: async () => ({ invoke }) }
    expect((await runReflection(args)).written).toBe(1)
    for (const row of (await store.browse({ kind: "reflection" })).records)
      await store.delete(row.id)
    expect(await runReflection(args)).toMatchObject({ written: 1, failed: 0 })
  })

  it("writes active insights when configured", async () => {
    const store = makeStore()
    for (const r of [ep("e1", 7), ep("e2", 8)]) await store.put(r)
    const invoke = vi.fn(async () => ({
      content: '{"insights":[{"insight":"x","confidence":0.5,"tags":[]}]}',
    }))
    await runReflection({
      store,
      config: { ...CONFIG, reflect: { ...CONFIG.reflect, writes: "auto" } },
      now: NOW,
      io,
      createModel: async () => ({ invoke }),
    })
    expect((await store.browse({ kind: "reflection" })).records[0]?.status).toBe("active")
  })
  it("keeps newer sibling rows out of the watermark window and both active scans", async () => {
    const store = makeStore()
    for (const namespace of ["route=/a", "route=/ab"]) {
      await store.put({ ...ep(`${namespace}-episode`, 7), namespace })
      await store.put({ ...ep(`${namespace}-fact`, 8), namespace, kind: "semantic" })
    }
    const watermark = {
      ...ep("covered", 8),
      kind: "reflection" as const,
      data: { coveredUntil: NOW },
    }
    await store.put(watermark)
    // A prefix-only scan fills all 200 slots before it reaches /a's watermark.
    for (let i = 0; i < 200; i++) {
      await store.put({ ...watermark, id: `sibling-${i}`, namespace: "route=/ab", updatedAt: NOW })
    }
    const fetched: Record<string, number> = {}
    const browse = store.browse
    vi.spyOn(store, "browse").mockImplementation(async (query = {}) => {
      const page = await browse(query)
      if (query.namespacePrefix === "route=/a") fetched[String(query.kind)] = page.records.length
      return page
    })
    const invoke = vi.fn(async () => ({ content: '{"insights":[]}' }))
    const result = await runReflection({
      store,
      config: CONFIG,
      namespacePrefix: "route=/a",
      now: NOW,
      io,
      createModel: async () => ({ invoke }),
    })
    expect.soft(fetched).toEqual({ reflection: 1, episodic: 1, semantic: 1 })
    expect.soft(invoke).not.toHaveBeenCalled()
    expect(result).toEqual({ batches: 0, written: 0, failed: 0 })
  })
  it("keeps sibling watermarks and inputs separate on a prefix-only adapter", async () => {
    const store = makeStore()
    const browse = store.browse
    vi.spyOn(store, "browse").mockImplementation(({ namespace: _ignored, ...query } = {}) =>
      browse(query),
    )
    for (const r of [ep("e1", 7), ep("e2", 8)]) await store.put(r)
    for (const r of [ep("b1", 7), ep("b2", 8)]) await store.put({ ...r, namespace: "route=/ab" })
    await store.put({
      id: "memory_rfl_sibling",
      kind: "reflection",
      namespace: "route=/ab",
      content: "a sibling insight",
      data: { coveredUntil: "2099-01-01T00:00:00.000Z" },
      source: { type: "tool", id: "reflect" },
      confidence: 0.9,
      tags: [],
      status: "active",
      createdAt: NOW,
      updatedAt: NOW,
      effectiveAt: NOW,
    })
    const prompts: string[] = []
    const invoke = vi.fn(async (p: string) => {
      prompts.push(p)
      return { content: '{"insights":[{"insight":"i","confidence":0.5,"tags":[]}]}' }
    })
    const res = await runReflection({
      store,
      config: CONFIG,
      now: NOW,
      io,
      createModel: async () => ({ invoke }),
    })
    // Guard 1 — /ab's 2099 watermark is not /a's: /a still reflects.
    expect(res).toMatchObject({ batches: 1, written: 1, failed: 0 })
    expect(invoke).toHaveBeenCalledTimes(1) // /ab itself IS silenced, by its own watermark
    const prompt = prompts[0] ?? ""
    expect(prompt).toContain("in namespace route=/a.")
    // Guard 2 — /ab's memories never enter /a's input.
    expect(prompt).toContain("run e1")
    expect(prompt).not.toContain("run b1")
    expect(prompt).not.toContain("run b2")
    expect(prompt).not.toContain("a sibling insight")
    const written = (await store.browse({ kind: "reflection", status: "candidate" })).records
    expect(written.map((r) => r.namespace)).toEqual(["route=/a"])
    expect(written[0]?.data.coveredUntil).toBe("2026-07-08T09:00:00.000Z")
  })
  it("stops browsing eligible namespaces once maxBatches is reached", async () => {
    const store = makeStore()
    for (let i = 0; i < 16; i++) {
      const namespace = `route=/team-${i}`
      await store.put({ ...ep(`episode-${i}`, 7), namespace })
      await store.put({ ...ep(`fact-${i}`, 8), namespace, kind: "semantic" })
    }
    const stats = vi.spyOn(store, "stats")
    const browse = vi.spyOn(store, "browse")
    const invoke = vi.fn(async () => ({
      content: '{"insights":[{"insight":"x","confidence":0.5,"tags":[]}]}',
    }))
    const result = await runReflection({
      store,
      config: { ...CONFIG, maxBatches: 1 },
      now: NOW,
      io,
      createModel: async () => ({ invoke }),
    })
    expect(result).toEqual({ batches: 1, written: 1, failed: 0 })
    expect(invoke).toHaveBeenCalledOnce()
    expect(stats).toHaveBeenCalledOnce()
    // One watermark lookup and at most one scan each for episodic and semantic inputs.
    expect(browse.mock.calls.length).toBeLessThanOrEqual(3)
    for (const [query] of browse.mock.calls) expect(query?.namespace).toBe("route=/team-0")
  })
  it("--max-batches 0 reports the deferred namespaces instead of claiming there is none", async () => {
    const store = makeStore()
    for (const r of [ep("e1", 7), ep("e2", 8)]) await store.put(r)
    const invoke = vi.fn()
    const out: string[] = []
    const res = await runReflection({
      store,
      config: { ...CONFIG, maxBatches: 0 },
      now: NOW,
      io: { stdout: (m) => out.push(m), stderr: () => {} },
      createModel: async () => ({ invoke }),
    })
    expect(res).toMatchObject({ batches: 0, written: 0, failed: 0 })
    expect(invoke).not.toHaveBeenCalled()
    expect(out.join("\n")).toMatch(/1 more namespace\(s\) not examined \(maxBatches\)/)
    expect(out.join("\n")).not.toMatch(/nothing to reflect on/)
  })
  it("still says nothing to reflect on when no namespace qualifies", async () => {
    const store = makeStore()
    await store.put(ep("only", 7)) // below minNewRecords
    const out: string[] = []
    await runReflection({
      store,
      config: CONFIG,
      now: NOW,
      io: { stdout: (m) => out.push(m), stderr: () => {} },
      createModel: async () => ({ invoke: vi.fn() }),
    })
    expect(out.join("\n")).toMatch(/nothing to reflect on/)
    expect(out.join("\n")).not.toMatch(/not examined/)
  })
  it("an empty insight list writes no insight", async () => {
    const store = makeStore()
    for (const r of [ep("e1", 7), ep("e2", 8)]) await store.put(r)
    const invoke = vi.fn(async () => ({ content: '{"insights":[]}' }))
    const res = await runReflection({
      store,
      config: CONFIG,
      now: NOW,
      io,
      createModel: async () => ({ invoke }),
    })
    expect(res).toMatchObject({ written: 0, failed: 0 })
    expect((await store.browse({ kind: "reflection", status: "active" })).total).toBe(0)
    expect((await store.browse({ kind: "reflection", status: "candidate" })).total).toBe(0)
  })
  // Without a watermark write, a namespace whose memories legitimately yield NO
  // durable insight is re-examined — and re-PAID for — on every single cron run,
  // forever. The pass is only cheap to re-run if it records that it happened.
  it("a zero-insight pass still advances the watermark, so the next pass makes no model call", async () => {
    const store = makeStore()
    for (const r of [ep("e1", 7), ep("e2", 8)]) await store.put(r)
    const invoke = vi.fn(async () => ({ content: '{"insights":[]}' }))
    const args = { store, config: CONFIG, now: NOW, io, createModel: async () => ({ invoke }) }
    const first = await runReflection(args)
    expect(first).toMatchObject({ batches: 1, written: 0, failed: 0 })
    expect(invoke).toHaveBeenCalledTimes(1)
    const second = await runReflection(args)
    expect(second).toMatchObject({ batches: 0, written: 0, failed: 0 })
    expect(invoke).toHaveBeenCalledTimes(1) // the pass was NOT re-paid
    // The sentinel carries the watermark and nothing else: `superseded` keeps it
    // out of active-only recall, so it can never surface as a fake "insight".
    const reflections = (await store.browse({ kind: "reflection" })).records
    expect(reflections.length).toBe(1)
    expect(reflections[0]?.status).toBe("superseded")
    expect(reflections[0]?.data.coveredUntil).toBe("2026-07-08T09:00:00.000Z")
    expect(reflections[0]?.id).toMatch(/^memory_rfl_pass_[0-9a-f]{16}$/)
  })
  it("a later zero-insight pass advances the watermark again as new records arrive", async () => {
    const store = makeStore()
    for (const r of [ep("e1", 7), ep("e2", 8)]) await store.put(r)
    const invoke = vi.fn(async () => ({ content: '{"insights":[]}' }))
    const args = { store, config: CONFIG, now: NOW, io, createModel: async () => ({ invoke }) }
    await runReflection(args)
    for (const r of [ep("e3", 9), ep("e4", 9)]) await store.put({ ...r, id: `${r.id}x` })
    const second = await runReflection(args)
    expect(second.batches).toBe(1) // fresh records cross the threshold again
    const covered = (await store.browse({ kind: "reflection" })).records.map(
      (r) => r.data.coveredUntil,
    )
    expect(covered).toContain("2026-07-09T09:00:00.000Z")
  })
})
