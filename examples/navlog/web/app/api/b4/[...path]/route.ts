import { createHmac } from "node:crypto"
import { type NextRequest, NextResponse } from "next/server"
import { guardRequest } from "../../../lib/guarded-request"
import { itemQuery, SCOPE_HEADER } from "../../../lib/memory-candidates"
import { resolveProxyTarget, reviewRequest } from "../../../lib/proxy-allowlist"
import {
  isOwnerCookie,
  ownerCookieName,
  readCookie,
  upstreamHeaders,
} from "../../../lib/proxy-guard"

// The allowlist validates Store requests. This adapter checks the owner and
// visitor session, then forwards only server-generated identity headers.
export const runtime = "nodejs"
export const dynamic = "force-dynamic"

// Matches app/api/copilotkit/[...path]/route.ts and the dev server's own bind address.
// `localhost` is not equivalent: on a dual-stack box it resolves `::1` first,
// which either pays a failed-connect retry or times out outright if `::1` is
// blackholed, while `127.0.0.1` (what the dev server actually binds) works
// immediately.
const SERVER_URL = process.env.B4_SERVER_URL ?? "http://127.0.0.1:3002"

// Next also routes HEAD requests into the GET export; the allowlist has no
// HEAD entries, so those deliberately fall through to the 403 branch below —
// still the honest answer: this proxy does not carry HEAD.
async function forward(
  request: NextRequest,
  context: { params: Promise<{ path?: string[] }> },
): Promise<Response> {
  const guarded = await guardRequest(request, "b4")
  if (guarded.rejection !== undefined) return guarded.rejection
  const { path = [] } = await context.params
  const target = resolveProxyTarget(request.method, path, SERVER_URL)
  if (target === null) {
    // 403, NOT 404: a 404 would read as "no such thing yet" and hide a broken
    // allowlist. "Refused, and deliberately" is what actually happened.
    return guarded.finish(NextResponse.json({ error: "Not proxied" }, { status: 403 }))
  }
  const { internalToken } = guarded.config
  const adminToken = process.env.B4_DEMO_ADMIN_TOKEN
  const owner =
    !internalToken ||
    isOwnerCookie(
      readCookie(request.headers.get("cookie"), ownerCookieName(guarded.config)),
      adminToken,
    )
  const restricted = path[0] === "store" && path[2] !== "search"
  if (restricted && !owner) {
    return guarded.finish(
      NextResponse.json(
        { error: "owner_only", message: "Reviewing memories is reserved for the demo owner." },
        { status: 403 },
      ),
    )
  }

  // Opaque storage partition, never accepted as authorization. Check it again
  // on writes in case the visitor or deployment changed after discovery.
  const scope = createHmac("sha256", internalToken ?? "local")
    .update(
      JSON.stringify([
        "navlog-review",
        SERVER_URL,
        process.env.VERCEL_DEPLOYMENT_ID,
        guarded.visitorId,
        adminToken,
      ]),
    )
    .digest("base64url")
  if (restricted && request.method !== "GET" && request.headers.get(SCOPE_HEADER) !== scope)
    return guarded.finish(NextResponse.json({ error: "session_changed" }, { status: 403 }))
  const review = await reviewRequest(request, path)
  if (!review) return guarded.finish(NextResponse.json({ error: "Not proxied" }, { status: 403 }))

  try {
    const identity = upstreamHeaders({ internalToken, visitorId: guarded.visitorId })
    if (review.remove) {
      // Store DELETE can also remove active facts. Inspect under this exact
      // principal, then forward the same revision so a race fails closed.
      const current = await fetch(target + itemQuery(review.remove), {
        headers: identity,
        method: "GET",
        signal: request.signal,
        redirect: "error",
        cache: "no-store",
      })
      if (!current.ok) return guarded.finish(new Response(null, { status: current.status }))
      const item = await current.json()
      if (
        current.headers.get("etag") !== review.headers["if-match"] ||
        item.value?.status !== "candidate" ||
        item.key !== review.remove.key ||
        JSON.stringify(item.namespace) !== JSON.stringify(review.remove.namespace)
      )
        return guarded.finish(new Response(null, { status: 412 }))
    }
    const upstream = await fetch(target + (review.query ?? ""), {
      ...review.init,
      headers: { ...identity, ...review.headers },
    })
    const headers = new Headers({ "cache-control": "no-store" })
    if (owner && path[0] === "agents" && upstream.ok) headers.set(SCOPE_HEADER, scope)
    for (const name of ["content-type", "etag"]) {
      const value = upstream.headers.get(name)
      if (value !== null) headers.set(name, value)
    }
    return guarded.finish(new Response(upstream.body, { headers, status: upstream.status }))
  } catch {
    return guarded.finish(
      NextResponse.json({ error: "Cannot reach the B4.run server." }, { status: 502 }),
    )
  }
}

export const GET = forward
export const POST = forward
export const DELETE = forward
