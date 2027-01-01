import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterEach, expect, test } from "vitest"

import { collectToolScopeIssues } from "../src/lib/runtime/collect-tool-scope-errors.js"

const manifest = {
  appRoot: "/app",
  routes: [
    {
      kind: "agent",
      pathname: "/research",
      entryFile: "/app/src/app/research/index.ts",
      routeDir: "/app/src/app/research",
    },
  ],
} as never

test("flags an unknown tool name in a route's scope", async () => {
  const result = await collectToolScopeIssues(manifest, {
    loadScope: async () => ({ allow: ["serch"] }),
    routeLocalToolNames: async () => ["search"],
  })
  expect(result.errors.join("\n")).toMatch(/\/research.*unknown tool.*serch/s)
})

test("accepts a built-in capability tool name", async () => {
  const result = await collectToolScopeIssues(manifest, {
    loadScope: async () => ({ allow: ["readFile"] }),
    routeLocalToolNames: async () => ["search"],
  })
  expect(result.errors).toEqual([])
})

test("ignores routes with no scope", async () => {
  const result = await collectToolScopeIssues(manifest, {
    loadScope: async () => undefined,
    routeLocalToolNames: async () => ["search"],
  })
  expect(result.errors).toEqual([])
})

test("flags an unknown tool name in approve", async () => {
  const result = await collectToolScopeIssues(manifest, {
    loadScope: async () => ({ approve: ["deployPord"] }),
    routeLocalToolNames: async () => ["deployProd"],
  })
  expect(result.errors.join("\n")).toMatch(/\/research.*unknown tool.*deployPord/s)
})

test("warns when approve names an internally-gated workspace tool", async () => {
  const result = await collectToolScopeIssues(manifest, {
    loadScope: async () => ({ approve: ["runBash"] }),
    routeLocalToolNames: async () => [],
  })
  expect(result.errors).toEqual([])
  expect(result.warnings.join("\n")).toMatch(/\/research.*runBash.*already gated/s)
})

test("treats editFile as a known, internally-gated workspace tool", async () => {
  const result = await collectToolScopeIssues(manifest, {
    loadScope: async () => ({ allow: ["editFile"], approve: ["editFile"] }),
    routeLocalToolNames: async () => [],
  })
  expect(result.errors).toEqual([])
  expect(result.warnings.join("\n")).toMatch(/\/research.*editFile.*already gated/s)
})

test("warns when approve names editFile that a writeFile deny withholds", async () => {
  const result = await collectToolScopeIssues(manifest, {
    loadScope: async () => ({ deny: ["writeFile"], approve: ["deployProd", "editFile"] }),
    routeLocalToolNames: async () => ["deployProd"],
  })
  expect(result.errors).toEqual([])
  expect(result.warnings.join("\n")).toMatch(/editFile.*denying writeFile also withholds/s)

  const optedIn = await collectToolScopeIssues(manifest, {
    loadScope: async () => ({ deny: ["writeFile"], allow: ["editFile"], approve: ["deployProd"] }),
    routeLocalToolNames: async () => ["deployProd"],
  })
  expect(optedIn.warnings).toEqual([])
})

test("warns when approve intersects deny (dead entry)", async () => {
  const result = await collectToolScopeIssues(manifest, {
    loadScope: async () => ({ deny: ["deployProd"], approve: ["deployProd"] }),
    routeLocalToolNames: async () => ["deployProd"],
  })
  expect(result.errors).toEqual([])
  expect(result.warnings.join("\n")).toMatch(/\/research.*deployProd.*deny/s)
})

test.each([
  { allow: ["task"] },
  { deny: ["task"] },
  { approve: ["task"] },
  { constrain: { task: () => true } },
])("leaves reserved task references to delegation validation", async (scope) => {
  const result = await collectToolScopeIssues(manifest, {
    loadScope: async () => scope,
    routeLocalToolNames: async () => [],
  })
  expect(result).toEqual({ errors: [], warnings: [] })
})

test("clean approve produces no issues", async () => {
  const result = await collectToolScopeIssues(manifest, {
    loadScope: async () => ({ approve: ["deployProd"] }),
    routeLocalToolNames: async () => ["deployProd"],
  })
  expect(result.errors).toEqual([])
  expect(result.warnings).toEqual([])
})

