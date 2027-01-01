import { existsSync } from "node:fs"
import { join } from "node:path"
import { pathToFileURL } from "node:url"

import { B4AppError, type B4Config, type RouteManifest } from "@b4run/core"
import { discoverRoutes } from "@b4run/core/node"
import type { Command } from "commander"
import {
  assertEdgeCapabilities,
  collectEdgeDependencyNotice,
  type EdgeCapabilityInput,
} from "../lib/build/targets/edge-capabilities.js"
import { knownTargetNames } from "../lib/build/targets/index.js"
import { assertRouteMarkerFileLimits } from "../lib/build/targets/marker-files.js"
import { assertVercelBuildConfig } from "../lib/build/targets/vercel-config.js"
import { validateMiddlewareAfter } from "../lib/dev/middleware.js"
import { loadMiddleware } from "../lib/dev/middleware-node.js"
import { createRuntimeRegistryFromManifest } from "../lib/dev/runtime-registry-core.js"
import { resolveDistillRetry } from "../lib/memory/distill-retry-config.js"
import { loadOptionalB4Config } from "../lib/node-config.js"
import { CliError, type CommandIo, formatErrorMessage, writeLine } from "../lib/output.js"
import { resolveAgentsMdConfig } from "../lib/runtime/agents-md-config.js"
import { collectDelegationErrors } from "../lib/runtime/collect-delegation-errors.js"
import { collectSandboxErrors } from "../lib/runtime/collect-sandbox-errors.js"
import { collectToolScopeIssues } from "../lib/runtime/collect-tool-scope-errors.js"
import { resolveMemoryWrites } from "../lib/runtime/resolve-memory.js"
import { createRouteAssistantId } from "../lib/runtime/route-identity.js"
import { loadStaticModules } from "../lib/runtime/static-modules.js"
import { discoverToolDefinitions } from "../lib/runtime/tool-discovery.js"
import { localServerStorageWarning } from "../lib/runtime/warn-local-server-storage.js"
import { collectUnknownModelIdWarnings } from "../lib/runtime/warn-unknown-model-ids.js"
import { checkAgentProtocolDefault } from "../lib/verify/check-runtime.js"

interface CheckOptions {
  readonly cwd?: string
}

export function registerCheckCommand(program: Command, io: CommandIo): void {
  program
    .command("check")
    .description("Validate a B4.run app")
    .option("--cwd <path>", "Path to the B4.run app root or a child directory within it")
    .action(async (options: CheckOptions) => {
      await runCheckCommand(options, io)
    })
}

