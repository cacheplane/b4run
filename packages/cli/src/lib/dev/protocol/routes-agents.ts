import type { AgentCatalog } from "./catalog.js"
import { readProtocolBody, requireNoQuery } from "./http.js"
import { invalid, matchesLiteralFilters } from "./metadata.js"
import { parseProtocolRequest } from "./validate.js"

/** Split the raw path before decoding. Slashes, hashes and literal %-escapes are
 * all legal within one encoded canonical Agent ID. */
export async function handleAgentRoutes(
  request: Request,
  url: URL,
  catalog: (agentId?: string) => Promise<AgentCatalog>,
): Promise<Response | undefined> {
  if (request.method === "POST" && url.pathname === "/agents/search") {
    requireNoQuery(url)
    const query = parseProtocolRequest("agent.search", await readProtocolBody(request))
    const name = query.name?.toLowerCase()
    const agents = (await (await catalog()).list())
      .filter((agent) => name === undefined || agent.name.toLowerCase().includes(name))
      .filter((agent) => !query.metadata || matchesLiteralFilters(agent.metadata, query.metadata))
      .sort((a, b) => (a.agent_id < b.agent_id ? -1 : a.agent_id > b.agent_id ? 1 : 0))
    const offset = query.offset ?? 0
    return Response.json(agents.slice(offset, offset + (query.limit ?? 10)))
  }
  if (request.method !== "GET") return undefined
  const match = /^\/agents\/([^/]+)(\/schemas)?$/.exec(url.pathname)
  if (!match?.[1]) return undefined
  requireNoQuery(url)
  let id: string
  try {
    id = decodeURIComponent(match[1])
  } catch {
    invalid()
  }
  const authorized = await catalog(id)
  return Response.json(match[2] ? await authorized.schema(id) : await authorized.get(id))
}
