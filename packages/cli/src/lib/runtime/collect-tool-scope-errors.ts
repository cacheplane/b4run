import { existsSync } from "node:fs"
import { join } from "node:path"
import type {
  B4Config,
  CapabilityMarkerContext,
  MemoryWritesMode,
  RouteDefinition,
  RouteManifest,
} from "@b4run/core"
import {
  BUILT_IN_TOOL_NAMES,
  CLIENT_TOOL_PREFIX,
  createPlanningMarker,
  createSkillsMarker,
  impliedToolDenials,
  resolveToolScope,
} from "@b4run/core"
import { nodeMarkerFs } from "@b4run/core/node"
import { type ApproveEntry, isB4Agent, normalizeApproveEntries } from "@b4run/sdk"

import { exemptToolSet } from "./execute-route-core.js"
import { type NormalizedRouteModule, normalizeRouteModule } from "./load-route-kind.js"
import { discoverToolDefinitions } from "./tool-discovery.js"

interface ToolScopeShape {
  readonly allow?: readonly string[]
  readonly deny?: readonly string[]
  readonly approve?: readonly ApproveEntry[]
  readonly constrain?: Readonly<Record<string, unknown>>
}

export interface ToolScopeIssues {
  readonly errors: readonly string[]
  readonly warnings: readonly string[]
}

/** Workspace tools with their own pattern-aware internal gates (bash/path). */
const INTERNALLY_GATED = new Set(["runBash", "readFile", "writeFile", "editFile", "listDir"])

const BUILT_IN_TOOL_NAME_SET = new Set(BUILT_IN_TOOL_NAMES)

/** A route is a subagent when it lives under a `<parent>/subagents/<name>` directory (see
 * the `subagents` capability marker's `findConventionSubagents` in
 * packages/core/src/capabilities/built-in/subagents.ts, which uses the same convention).
 * Path heuristic only: a top-level route whose own segment is literally named
 * "subagents/<name>" would match too and draw a spurious (non-fatal) warning —
 * accepted for a best-effort check; actual dispatch relationships are only
 * known at composition time. */
function isSubagentRoute(routeDir: string): boolean {
  return /\/subagents\/[^/]+$/.test(routeDir)
}

interface Deps {
  /** The agent's `tools`, `{}` when it sets none, undefined when the route is not an `agent()`. */
  loadScope: (entryFile: string, appRoot: string) => Promise<ToolScopeShape | undefined>
  routeLocalToolNames: (appRoot: string, routeDir: string) => Promise<readonly string[]>
}

const defaultDeps: Deps = {
  loadScope: async (entryFile, appRoot) => {
    let normalized: NormalizedRouteModule
    try {
      normalized = await normalizeRouteModule(entryFile, appRoot)
    } catch {
      return undefined // load failures surfaced elsewhere
    }
    if (!isB4Agent(normalized.entry)) return undefined
    const entry = normalized.entry as { tools?: ToolScopeShape }
    return entry.tools ?? {}
  },
  routeLocalToolNames: async (appRoot, routeDir) => {
    const defs = await discoverToolDefinitions({ appRoot, routeDir })
    return defs.map((d) => d.name)
  },
}

/**
 * Warn when a route's files or results need a built-in tool its scope
 * withholds. Nothing fails at run time: the agent just never hears about its
 * skills, sees its plan as read-only, or gets only the preview of a long result.
 */