const subagentManifest = {
  appRoot: "/app",
  routes: [
    {
      kind: "agent",
      pathname: "/research/subagents/researcher",
      entryFile: "/app/src/app/research/subagents/researcher/index.ts",
      routeDir: "/app/src/app/research/subagents/researcher",
    },
  ],
} as never

test("warns when a subagent route approves a withheld capability tool", async () => {
  const result = await collectToolScopeIssues(subagentManifest, {
    loadScope: async () => ({ approve: ["writeTodos"] }),
    routeLocalToolNames: async () => [],
  })
  expect(result.errors).toEqual([])
  expect(result.warnings.join("\n")).toMatch(
    /\/research\/subagents\/researcher.*writeTodos.*withhold capability tools/s,
  )
})

test("does not warn when a subagent route both allows and approves a capability tool", async () => {
  const result = await collectToolScopeIssues(subagentManifest, {
    loadScope: async () => ({ allow: ["writeTodos"], approve: ["writeTodos"] }),
    routeLocalToolNames: async () => [],
  })
  expect(result.errors).toEqual([])
  expect(result.warnings).toEqual([])
})

test("subagent task references are left to delegation validation", async () => {
  const result = await collectToolScopeIssues(subagentManifest, {
    loadScope: async () => ({ approve: ["task"] }),
    routeLocalToolNames: async () => [],
  })
  expect(result).toEqual({ errors: [], warnings: [] })
})

test("subagent approving an internally-gated tool draws ONLY the already-gated warning", async () => {
  // Warning 1 (redundant, already gated) and the subagent-withheld warning must
  // not co-fire with contradictory advice: "add it to allow" is wrong for a
  // tool whose approve entry is redundant either way.
  const result = await collectToolScopeIssues(subagentManifest, {
    loadScope: async () => ({ approve: ["runBash"] }),
    routeLocalToolNames: async () => [],
  })
  expect(result.errors).toEqual([])
  expect(result.warnings).toHaveLength(1)
  expect(result.warnings[0]).toMatch(/already gated/)
})

test("warns when approve lists remember while memory writes mode is ask", async () => {
  const result = await collectToolScopeIssues(
    manifest,
    {
      loadScope: async () => ({ approve: ["remember"] }),
      routeLocalToolNames: async () => ["remember"],
    },
    { memoryWrites: "ask" },
  )
  expect(result.errors).toEqual([])
  expect(result.warnings.some((w) => w.includes('approve lists "remember"'))).toBe(true)
})

test("does not warn about remember when writes mode is not ask", async () => {
  const result = await collectToolScopeIssues(
    manifest,
    {
      loadScope: async () => ({ approve: ["remember"] }),
      routeLocalToolNames: async () => ["remember"],
    },
    { memoryWrites: "auto" },
  )
  expect(result.warnings.some((w) => w.includes('approve lists "remember"'))).toBe(false)
})

test("does not warn about remember when no memoryWrites opts are passed", async () => {
  const result = await collectToolScopeIssues(manifest, {
    loadScope: async () => ({ approve: ["remember"] }),
    routeLocalToolNames: async () => ["remember"],
  })
  expect(result.warnings.some((w) => w.includes('approve lists "remember"'))).toBe(false)
})

test("flags an unknown tool name in constrain", async () => {
  const result = await collectToolScopeIssues(manifest, {
    loadScope: async () => ({ constrain: { deployPord: () => true } }),
    routeLocalToolNames: async () => ["deployProd"],
  })
  expect(result.errors.join("\n")).toMatch(/\/research.*unknown tool.*deployPord/s)
})

test("warns when a tool is in both approve and constrain (constrain wins)", async () => {
  const result = await collectToolScopeIssues(manifest, {
    loadScope: async () => ({ approve: ["deployProd"], constrain: { deployProd: () => true } }),
    routeLocalToolNames: async () => ["deployProd"],
  })
  expect(result.errors).toEqual([])
  expect(result.warnings.join("\n")).toMatch(/\/research.*deployProd.*constrain/s)
})

