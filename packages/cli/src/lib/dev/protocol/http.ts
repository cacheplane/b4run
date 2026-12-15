import { defaultProtocolLimits } from "../../runtime/protocol-limits.js"
import { RequestBodyTooLargeError, readBoundedText } from "../bounded-body.js"
import { ProtocolError } from "./errors.js"
import { parseProtocolJson } from "./validate.js"

// Capture the validated transport envelope once, independent of body stream
// ownership. Every middleware invocation receives a fresh copy so mutation
// cannot reach admission, a sibling Agent or a later authorization pass.
const requestLimits = new WeakMap<Request, number>()
export function bindProtocolRequestLimit(request: Request, bytes: number) {
  requestLimits.set(request, bytes)
}

const envelopes = new WeakMap<Request, unknown>()
export function protocolMiddlewareBody(request: Request): { body?: unknown } {
  return envelopes.has(request) ? { body: structuredClone(envelopes.get(request)) } : {}
}

export function bindProtocolBody(request: Request, body: unknown) {
  envelopes.set(request, structuredClone(body))
}

export async function readProtocolBody(request: Request): Promise<unknown> {
  try {
    const limit = requestLimits.get(request) ?? defaultProtocolLimits.requestBytes
    const body = parseProtocolJson(await readBoundedText(request, limit, { fatal: true }))
    bindProtocolBody(request, body)
    return body
  } catch (error) {
    if (error instanceof ProtocolError) throw error
    throw new ProtocolError(
      error instanceof RequestBodyTooLargeError ? "body_too_large" : "malformed_json",
    )
  }
}

export async function requireEmptyBody(request: Request): Promise<void> {
  try {
    await readBoundedText(request, 0)
  } catch {
    throw new ProtocolError("invalid_request")
  }
}

export function requireNoQuery(url: URL): void {
  if (url.search) throw new ProtocolError("invalid_request")
}

export function protocolQuery(url: URL): Record<string, string> {
  const query: Record<string, string> = Object.create(null)
  for (const [key, value] of url.searchParams) {
    if (Object.hasOwn(query, key)) throw new ProtocolError("invalid_request")
    query[key] = value
  }
  return query
}