export async function runCheckCommand(options: CheckOptions, io: CommandIo): Promise<void> {
  try {
    const manifest = await discoverRoutes(options.cwd ? { cwd: options.cwd } : {})

    for (const route of manifest.routes) {
      await discoverToolDefinitions({
        appRoot: manifest.appRoot,
        routeDir: route.routeDir,
      })
    }

    writeLine(io.stdout, `B4.run app is valid: ${manifest.routes.length} routes discovered.`)

    for (const route of manifest.routes) {
      writeLine(io.stdout, `- ${route.pathname} (${route.kind})`)
    }

    const warnings = await collectUnknownModelIdWarnings(manifest)
    for (const warning of warnings) {
      writeLine(io.stdout, `\n${warning}`)
    }

    const memoryWrites = await resolveMemoryWrites(manifest.appRoot)
    const delegationErrors = await collectDelegationErrors(manifest)
    if (delegationErrors.length > 0) {
      throw new CliError(`Invalid delegation policy:\n${delegationErrors.join("\n")}`, 1, {
        code: "B4_E1004",
      })
    }

    const scopeIssues = await collectToolScopeIssues(manifest, undefined, {
      memoryWrites,
      toolOutput: (await loadOptionalB4Config(manifest.appRoot))?.toolOutput,
    })
    for (const warning of scopeIssues.warnings) {
      writeLine(io.stdout, `\n${warning}`)
    }
    if (scopeIssues.errors.length > 0) {
      throw new CliError(`Invalid tool scope:\n${scopeIssues.errors.join("\n")}`, 1, {
        code: "B4_E1001",
      })
    }

    // Everything this command reads off b4.config.ts. The edge half is spelled
    // as the GATE'S OWN input type rather than re-listed here, so the two cannot
    // drift: a hand-written `Pick` omitted all four store keys the gate reads
    // (`checkpointer`, `threadsStore`, `permissions.store`, `memory.store`), and
    // nothing objected — every B4Config field is optional, so a config typed
    // without them still satisfies `assertEdgeCapabilities`. The tests below the
    // gate are what actually catch a narrowed argument; this is what stops the
    // TYPE from claiming the command loads less than the gate inspects.
    const loadedConfig: EdgeCapabilityInput["config"] &
      Pick<B4Config, "agentsMd" | "build" | "runtimeStorage"> =
      (await loadOptionalB4Config(manifest.appRoot)) ?? {}
    checkAgentProtocolDefault(loadedConfig, createRuntimeRegistryFromManifest(manifest).entries)

    // The same advisory a server prints at boot.
    const storageWarning = localServerStorageWarning(manifest.appRoot, loadedConfig)
    if (storageWarning) writeLine(io.stdout, `\n${storageWarning}`)

    // Rejected target list or not: a mistyped opt-out must not pass check.
    assertVercelBuildConfig(loadedConfig.build)
    // The same validation `b4 memory consolidate`/`reflect` apply before
    // building their model, surfaced here so a near miss fails check too.
    resolveDistillRetry(loadedConfig.memory)
    // The same resolver route preparation reads, so a mistyped read-only
    // opt-out fails check instead of leaving AGENTS.md writable.
    resolveAgentsMdConfig(loadedConfig)

    await checkMiddlewareAfter(manifest, io)

    // Typed as known names, but a JS config arrives untyped — keep validating.
    const buildTargets: readonly string[] | undefined = loadedConfig.build?.targets
    if (buildTargets) {
      const known: readonly string[] = knownTargetNames()
      const unknown = buildTargets.filter((name) => !known.includes(name))
      if (unknown.length > 0) {
        throw new CliError(
          `Invalid build config:\nUnknown build target(s): ${unknown.join(", ")}. Known targets: ${known.join(", ")}.`,
          1,
          { code: "B4_E1003" },
        )
      }

      // The same gate edge targets apply at emit time, mirrored here so a user
      // finds out from `b4 check` rather than from a failed build. An app on
      // the node target may use all of these features.
      for (const targetName of buildTargets) {
        if (targetName !== "hono" && targetName !== "vercel") continue
        const notice = await collectEdgeDependencyNotice(manifest.appRoot, targetName)
        if (notice) writeLine(io.stdout, `\n${notice}`)
        assertEdgeCapabilities(
          { appRoot: manifest.appRoot, config: loadedConfig, manifest },
          targetName,
        )
      }

      // The same limit the edge emitters apply to every bundled marker file,
      // surfaced by `b4 check` rather than by a failed build.
      if (buildTargets.some((name) => name === "hono" || name === "vercel")) {
        await assertRouteMarkerFileLimits({ appRoot: manifest.appRoot, manifest })
      }
    }

    const { errors: sandboxErrors, warnings: sandboxWarnings } = await collectSandboxErrors(
      loadedConfig,
      manifest.appRoot,
    )
    for (const w of sandboxWarnings) console.warn(`⚠ sandbox: ${w}`)
    if (sandboxErrors.length > 0) {
      throw new CliError(`Invalid sandbox config:\n${sandboxErrors.join("\n")}`, 1, {
        code: "B4_E1002",
      })
    }
    if (typeof loadedConfig.sandbox?.workspace === "function")
      writeLine(io.stdout, "sandbox: managed workspace is resolved per thread")
    if (typeof loadedConfig.sandbox?.thread === "function")
      writeLine(io.stdout, "sandbox: workspace, image and policy are resolved per thread")
    if (loadedConfig.sandbox?.workspaceRead === "http")
      writeLine(io.stdout, "sandbox: thread workspaces are readable over HTTP (thread.workspace)")
    if (
      loadedConfig.sandbox?.stagedWorkspaces !== undefined &&
      loadedConfig.sandbox.stagedWorkspaces !== false
    )
      writeLine(
        io.stdout,
        "sandbox: a thread's workspace may be handed over at creation (workspace.source.put)",
      )

    await checkStaticModuleManifests(manifest, {
      includeEdge: Boolean(buildTargets?.includes("hono")),
    })
  } catch (error) {
    if (error instanceof CliError) throw error
    // Discovery errors that carry a registry code (app root not an ES module,
    // route entry with no recognisable export) keep it so the `[B4_Exxxx]`
    // footer renders; everything else stays a plain validation failure.
    throw new CliError(
      `Validation failed: ${formatErrorMessage(error)}`,
      1,
      error instanceof B4AppError ? { code: error.code } : {},
    )
  }
}

