import { createRouteAssistantId, routeParamNames } from "../runtime/route-identity.js"
import type { RuntimeRegistryEntry } from "./runtime-registry-core.js"

const warned = new Set<string>()

/** Say once per process and route that a run by the bracketed id carries no params. */
export function warnBracketedCall(route: RuntimeRegistryEntry): void {
  const names = routeParamNames(route.routeId)
  const id = createRouteAssistantId(route.routeId, route.mode)
  if (route.params || names.length === 0 || warned.has(id)) return
  warned.add(id)
  const example = id.replace(/\[(\w+)\]/g, "<$1>")
  console.warn(
    `B4.run: ${id} was called by its bracketed id, so ctx.params is empty for that call (no ${names.join(", ")}). Call it with each segment filled in and URL-encoded, such as ${example}. This is logged once per route.`,
  )
}
