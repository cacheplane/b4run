import { lstatSync } from "node:fs"
import { join, relative } from "node:path"
import { pathToFileURL } from "node:url"
import { importCoreNode, importMemory } from "./runtime-imports"

export interface ResolvedIdentity {
  readonly keys: readonly string[]
  readonly fallback: boolean
}

/**
 * Structural shape of a route memory definition's default export. Kept local
 * (rather than importing from `@b4run/sdk`) to avoid a build-graph cycle —
 * same pattern as the CLI's load-memory.ts.
 */
interface LoadedRouteMemory {
  readonly kind: "semantic" | "episodic" | "procedural" | "reflection"
  readonly scope: readonly string[]
  readonly schema: unknown
  readonly identity?: readonly string[]
}

/** Use declared policies for every matching semantic scope. Only stores
 * without route configuration or a matching declaration use fallback keys. */
// mirrored in packages/cli/src/lib/runtime/resolve-identity.ts — keep in sync
export async function resolveIdentityKeys(
  appRoot: string,
  namespace: string,
): Promise<ResolvedIdentity> {
  const DEFAULT = ["subject", "predicate"] as const
  const { resolveSemanticIdentity } = await importMemory()
  const { discoverRoutes, registerTsxLoader } = await importCoreNode()
  if (
    !lstatSync(join(appRoot, "b4.config.ts"), { throwIfNoEntry: false }) ||
    !lstatSync(join(appRoot, "package.json"), { throwIfNoEntry: false })
  ) {
    return { keys: DEFAULT, fallback: true }
  }
  const manifest = await discoverRoutes({ appRoot })
  return resolveSemanticIdentity(
    namespace,
    manifest.routes.map((route) => ({
      routePath: relative(appRoot, route.entryFile),
      routeId: route.pathname,
      memory: async () => {
        const memoryFile = join(route.routeDir, "memory.ts")
        if (!lstatSync(memoryFile, { throwIfNoEntry: false })) return null
        // A memory.ts that EXISTS but fails to load must NOT silently fall back to
        // the default identity keys — wrong keys could miss or mis-target a
        // supersede. Surface the load failure instead.
        try {
          return await loadRouteMemory(memoryFile, registerTsxLoader)
        } catch (cause) {
          const reason = cause instanceof Error ? cause.message : String(cause)
          throw new Error(`Failed to load ${memoryFile}: ${reason}`, { cause })
        }
      },
    })),
  )
}

async function loadRouteMemory(
  memoryFile: string,
  registerTsxLoader: () => Promise<void>,
): Promise<LoadedRouteMemory> {
  // resolveStore()'s config load registers the tsx loader only when a
  // b4.config.ts exists; register explicitly so memory.ts (TS source) loads
  // deterministically in the no-config case too.
  await registerTsxLoader()
  // Fully-dynamic runtime import of a user file — the ignore comments keep
  // Next's bundlers from trying to trace it (same rule as runtime-imports.ts).
  // Module-cache staleness (mirror of resolve.ts's b4.config.ts note): the
  // ESM cache holds this memory.ts for the life of the process — and Node
  // caches FAILED evaluations too — so an edited (or fixed) memory.ts needs an
  // inspector restart to take effect.
  const mod = (await import(
    /* turbopackIgnore: true */ /* webpackIgnore: true */ pathToFileURL(memoryFile).href
  )) as { default?: unknown }
  const def = mod.default
  if (!def || typeof def !== "object") {
    throw new Error(`Memory file ${memoryFile} must default-export defineMemory(...)`)
  }
  const d = def as Record<string, unknown>
  if (typeof d.kind !== "string" || !Array.isArray(d.scope) || !d.schema) {
    throw new Error(
      `Memory file ${memoryFile} default export is not a valid defineMemory descriptor`,
    )
  }
  if (
    d.identity !== undefined &&
    (!Array.isArray(d.identity) || !d.identity.every((key) => typeof key === "string"))
  ) {
    throw new Error(`Memory file ${memoryFile} identity must be an array of strings`)
  }
  return d as unknown as LoadedRouteMemory
}