test("clean constrain produces no issues", async () => {
  const result = await collectToolScopeIssues(manifest, {
    loadScope: async () => ({ constrain: { deployProd: () => true } }),
    routeLocalToolNames: async () => ["deployProd"],
  })
  expect(result.errors).toEqual([])
  expect(result.warnings).toEqual([])
})

test("flags an authored tool that uses the reserved client_ prefix, scope or not", async () => {
  const result = await collectToolScopeIssues(manifest, {
    loadScope: async () => undefined,
    routeLocalToolNames: async () => ["search", "client_lookup"],
  })
  expect(result.errors.join("\n")).toMatch(
    /\/research.*"client_lookup".*reserved "client_" prefix/s,
  )
  expect(result.errors.join("\n")).not.toMatch(/"search"/)
})

test("does not flag a tool that merely contains client_", async () => {
  const result = await collectToolScopeIssues(manifest, {
    loadScope: async () => undefined,
    routeLocalToolNames: async () => ["get_client_record"],
  })
  expect(result.errors).toEqual([])
})

test("accepts the every-call object form of an approve entry", async () => {
  const result = await collectToolScopeIssues(manifest, {
    loadScope: async () => ({ approve: [{ tool: "deployProd", allowAlways: false }] }),
    routeLocalToolNames: async () => ["deployProd"],
  })
  expect(result.errors).toEqual([])
  expect(result.warnings).toEqual([])
})

test("flags an unknown tool name in the object form of approve", async () => {
  const result = await collectToolScopeIssues(manifest, {
    loadScope: async () => ({ approve: [{ tool: "deployPord", allowAlways: false }] }),
    routeLocalToolNames: async () => ["deployProd"],
  })
  expect(result.errors.join("\n")).toMatch(/\/research.*unknown tool.*deployPord/s)
})

test("flags a malformed approve entry", async () => {
  const result = await collectToolScopeIssues(manifest, {
    loadScope: async () => ({ approve: [{ name: "deployProd" }] as never }),
    routeLocalToolNames: async () => ["deployProd"],
  })
  expect(result.errors.join("\n")).toMatch(
    /\/research.*approve entries must be a tool name or \{ tool: "name", allowAlways: false \}.*"name":"deployProd"/s,
  )
})

test("warns when an object approve entry does not set allowAlways: false", async () => {
  const result = await collectToolScopeIssues(manifest, {
    loadScope: async () => ({ approve: [{ tool: "deployProd", allowAlways: true }] as never }),
    routeLocalToolNames: async () => ["deployProd"],
  })
  expect(result.errors).toEqual([])
  expect(result.warnings.join("\n")).toMatch(
    /\/research.*"deployProd".*behaves like the bare name/s,
  )
})

test("runs the overlap warnings for the object form too (approve + deny)", async () => {
  const result = await collectToolScopeIssues(manifest, {
    loadScope: async () => ({
      deny: ["deployProd"],
      approve: [{ tool: "deployProd", allowAlways: false }],
    }),
    routeLocalToolNames: async () => ["deployProd"],
  })
  expect(result.warnings.join("\n")).toMatch(/approve lists "deployProd" but deny revokes it/)
})

test("warns that an every-call approve entry has no effect when constrain also names the tool", async () => {
  const result = await collectToolScopeIssues(manifest, {
    loadScope: async () => ({
      approve: [{ tool: "deployProd", allowAlways: false }],
      constrain: { deployProd: () => true },
    }),
    routeLocalToolNames: async () => ["deployProd"],
  })
  expect(result.errors).toEqual([])
  expect(result.warnings.join("\n")).toMatch(
    /\/research.*"deployProd".*allowAlways: false.*constrain wins.*still offers "always"/s,
  )
})

// Files or results that need a built-in tool the route's scope withholds.
const apps: string[] = []
afterEach(() => {
  for (const app of apps.splice(0)) rmSync(app, { force: true, recursive: true })
})

