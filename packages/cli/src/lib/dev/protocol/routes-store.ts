import { ProtocolError } from "./errors.js"
import { readProtocolBody, requireNoQuery } from "./http.js"
import { invalid } from "./metadata.js"
import type { StoreService } from "./store-service.js"
import { parseProtocolRequest } from "./validate.js"

// URLSearchParams repairs malformed UTF-8. Reject it instead of reading an
// address containing replacement characters. Decode each component once.
function getAddress(url: URL) {
  const namespace: string[] = []
  let key: string | undefined
  try {
    for (const part of url.search.slice(1).split("&")) {
      if (!part) continue
      const [name, ...rest] = part.replaceAll("+", " ").split("=")
      const value = decodeURIComponent(rest.join("="))
      switch (decodeURIComponent(name ?? "")) {
        case "namespace":
          namespace.push(value)
          break
        case "key":
          if (key !== undefined) throw new ProtocolError("invalid_request")
          key = value
          break
        default:
          throw new ProtocolError("invalid_request")
      }
    }
  } catch {
    throw new ProtocolError("invalid_request")
  }
  if (key === undefined) throw new ProtocolError("invalid_request")
  return { namespace, key }
}

function condition(request: Request) {
  const tag = request.headers.get("if-match")
  if (tag === null) return undefined
  if (tag !== "*" && !/^"[\x21\x23-\x7e\x80-\xff]*"$/.test(tag)) invalid()
  return tag
}

export async function handleStoreRoutes(
  request: Request,
  url: URL,
  store: StoreService,
): Promise<Response> {
  const method = request.method
  if (url.pathname === "/store/items" && method === "GET") {
    const { item, etag } = await store.get(getAddress(url))
    return Response.json(item, { headers: { ETag: etag } })
  }
  requireNoQuery(url)
  if (url.pathname === "/store/items" && (method === "DELETE" || method === "PUT")) {
    const body = await readProtocolBody(request)
    const match = condition(request)
    if (method === "PUT") await store.put(parseProtocolRequest("store.put", body), match)
    else await store.delete(parseProtocolRequest("store.delete", body), match)
    return new Response(null, { status: 204 })
  }
  if (method === "POST") {
    switch (url.pathname) {
      case "/store/items/search": {
        const query = parseProtocolRequest("store.search", await readProtocolBody(request))
        return Response.json({ items: await store.search(query) })
      }
      case "/store/namespaces": {
        const query = parseProtocolRequest("namespaces", await readProtocolBody(request))
        if (query.max_depth !== undefined && query.max_depth < 0) invalid()
        return Response.json(await store.namespaces(query))
      }
      case "/store/items/approve": {
        const key = request.headers.get("idempotency-key")
        if (key !== null && (!key || key.includes(","))) invalid()
        const body = parseProtocolRequest("store.approve", await readProtocolBody(request))
        return Response.json(await store.approve(body, key ?? undefined))
      }
    }
  }
  throw new ProtocolError("not_found")
}
