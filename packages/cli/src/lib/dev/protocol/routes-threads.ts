import type { ProtocolThreadService } from "../../runtime/thread-resources.js"
import { protocolQuery, readProtocolBody, requireEmptyBody, requireNoQuery } from "./http.js"
import { canonicalProtocolId, invalid } from "./metadata.js"
import { parseProtocolRequest } from "./validate.js"

export {
  createProtocolThreadService,
  type ProtocolThreadService,
} from "../../runtime/thread-resources.js"

export async function handleThreadRoutes(
  request: Request,
  url: URL,
  service: ProtocolThreadService,
): Promise<Response | undefined> {
  const { method } = request
  if (method === "POST" && url.pathname === "/threads") {
    requireNoQuery(url)
    const body = parseProtocolRequest("thread.create", await readProtocolBody(request))
    return Response.json(await service.create(request, body))
  }
  if (method === "POST" && url.pathname === "/threads/search") {
    requireNoQuery(url)
    const body = parseProtocolRequest("thread.search", await readProtocolBody(request))
    return Response.json(await service.search(request, body))
  }
  const match = /^\/threads\/([^/]+)(\/history|\/copy)?$/.exec(url.pathname)
  if (!match?.[1]) return undefined
  const action = match[2]
  if (
    action === "/history"
      ? method !== "GET"
      : action === "/copy"
        ? method !== "POST"
        : !["GET", "PATCH", "DELETE"].includes(method)
  )
    return undefined
  let id: string
  try {
    id = decodeURIComponent(match[1])
  } catch {
    invalid()
  }
  canonicalProtocolId(id)
  if (action === "/history") {
    const query = protocolQuery(url)
    if (Object.keys(query).some((key) => key !== "limit" && key !== "before")) invalid()
    if (query.limit !== undefined && !/^-?\d+$/.test(query.limit)) invalid()
    const parsed = parseProtocolRequest("history", {
      ...query,
      ...(query.limit !== undefined ? { limit: Number(query.limit) } : {}),
    })
    return Response.json(await service.history(request, id, parsed))
  }
  requireNoQuery(url)
  if (action === "/copy") {
    await requireEmptyBody(request)
    return Response.json(await service.copy(request, id))
  }
  if (method === "PATCH") {
    const body = parseProtocolRequest("thread.patch", await readProtocolBody(request))
    return Response.json(await service.patch(request, id, body))
  }
  if (method === "DELETE") {
    await requireEmptyBody(request)
    await service.delete(request, id)
    return new Response(null, { status: 204 })
  }
  return Response.json(await service.get(request, id))
}
