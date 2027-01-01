/**
 * Route identity primitives that carry no `node:` imports — this module sits
 * on the fetch graph (reached via `static-modules.ts`). The filesystem-derived
 * counterpart, `deriveRouteIdentity`, lives in `route-identity-node.ts`.
 */

export interface RouteIdentity {
  readonly routeId: string
  readonly routePath: string
}

export function createRouteAssistantId(
  routeId: string,
  mode: "agent" | "chain" | "graph" | "workflow",
): string {
  return `${routeId}#${mode}`
}

export type RouteParams = Readonly<Record<string, string>>

/** The `[name]` segments of a route id. A catch-all has no single value, so it is not one. */
export function routeParamNames(routeId: string): string[] {
  return [...routeId.matchAll(/\[(\w+)\]/g)].flatMap((match) => match[1] ?? [])
}

const DYNAMIC_SEGMENT = /^\[(\w+)\]$/
const MAX_PARAM_LENGTH = 256
// Control characters, line and paragraph separators, and bidirectional
// formatting: none can name a tenant, and all can disguise one in a log.
const UNSAFE_PARAM = /[\p{Cc}\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/u

/** Whether `segment` spells a param `value` the one accepted way. */
function isParamSpelling(value: string, segment: string): boolean {
  return (
    value !== "" &&
    value !== "." &&
    value !== ".." &&
    value.length <= MAX_PARAM_LENGTH &&
    !UNSAFE_PARAM.test(value) &&
    encodeURIComponent(value) === segment
  )
}

function matchRoutePath(
  routeId: string,
  path: readonly string[],
): { readonly params: RouteParams; readonly rank: string } | undefined {
  const pattern = routeId.split("/")
  if (pattern.length !== path.length) return undefined
  const params = new Map<string, string>()
  let rank = ""
  for (const [index, segment] of pattern.entries()) {
    const actual = path[index] ?? ""
    const name = DYNAMIC_SEGMENT.exec(segment)?.[1]
    if (name === undefined) {
      if (segment !== actual) return undefined
      rank += "1"
      continue
    }
    let value: string
    try {
      value = decodeURIComponent(actual)
    } catch {
      return undefined
    }
    // One spelling per value, so one tenant never has two agent ids (and two
    // sets of threads). This also refuses a bracketed segment as a value.
    if (!isParamSpelling(value, actual)) return undefined
    if (params.has(name) && params.get(name) !== value) return undefined
    params.set(name, value)
    rank += "0"
  }
  return { params: Object.fromEntries(params), rank }
}

/**
 * Find the route an agent id addresses. The id is either a route's registered
 * one (`/support/[tenant]#agent`) or the same id with every dynamic segment
 * filled in (`/support/acme#agent`). Only the second carries route params, and
 * they come from nowhere else: nothing in a request body can set or change
 * them. A filled-in address keeps its own `assistantId`, which is what a Run
 * records, so a resumed or recovered Run resolves to the same params.
 *
 * A static segment beats a dynamic one, leftmost first, whatever the route
 * kinds are; two routes that match equally well match nothing.
 */
export function resolveRouteAddress<
  T extends { readonly assistantId: string; readonly routeId: string },
>(entries: readonly T[], assistantId: string): (T & { readonly params?: RouteParams }) | null {
  const exact = entries.find((entry) => entry.assistantId === assistantId)
  if (exact) return exact
  const hash = assistantId.lastIndexOf("#")
  if (hash < 0) return null
  const path = assistantId.slice(0, hash).split("/")
  const matches = entries.flatMap((entry) => {
    const match = matchRoutePath(entry.routeId, path)
    return match ? [{ entry, ...match }] : []
  })
  const rank = matches.reduce((best, match) => (match.rank > best ? match.rank : best), "")
  const [found, ...ties] = matches.filter((match) => match.rank === rank)
  if (!found || ties.length > 0) return null
  if (found.entry.assistantId !== `${found.entry.routeId}${assistantId.slice(hash)}`) return null
  return { ...found.entry, assistantId, params: found.params }
}

/**
 * The agent id of a route under `params`: filled in when they cover every
 * dynamic segment and the result addresses this same route, else the
 * registered id.
 */
export function routeAddress(
  route: { readonly id: string; readonly kind: "agent" | "chain" | "graph" | "workflow" },
  params: RouteParams,
  routes: readonly (typeof route)[],
): string {
  const registered = createRouteAssistantId(route.id, route.kind)
  if (Object.keys(params).length === 0) return registered
  const filled = route.id
    .split("/")
    .map((segment) => {
      const name = DYNAMIC_SEGMENT.exec(segment)?.[1]
      const value = name !== undefined && Object.hasOwn(params, name) ? params[name] : undefined
      return value === undefined ? segment : encodeURIComponent(value)
    })
    .join("/")
  const address = createRouteAssistantId(filled, route.kind)
  const resolved = resolveRouteAddress(
    routes.map((entry) => ({
      assistantId: createRouteAssistantId(entry.id, entry.kind),
      routeId: entry.id,
    })),
    address,
  )
  return resolved?.routeId === route.id ? address : registered
}

/** Static manifests follow the same private-directory rule as disk discovery. */
export function isPublicRunnableRoute(route: { readonly routePath: string }): boolean {
  return !route.routePath.split(/[\\/]/).some((segment) => segment.startsWith("_"))
}
