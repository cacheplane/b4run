import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { sqliteMemoryStore } from "@b4run/memory"
import { afterEach, expect, it, vi } from "vitest"
import { runMemoryCommand } from "../src/commands/memory.ts"

const invoke = vi.fn<() => Promise<{ content: string; usage_metadata?: unknown }>>()
vi.mock("@langchain/openai", () => ({
  ChatOpenAI: class {
    invoke = invoke
  },
}))

const noInsights = { content: '{"insights":[]}' }
const dirs: string[] = []
afterEach(async () => {
  invoke.mockReset()
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

async function setup(namespaces = 1) {
  const cwd = await mkdtemp(join(tmpdir(), "b4-distill-usage-"))
  dirs.push(cwd)
  const store = sqliteMemoryStore({ path: join(cwd, ".b4/memory.sqlite") })
  const at = "2026-07-06T09:00:00.000Z"
  for (let n = 0; n < namespaces; n++) {
    for (let i = 0; i < 10; i++) {
      const id = `e-${n}-${i}`
      await store.put({
        id,
        namespace: `route=/private-${n}`,
        content: `private episode ${id}`,
        kind: "episodic",
        status: "active",
        source: { type: "run", id },
        tags: [],
        confidence: 1,
        data: {},
        createdAt: at,
        updatedAt: at,
      })
    }
  }
  const out: string[] = []
  const io = { stdout: (line: string) => out.push(line), stderr: () => {} }
  return {
    run: (...args: string[]) => runMemoryCommand(args, { cwd }, io),
    out,
    summary() {
      expect(out.filter((line) => line.startsWith("{"))).toHaveLength(1)
      return JSON.parse(out.at(-1) ?? "")
    },
  }
}

it("aggregates usage even for zero insights and preserves the watermark", async () => {
  const { run, out, summary } = await setup(2)
  invoke
    .mockResolvedValueOnce({ ...noInsights, usage_metadata: { input_tokens: 5, output_tokens: 2 } })
    .mockResolvedValueOnce({ ...noInsights, usage_metadata: { input_tokens: 7, output_tokens: 0 } })
  await run("reflect", "--usage")
  expect(out.join("")).toContain("2 batch(es), 0 written, 0 failed")
  expect(summary()).toEqual({
    command: "reflect",
    invocations: 2,
    inputTokens: { total: 12, missing: 0 },
    outputTokens: { total: 2, missing: 0 },
  })
  out.length = 0
  await run("reflect", "--usage", "--provider", "invalid")
  expect(summary().invocations).toBe(0)
  expect(invoke).toHaveBeenCalledTimes(2)
})

it("counts rejected invocations and retains usage before parsing a bad reply", async () => {
  const { run, summary } = await setup(2)
  invoke.mockRejectedValueOnce(new Error("unavailable")).mockResolvedValueOnce({
    content: "bad JSON",
    usage_metadata: { input_tokens: 7, output_tokens: 3 },
  })
  await expect(run("reflect", "--usage")).rejects.toThrow("2 failed batch(es)")
  expect(summary()).toEqual({
    command: "reflect",
    invocations: 2,
    inputTokens: { total: 7, missing: 1 },
    outputTokens: { total: 3, missing: 1 },
  })
})

it("distinguishes a reported zero from missing and invalid counts per field", async () => {
  const { run, summary } = await setup(4)
  invoke
    .mockResolvedValueOnce(noInsights)
    .mockResolvedValueOnce({ ...noInsights, usage_metadata: { input_tokens: 0 } })
    .mockResolvedValueOnce({
      ...noInsights,
      usage_metadata: { input_tokens: -1, output_tokens: "private" },
    })
    .mockResolvedValueOnce({
      ...noInsights,
      usage_metadata: { input_tokens: NaN, output_tokens: 1.2 },
    })
  await run("reflect", "--usage")
  expect(summary()).toEqual({
    command: "reflect",
    invocations: 4,
    inputTokens: { total: 0, missing: 3 },
    outputTokens: { total: null, missing: 4 },
  })
})

it("also reports usage for consolidation", async () => {
  const { run, summary } = await setup()
  invoke.mockResolvedValue({ content: '{"summary":"ok"}', usage_metadata: { output_tokens: 3 } })
  await run("consolidate", "--usage")
  expect(summary()).toEqual({
    command: "consolidate",
    invocations: 1,
    inputTokens: { total: null, missing: 1 },
    outputTokens: { total: 3, missing: 0 },
  })
})

it("reports a dry run without constructing a model", async () => {
  const { run, summary } = await setup()
  await run("reflect", "--usage", "--dry-run", "--provider", "invalid")
  expect(summary()).toEqual({
    command: "reflect",
    invocations: 0,
    inputTokens: { total: null, missing: 0 },
    outputTokens: { total: null, missing: 0 },
  })
  expect(invoke).not.toHaveBeenCalled()
})

it("leaves ordinary runs alone when --usage is absent", async () => {
  const { run, out } = await setup()
  const read = vi.fn()
  invoke.mockResolvedValueOnce({
    ...noInsights,
    get usage_metadata() {
      return read()
    },
  })
  await run("reflect")
  expect(read).not.toHaveBeenCalled()
  expect(out).toHaveLength(2)
  expect(out.at(-1)).toBe("reflect: 1 batch(es), 0 written, 0 failed\n")
})

it("keeps valid replies and counts when other metadata cannot be read", async () => {
  const { run, summary } = await setup(2)
  invoke.mockResolvedValueOnce({
    ...noInsights,
    get usage_metadata() {
      throw new Error("unreadable metadata")
    },
  })
  invoke.mockResolvedValueOnce({
    ...noInsights,
    usage_metadata: {
      get input_tokens() {
        throw new Error("unreadable input count")
      },
      output_tokens: 7,
    },
  })
  await run("reflect", "--usage")
  expect(summary()).toEqual({
    command: "reflect",
    invocations: 2,
    inputTokens: { total: null, missing: 2 },
    outputTokens: { total: 7, missing: 1 },
  })
})
