/**
 * The PURE half of the runtime registry: the registry shape, the static
 * (`B4StaticModules`) builder, and the manifest→registry mapping.
 *
 * Split from `runtime-registry.ts` so the fetch path never imports
 * `discoverRoutes` — route discovery is a filesystem walk behind
 * `@b4run/core/node`, and importing it here would put `node:fs` back in the
 * `@b4run/cli/fetch` graph even though the edge shape (static modules)
 * never calls it. The node lane reaches discovery through
 * `RuntimeBootFallbacks.discoverRouteManifest` instead.
 */

import { type RouteDefinition, type RouteManifest, toRouteSegments } from "@b4run/core"

import { pureDirname } from "../runtime/pure-path.js"
import {
  createRouteAssistantId,
  type RouteParams,
  resolveRouteAddress,
} from "../runtime/route-identity.js"
import type { B4StaticModules } from "../runtime/static-modules-core.js"

export interface RuntimeRegistryEntry {
  readonly assistantId: string
  readonly mode: "agent" | "chain" | "graph" | "workflow"
  readonly routeId: string
  readonly routePath: string
  readonly routeFile: string
  /**
   * The dynamic segment values, on an entry `lookup` resolved from a filled-in
   * address (`/support/acme#agent`). Its `assistantId` is then that address.
   * Absent on a registered entry.
   */
  readonly params?: RouteParams
}

export interface RuntimeRegistry {
  readonly appRoot: string
  readonly lookup: (assistantId: string) => RuntimeRegistryEntry | null
  readonly entries: readonly RuntimeRegistryEntry[]
  /**
   * The boot-time route manifest the entries were derived from. The HTTP
   * handlers thread this into route execution (`routeManifest`) so no request
   * ever re-walks the route tree, and so the manifest's stable object
   * identity keeps identity-keyed caches (descriptor route map) warm.
   * Optional so hand-rolled test registries stay valid.
   */
  readonly manifest?: RouteManifest
}

/** Build a registry from an already-walked route manifest. */
export function createRuntimeRegistryFromManifest(manifest: RouteManifest): RuntimeRegistry {
  const entries: RuntimeRegistryEntry[] = []

  for (const route of manifest.routes) {
    const entry = {
      assistantId: createRouteAssistantId(route.id, route.kind),
      mode: route.kind,
      routeFile: route.entryFile,
      routeId: route.id,
      routePath: route.entryFile
        .slice(manifest.appRoot.length + 1)
        .split("\\")
        .join("/"),
    } satisfies RuntimeRegistryEntry

    entries.push(entry)
  }

  return {
    appRoot: manifest.appRoot,
    entries,
    lookup: (assistantId: string) => resolveRouteAddress(entries, assistantId),
    manifest,
  }
}

/**
 * Build a registry from a prebuilt `B4StaticModules` manifest — zero
 * filesystem access, no route-file imports. Used when the runtime boots from
 * a build-time-generated module manifest (PR 2's static-wiring seam).
 *
 * The `RouteManifest` field is synthesized from the static entries (rather
 * than left absent) so every downstream consumer that threads `manifest`
 * through `routeManifest` (capability resolution, the subagent
 * descriptor-route map, `b4 check`) keeps working unmodified — it only
 * ever reads route identity/shape fields, never re-imports `entryFile`.
 */
export function createStaticRuntimeRegistry(
  appRoot: string,
  modules: B4StaticModules,
): RuntimeRegistry {
  const entries: RuntimeRegistryEntry[] = modules.routes.map(
    (route) =>
      ({
        assistantId: route.assistantId,
        mode: route.kind,
        routeFile: route.routeFile,
        routeId: route.routeId,
        routePath: route.routePath,
      }) satisfies RuntimeRegistryEntry,
  )

  const routes: RouteDefinition[] = modules.routes.map((route) => {
    const segments = route.routeId
      .replace(/^\//, "")
      .split("/")
      .filter((segment) => segment.length > 0)

    return {
      entryFile: route.routeFile,
      id: route.routeId,
      kind: route.kind,
      pathname: route.routeId,
      routeDir: pureDirname(route.routeFile),
      segments: toRouteSegments(segments),
    } satisfies RouteDefinition
  })

  const manifest: RouteManifest = { appRoot, routes }

  return {
    appRoot,
    entries,
    lookup: (assistantId: string) => resolveRouteAddress(entries, assistantId),
    manifest,
  }
}