/**
 * The same check of the middleware's `after` a server makes at startup. It
 * needs the middleware module, which may read secrets a CI job does not have,
 * so a file that fails to import is reported without failing the check: that
 * failure is the server's to raise (`B4_E3004`).
 */
async function checkMiddlewareAfter(manifest: RouteManifest, io: CommandIo): Promise<void> {
  let middleware: Awaited<ReturnType<typeof loadMiddleware>>
  try {
    middleware = await loadMiddleware(manifest.appRoot)
  } catch (error) {
    writeLine(
      io.stdout,
      `\nmiddleware: not checked, because it could not be loaded here. ${formatErrorMessage(error)}`,
    )
    return
  }
  validateMiddlewareAfter(
    middleware,
    manifest.routes.map((route) => route.id),
  )
}

/**
 * Stale-manifest pass: for each manifest this app's targets can produce, load
 * it through the same `loadStaticModules` path the generated entry uses and
 * compare its routes' assistantId set against the discovered set. A mismatch
 * (route added/renamed/removed since the last `b4 build`) or a manifest that
 * fails to load (corrupt file, stale static imports after a rename) is a check
 * ERROR advising a rebuild. Absent file → no-op for that manifest.
 *
 * BOTH manifests, not just the node one. `modules.edge.mjs` is a separate
 * artifact with its own copy of every route's static imports, and an app built
 * for `hono` ALONE never emits `modules.mjs` at all — so keying the pass on the
 * node path made the whole check a silent no-op for exactly the deployment
 * shape that cannot re-discover routes at runtime. A stale edge bundle is the
 * more expensive of the two to ship: the node server would at least have
 * re-walked the route tree.
 *
 * The edge manifest is checked only when `hono` is a configured target, for the
 * same reason the capability gate is: an app on the node target may have a
 * leftover `modules.edge.mjs` from an experiment, and failing `b4 check` over
 * an artifact nothing deploys would be noise.
 *
 * No B4_E code: the error-code registry (@b4run/sdk) has no entry for a
 * stale build artifact — the E1xxx config/check family stops at E1005 (edge
 * capability gate) and producers cannot invent codes. Follow-up: add a
 * registry code (e.g. "Stale static module manifest") in an sdk change.
 */
async function checkStaticModuleManifests(
  manifest: RouteManifest,
  options: { readonly includeEdge: boolean },
): Promise<void> {
  await checkStaticModuleManifest(manifest, "modules.mjs")
  if (options.includeEdge) {
    await checkStaticModuleManifest(manifest, "modules.edge.mjs")
  }
}

/** One manifest file, compared against the discovered route set. */
async function checkStaticModuleManifest(manifest: RouteManifest, fileName: string): Promise<void> {
  const modulesPath = join(manifest.appRoot, ".b4", "build", fileName)
  if (!existsSync(modulesPath)) return

  let manifestIds: readonly string[]
  try {
    const modules = await loadStaticModules(pathToFileURL(modulesPath))
    manifestIds = modules.routes.map((route) => route.assistantId)
  } catch (error) {
    throw new CliError(
      `Static module manifest failed to load:\n${modulesPath}\n${formatErrorMessage(error)}\n` +
        // Loading it evaluates every module it imports — routes, middleware and
        // the thread access policy — so an import-time throw in app code lands
        // here too, and a rebuild would not fix that.
        "Loading the manifest imports the app's modules (routes, middleware, thread access policy), " +
        "so an app module that throws at import time — for example on a required environment " +
        "variable that is unset — fails here. Otherwise the manifest is stale or corrupt — " +
        "re-run `b4 build` to regenerate it.",
    )
  }

  const discoveredIds = new Set(
    manifest.routes.map((route) => createRouteAssistantId(route.id, route.kind)),
  )
  const staticIds = new Set(manifestIds)
  const missing = [...discoveredIds].filter((id) => !staticIds.has(id)).sort()
  const extra = [...staticIds].filter((id) => !discoveredIds.has(id)).sort()
  if (missing.length === 0 && extra.length === 0) return

  const lines: string[] = []
  if (missing.length > 0) {
    lines.push(`Routes missing from the manifest: ${missing.join(", ")}`)
  }
  if (extra.length > 0) {
    lines.push(`Routes in the manifest but not the app: ${extra.join(", ")}`)
  }
  throw new CliError(
    `Stale static module manifest (${modulesPath}):\n${lines.join("\n")}\n` +
      "Re-run `b4 build` to regenerate it.",
  )
}