async function collectWithheldToolWarnings(args: {
  readonly appRoot: string
  readonly localToolNames: readonly string[]
  readonly manifest: RouteManifest
  readonly route: RouteDefinition
  readonly scope: ToolScopeShape
  readonly toolOutput: B4Config["toolOutput"]
}): Promise<readonly string[]> {
  const { appRoot, localToolNames, manifest, route, scope, toolOutput } = args
  const local = new Set(localToolNames)
  const builtIns = BUILT_IN_TOOL_NAMES.filter((name) => !local.has(name))
  const known = (name: string) => local.has(name) || builtIns.includes(name)
  // The runtime's own rule. Unknown names are reported as errors separately.
  const kept = resolveToolScope(
    [
      ...localToolNames.map((name) => ({ name, origin: "authored" as const })),
      ...builtIns.map((name) => ({ name, origin: "capability" as const })),
    ],
    { allow: (scope.allow ?? []).filter(known), deny: (scope.deny ?? []).filter(known) },
    { isSubagent: isSubagentRoute(route.routeDir), routeId: route.id },
  )
  const howToKeep = (name: string) =>
    scope.deny?.includes(name) ? `Remove "${name}" from tools.deny` : `Add "${name}" to tools.allow`

  const context: CapabilityMarkerContext = {
    appRoot,
    descriptor: undefined,
    markerFs: nodeMarkerFs,
    routeManifest: manifest,
  }
  const warnings: string[] = []
  if (!kept.has("readSkill") && (await createSkillsMarker().detect(route.routeDir, context))) {
    warnings.push(
      `⚠ ${route.pathname}: has skills/, but this agent doesn't have the "readSkill" tool, ` +
        `so it is never told about its skills. ${howToKeep("readSkill")} to let it use them.`,
    )
  }
  if (!kept.has("writeTodos") && (await createPlanningMarker().detect(route.routeDir, context))) {
    warnings.push(
      `ℹ ${route.pathname}: the plan is read-only for this agent, because it doesn't have the ` +
        `"writeTodos" tool. ${howToKeep("writeTodos")} to let it update plan.md's list.`,
    )
  }
  // Offloading is on whenever the app has a workspace/ directory. Of the
  // built-in tools, only runBash returns output of any length.
  if (!kept.has("readFile") && existsSync(join(appRoot, "workspace"))) {
    const exempt = exemptToolSet(toolOutput?.noOffloadTools)
    const offloaded = [...localToolNames, "runBash"].filter(
      (name, index, all) => kept.has(name) && !exempt.has(name) && all.indexOf(name) === index,
    )
    if (offloaded.length > 0 && toolOutput?.offloadThresholdChars !== Number.POSITIVE_INFINITY) {
      warnings.push(
        `⚠ ${route.pathname}: a long result from ${offloaded.map((name) => `"${name}"`).join(", ")} ` +
          `is saved to workspace/tool-outputs/, but this agent doesn't have the "readFile" tool, so it only gets ` +
          `the preview. ${howToKeep("readFile")}, or in b4.config.ts raise toolOutput.offloadThresholdChars ` +
          `or list the tool in toolOutput.noOffloadTools.`,
      )
    }
  }
  return warnings
}

