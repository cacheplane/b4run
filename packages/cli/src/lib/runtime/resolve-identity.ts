import { lstatSync } from "node:fs"
import { join, relative } from "node:path"
import { discoverRoutes } from "@b4run/core/node"
import { resolveSemanticIdentity } from "@b4run/memory/namespace"
import { CliError, formatErrorMessage } from "../output.js"
import { loadRouteMemory } from "./load-memory.js"

/** Use declared policies for every matching semantic scope. Only stores
 * without route configuration or a matching declaration use fallback keys. */
// mirrored in packages/inspector/src/store/identity.ts — keep in sync
export async function resolveIdentityKeys(
  appRoot: string,
  namespace: string,
): Promise<{ keys: readonly string[]; fallback: boolean }> {
  const DEFAULT = ["subject", "predicate"] as const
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
          return await loadRouteMemory(memoryFile)
        } catch (cause) {
          throw new CliError(`Failed to load ${memoryFile}: ${formatErrorMessage(cause)}`, 1, {
            cause,
          })
        }
      },
    })),
  )
}
