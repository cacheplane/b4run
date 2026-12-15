import { z } from "zod"
import {
  addressSchema,
  approvalSchema,
  itemQuery,
  revisionSchema,
  searchSchema,
} from "./memory-candidates"

const allowed = new Set([
  "GET agents/%2Fnavlog%23agent",
  "GET store/items",
  "POST store/items/search",
  "POST store/items/approve",
  "DELETE store/items",
])

export function resolveProxyTarget(
  method: string,
  path: readonly string[],
  serverUrl: string,
): string | null {
  const suffix = path.map(encodeURIComponent).join("/")
  return allowed.has(`${method} ${suffix}`) ? `${serverUrl.replace(/\/+$/, "")}/${suffix}` : null
}

export async function reviewRequest(request: Request, path: string[]) {
  const url = new URL(request.url)
  // URLSearchParams replaces invalid UTF-8 and tolerates broken percent escapes.
  // Validate the raw query first so neither can alias a different Store address.
  try {
    decodeURIComponent(url.search)
  } catch {
    return null
  }
  const query = url.searchParams
  const init: RequestInit = {
    method: request.method,
    signal: request.signal,
    redirect: "error",
    cache: "no-store",
  }
  const headers: Record<string, string> = {}
  if (request.method === "GET" && path[0] === "store") {
    if (query.size !== 4 || query.getAll("key").length !== 1) return null
    const address = addressSchema.safeParse({
      namespace: query.getAll("namespace"),
      key: query.get("key"),
    })
    return address.success ? { init, headers, query: itemQuery(address.data) } : null
  }
  if (query.size !== 0) return null
  if (request.method === "GET") return { init, headers }
  if (request.headers.get("content-type")?.split(";")[0]?.trim() !== "application/json") return null
  const body = await request.json().catch(() => null)
  headers["content-type"] = "application/json"
  if (path[2] === "search") {
    const parsed = searchSchema.safeParse(body)
    if (!parsed.success) return null
    init.body = JSON.stringify(parsed.data)
    return { init, headers }
  }
  if (path[2] === "approve") {
    const approval = approvalSchema.safeParse(body)
    const key = z.uuidv4().safeParse(request.headers.get("idempotency-key"))
    if (!approval.success || !key.success) return null
    headers["idempotency-key"] = key.data
    init.body = JSON.stringify(approval.data)
    return { init, headers }
  }
  const address = addressSchema.safeParse(body)
  const revision = revisionSchema.safeParse(request.headers.get("if-match"))
  if (!address.success || !revision.success) return null
  headers["if-match"] = revision.data
  init.body = JSON.stringify(address.data)
  return { init, headers, remove: address.data }
}
