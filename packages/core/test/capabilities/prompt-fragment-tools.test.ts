import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import type {
  CapabilityMarker,
  CapabilityMarkerContext,
  MemoryContext,
  PromptFragment,
} from "../../src/index.ts"
import * as core from "../../src/index.ts"
import { nodeMarkerFs } from "../../src/node-marker-fs.ts"

const { BUILT_IN_TOOL_NAMES, promptFragmentForTools } = core

/** Every built-in capability: the package exports each as `create<Name>Marker`. */
const MARKERS = Object.entries(core)
  .filter(([name]) => /^create\w+Marker$/.test(name))
  .map(([, create]) => (create as () => CapabilityMarker)())

/** One route and app with everything that turns a built-in capability on. */
const FILES = {
  "workspace/AGENTS.md": "House rule.",
  "route/plan.md": "- [ ] Find the source\n- [x] Read the question\n",
  "route/memory.md": "Route fact.",
  "route/skills/cite/SKILL.md": "---\ndescription: How to cite.\n---\n\nUse brackets.\n",
}
const memory = {
  store: {
    search: async () => [{ id: "memory_1", content: "The user prefers tabs", updatedAt: "now" }],
  },
  namespace: "route=/r",
  writes: "auto",
  defined: { kind: "semantic", scope: ["route"] },
  validate: (value: unknown) => ({ ok: true, value }),
  now: () => "2026-01-01T00:00:00.000Z",
} as unknown as MemoryContext

let appRoot: string
let routeDir: string
let context: CapabilityMarkerContext

beforeEach(() => {
  appRoot = mkdtempSync(join(tmpdir(), "b4-prompt-tools-"))
  routeDir = join(appRoot, "route")
  for (const [path, content] of Object.entries(FILES)) {
    mkdirSync(dirname(join(appRoot, path)), { recursive: true })
    writeFileSync(join(appRoot, path), content)
  }
  context = {
    appRoot,
    descriptor: undefined,
    markerFs: nodeMarkerFs,
    memory,
    routeManifest: { appRoot, routes: [] },
    subagentRegistry: [
      {
        name: "reader",
        routeId: "/reader",
        source: "convention",
        description: "Reads.",
        rule: { action: "allow" },
      },
    ],
  }
})
afterEach(() => rmSync(appRoot, { recursive: true, force: true }))

async function load(marker: CapabilityMarker) {
  // A new capability needs whatever turns it on added to the fixture above.
  expect(await marker.detect(routeDir, context), `${marker.name} is on`).toBe(true)
  return marker.load(routeDir, context)
}

const todos = [{ content: "Find the source", status: "pending" }]

/** The text an agent with these tools gets, from both renderers. */
async function textFor(fragment: PromptFragment | undefined, tools: Iterable<string>) {
  const fitted = fragment && promptFragmentForTools(fragment, new Set(tools))
  if (!fitted) return ""
  return [fitted.render({ todos }), await fitted.renderAsync?.({ todos })]
    .filter(Boolean)
    .join("\n")
}

/** Known tool names in the text, plus anything written as a call, `name(`. */
function toolsNamedIn(text: string, known: Iterable<string>): string[] {
  const calls = [...text.matchAll(/\b([A-Za-z_]\w*)\(/g)].map((match) => match[1] as string)
  // "task" is also an ordinary word, so it only counts when written as code.
  const names = [...known].filter((name) =>
    new RegExp(name === "task" ? "`task\\b" : `\\b${name}\\b`).test(text),
  )
  return [...new Set([...calls, ...names])].sort()
}

describe("every built-in capability's prompt text", () => {
  it("covers the capabilities the package exports", () => {
    expect(MARKERS.map(({ name }) => name).sort()).toEqual([
      "agents-md",
      "memory",
      "memory-md",
      "planning",
      "skills",
      "subagents",
      "workspace",
    ])
  })

  it.each(MARKERS.map((marker) => [marker.name, marker] as const))(
    "%s names only tools the agent has, whichever tools it has",
    async (_name, marker) => {
      const { promptFragment, tools = [] } = await load(marker)
      const all = new Set([...BUILT_IN_TOOL_NAMES, ...tools.map(({ name }) => name)])
      const toolSets = [
        all,
        new Set<string>(),
        ...[...all].map((name) => new Set([name])),
        ...[...all].map((name) => new Set([...all].filter((other) => other !== name))),
      ]
      for (const has of toolSets) {
        const named = toolsNamedIn(await textFor(promptFragment, has), all)
        expect(named.filter((name) => !has.has(name))).toEqual([])
      }
      // The full text says it names exactly the tools it names.
      const full = toolsNamedIn(await textFor(promptFragment, all), all)
      expect([...(promptFragment?.namesTools ?? [])].sort()).toEqual(full)
    },
  )
})

describe("without the tool", () => {
  const withNone = async (create: () => CapabilityMarker, patch?: Partial<typeof context>) => {
    context = { ...context, ...patch }
    return textFor((await load(create())).promptFragment, [])
  }

  it("the plan is shown as read-only", async () => {
    expect(await withNone(core.createPlanningMarker)).toBe(
      "# Planning\n\nThis is the plan for the work. Follow it. You cannot update it.\n\n" +
        "Current plan:\n- [pending] Find the source",
    )
  })

  it("an empty plan adds nothing", async () => {
    const { promptFragment } = await load(core.createPlanningMarker())
    const fitted = promptFragment && promptFragmentForTools(promptFragment, new Set())
    expect(fitted?.render({ todos: [] })).toBe("")
  })

  it("the skills list is left out", async () => {
    expect(await withNone(core.createSkillsMarker)).toBe("")
  })

  it("workspace/AGENTS.md keeps its content, and loses the instruction to update it", async () => {
    const text = await withNone(core.createAgentsMdMarker)
    expect(text).toContain("# Memory")
    expect(text).toContain("House rule.")
    expect(text).not.toContain("Update it")
  })

  it("read-only AGENTS.md guidance is the same with and without tools", async () => {
    const text = await withNone(core.createAgentsMdMarker, { agentsMd: { writable: false } })
    expect(text).toContain("# Project guidance")
    expect(text).toContain("House rule.")
  })

  it("stored memories are still listed, and still refreshed each turn", async () => {
    let content = "first"
    const store = { search: async () => [{ id: "memory_1", content, updatedAt: "now" }] }
    context = { ...context, memory: { ...memory, store } as unknown as MemoryContext }
    const { promptFragment } = await load(core.createMemoryMarker())
    const fitted = promptFragment && promptFragmentForTools(promptFragment, new Set())
    expect(fitted?.render({})).toContain("- memory_1: first")
    content = "second"
    expect(await fitted?.renderAsync?.({})).toContain("- memory_1: second")
  })
})

describe("promptFragmentForTools", () => {
  const fragment = (text: string, rest: Partial<PromptFragment> = {}): PromptFragment => ({
    placement: "after_user_prompt",
    render: () => text,
    ...rest,
  })

  it("keeps a fragment that names no tools", () => {
    const plain = fragment("plain")
    expect(promptFragmentForTools(plain, new Set())).toBe(plain)
  })

  it("needs every named tool, and checks the replacement the same way", () => {
    const last = fragment("neither")
    const middle = fragment("b", { namesTools: ["b"], withoutTools: last })
    const first = fragment("a and b", { namesTools: ["a", "b"], withoutTools: middle })
    expect(promptFragmentForTools(first, new Set(["a", "b"]))).toBe(first)
    expect(promptFragmentForTools(first, new Set(["b"]))).toBe(middle)
    expect(promptFragmentForTools(first, new Set(["a"]))).toBe(last)
  })
})