export async function collectToolScopeIssues(
  manifest: RouteManifest,
  deps: Deps = defaultDeps,
  opts?: {
    readonly memoryWrites?: MemoryWritesMode
    readonly toolOutput?: B4Config["toolOutput"]
  },
): Promise<ToolScopeIssues> {
  const errors: string[] = []
  const warnings: string[] = []
  for (const route of manifest.routes) {
    if (route.kind !== "agent") continue
    const localToolNames = await deps.routeLocalToolNames(manifest.appRoot, route.routeDir)
    // `client_` names belong to the per-run stubs for client-provided tools;
    // route preparation refuses an authored tool there, so check says so first.
    const reserved = localToolNames.filter((name) => name.startsWith(CLIENT_TOOL_PREFIX))
    if (reserved.length > 0) {
      errors.push(
        `✗ ${route.pathname}: tool name(s) ${reserved.map((name) => `"${name}"`).join(", ")} ` +
          `use the reserved "${CLIENT_TOOL_PREFIX}" prefix, which belongs to client-provided tools. Rename them.`,
      )
    }
    const scope = await deps.loadScope(route.entryFile, manifest.appRoot)
    if (scope) {
      warnings.push(
        ...(await collectWithheldToolWarnings({
          appRoot: manifest.appRoot,
          localToolNames,
          manifest,
          route,
          scope,
          toolOutput: opts?.toolOutput,
        })),
      )
    }
    if (!scope || (!scope.allow && !scope.deny && !scope.approve && !scope.constrain)) continue
    const available = new Set([...localToolNames, ...BUILT_IN_TOOL_NAMES])
    const constrainNames = Object.keys(scope.constrain ?? {})
    // The type admits a bare name or `{ tool, allowAlways: false }`; a route
    // module is plain JS at load time, so check the object form's shape.
    const malformed = (scope.approve ?? []).filter(
      (entry) =>
        typeof entry !== "string" &&
        (typeof entry !== "object" ||
          entry === null ||
          typeof (entry as { readonly tool?: unknown }).tool !== "string"),
    )
    if (malformed.length > 0) {
      errors.push(
        `✗ ${route.pathname}: approve entries must be a tool name or { tool: "name", allowAlways: false }; ` +
          `got ${malformed.map((entry) => JSON.stringify(entry) ?? String(entry)).join(", ")}.`,
      )
    }
    const approveEntries = normalizeApproveEntries(
      (scope.approve ?? []).filter((entry) => !malformed.includes(entry)),
    )
    for (const entry of scope.approve ?? []) {
      if (
        typeof entry === "object" &&
        entry !== null &&
        !malformed.includes(entry) &&
        (entry as { readonly allowAlways?: unknown }).allowAlways !== false
      ) {
        warnings.push(
          `⚠ ${route.pathname}: approve entry for "${entry.tool}" does not set allowAlways: false, ` +
            `so it behaves like the bare name. Write "${entry.tool}" or add allowAlways: false.`,
        )
      }
    }
    const approveNames = approveEntries.map((entry) => entry.tool)
    const unknown = [
      ...(scope.allow ?? []),
      ...(scope.deny ?? []),
      ...approveNames,
      ...constrainNames,
    ].filter((n) => n !== "task" && !available.has(n))
    if (unknown.length > 0) {
      errors.push(
        `✗ ${route.pathname}: unknown tool name(s) in scope: ${unknown.join(", ")}.\n` +
          `    available: ${[...available].sort().join(", ")}`,
      )
    }
    const deny = new Set(scope.deny ?? [])
    const allow = new Set(scope.allow ?? [])
    // Denying writeFile also withholds editFile (see resolveToolScope in
    // @b4run/core); an approve/constrain entry for the implied tool is dead.
    const impliedDeny = new Set(impliedToolDenials(scope))
    const routeIsSubagent = isSubagentRoute(route.routeDir)
    for (const name of approveNames) {
      if (name === "task") continue
      if (INTERNALLY_GATED.has(name)) {
        warnings.push(
          `⚠ ${route.pathname}: approve lists "${name}", which is already gated ` +
            `(pattern-aware bash/path permissions). The approve entry is redundant and would double-prompt.`,
        )
      }
      if (deny.has(name)) {
        warnings.push(
          `⚠ ${route.pathname}: approve lists "${name}" but deny revokes it — deny wins; the approve entry is dead.`,
        )
      }
      if (impliedDeny.has(name)) {
        warnings.push(
          `⚠ ${route.pathname}: approve lists "${name}", but denying writeFile also withholds "${name}" — ` +
            `the approve entry is dead. Add "${name}" to allow to keep it while writeFile stays denied.`,
        )
      }
      if (opts?.memoryWrites === "ask" && name === "remember") {
        warnings.push(
          `⚠ ${route.pathname}: approve lists "remember" but memory writes mode is "ask" — ` +
            `the supersede-level memory gate already prompts; combining both double-prompts.`,
        )
      }
      // Skip names another warning already fully covers — advising "add it to
      // allow" would conflict with those warnings' point: internally-gated
      // tools are redundant to approve either way.
      if (
        routeIsSubagent &&
        BUILT_IN_TOOL_NAME_SET.has(name) &&
        !INTERNALLY_GATED.has(name) &&
        !allow.has(name)
      ) {
        warnings.push(
          `⚠ ${route.pathname}: approve lists "${name}", but subagents withhold capability tools ` +
            `by default — add it to allow or the approve entry has no effect.`,
        )
      }
    }
    const approveByName = new Map(approveEntries.map((entry) => [entry.tool, entry] as const))
    for (const name of constrainNames) {
      if (name === "task") continue
      const entry = approveByName.get(name)
      if (entry?.allowAlways === false) {
        warnings.push(
          `⚠ ${route.pathname}: "${name}" is in both approve (allowAlways: false) and constrain — constrain wins, ` +
            `and its { approve } escalation still offers "always". The approve entry has no effect.`,
        )
      } else if (entry) {
        warnings.push(
          `⚠ ${route.pathname}: "${name}" is in both approve and constrain — constrain wins (it can escalate via { approve }); the approve entry is redundant.`,
        )
      }
    }
  }
  return { errors, warnings }
}