/** The warnings for one agent whose folder (and app) holds `files`. */
async function warningsFor(options: {
  readonly routeDir: "desk" | "desk/subagents/helper"
  readonly files: readonly string[]
  readonly scope?: object
  readonly tools?: readonly string[]
  readonly toolOutput?: object
}) {
  const appRoot = mkdtempSync(join(tmpdir(), "b4-check-withheld-"))
  apps.push(appRoot)
  const routeDir = join(appRoot, "src/app", options.routeDir)
  mkdirSync(routeDir, { recursive: true })
  for (const file of options.files) {
    const path = join(file.startsWith("workspace/") ? appRoot : routeDir, file)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, "x")
  }
  const pathname = `/${options.routeDir}`
  const route = { id: pathname, kind: "agent", pathname, entryFile: "index.ts", routeDir }
  const { errors, warnings } = await collectToolScopeIssues(
    { appRoot, routes: [route] } as never,
    {
      loadScope: async () => options.scope ?? {},
      routeLocalToolNames: async () => options.tools ?? [],
    },
    { ...(options.toolOutput ? { toolOutput: options.toolOutput } : {}) },
  )
  expect(errors).toEqual([])
  return warnings
}
const SUBAGENT = "desk/subagents/helper"
const SKILL = "skills/cite/SKILL.md"

test("warns about a subagent's skills/ when readSkill is withheld", async () => {
  const warnings = await warningsFor({ routeDir: SUBAGENT, files: [SKILL] })
  expect(warnings).toHaveLength(1)
  expect(warnings[0]).toMatch(
    /^⚠ \/desk\/subagents\/helper: has skills\/.*never told about its skills.*Add "readSkill" to tools\.allow/s,
  )
  const allowed = { routeDir: SUBAGENT, files: [SKILL], scope: { allow: ["readSkill"] } } as const
  expect(await warningsFor(allowed)).toEqual([])
})

test("notes that a subagent's plan.md is read-only without writeTodos", async () => {
  const warnings = await warningsFor({ routeDir: SUBAGENT, files: ["plan.md"] })
  expect(warnings).toHaveLength(1)
  expect(warnings[0]).toMatch(
    /^ℹ .*the plan is read-only for this agent.*Add "writeTodos" to tools\.allow/s,
  )
})

test("warns a main agent only when it denies the tool", async () => {
  const files = [SKILL, "plan.md"]
  expect(await warningsFor({ routeDir: "desk", files })).toEqual([])
  const denied = await warningsFor({
    routeDir: "desk",
    files,
    scope: { deny: ["readSkill", "writeTodos"] },
  })
  expect(denied).toHaveLength(2)
  expect(denied[0]).toContain('Remove "readSkill" from tools.deny')
  expect(denied[1]).toContain('Remove "writeTodos" from tools.deny')
})

test("warns when long results are offloaded and readFile is withheld", async () => {
  const app = { routeDir: SUBAGENT, files: ["workspace/notes.md"], tools: ["search"] } as const
  const warnings = await warningsFor(app)
  expect(warnings).toHaveLength(1)
  expect(warnings[0]).toMatch(/a long result from "search".*only gets the preview/s)
  expect(warnings[0]).toContain('Add "readFile" to tools.allow')
  expect(warnings[0]).toContain("toolOutput.offloadThresholdChars")

  // Nothing is offloaded, or the agent can read it back.
  expect(await warningsFor({ ...app, files: [] })).toEqual([])
  expect(await warningsFor({ ...app, tools: [] })).toEqual([])
  expect(await warningsFor({ ...app, scope: { allow: ["readFile"] } })).toEqual([])
  expect(await warningsFor({ ...app, toolOutput: { noOffloadTools: ["search"] } })).toEqual([])
  const never = { offloadThresholdChars: Number.POSITIVE_INFINITY }
  expect(await warningsFor({ ...app, toolOutput: never })).toEqual([])
})

test("warns about long runBash output for a main agent that denies readFile", async () => {
  const warnings = await warningsFor({
    routeDir: "desk",
    files: ["workspace/notes.md"],
    scope: { deny: ["readFile"] },
  })
  expect(warnings).toHaveLength(1)
  expect(warnings[0]).toMatch(/"runBash".*Remove "readFile" from tools\.deny/s)
})
