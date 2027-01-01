import { modelCallFailure } from "@b4run/langchain/internal/runtime"
import { MiddlewareAfterError } from "../dev/middleware-after.js"
import { serializeError } from "../dev/runtime-error-report.js"

const MAX_MESSAGE_LENGTH = 500
const MAX_CAUSE_DEPTH = 8

/**
 * The operator's line for a Run that failed. Clients only learn that it did.
 *
 * Only the fields named here are read off the error. A provider's error object
 * also carries the request, its headers and its body, which hold credentials
 * and the user's data, so it is never printed whole, and neither is its stack
 * or its cause chain.
 */
export function formatRunFailure(
  run: {
    readonly threadId: string
    readonly runId: string
    readonly route: string | undefined
  },
  error: unknown,
): string {
  const call = modelCallFailure(error)
  const source = call ? call.error : error
  const { message } = serializeError(source)
  const status = httpStatus(source)
  const fields: [string, string | number | undefined][] = [
    ["thread", run.threadId],
    ["run", run.runId],
    ["route", run.route],
    ["error", errorClass(source)],
    ["message", truncate(redactCredentials(message))],
    ["status", status],
    ["model", call?.model],
    ["attempts", call?.attempts],
  ]
  return `B4.run run failed — ${fields
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `${key}=${key === "message" ? JSON.stringify(value) : field(value)}`)
    .join(" ")}`
}

/** Provider SDK errors often leave `name` as "Error" and differ only in class. */
function errorClass(error: unknown): string {
  if (!(error instanceof Error)) return serializeError(error).name ?? typeof error
  return error.name && error.name !== "Error" ? error.name : error.constructor.name || "Error"
}

/** Bare when it cannot be confused with the next field, otherwise quoted onto one line. */
function field(value: unknown): string {
  const text = String(value)
  return /^[^\s"=\p{Cc}]+$/u.test(text) ? text : JSON.stringify(text)
}

function truncate(text: string): string {
  return text.length > MAX_MESSAGE_LENGTH ? `${text.slice(0, MAX_MESSAGE_LENGTH)}…` : text
}

/** Gateways and misconfigured proxies echo credentials in their messages. */
function redactCredentials(text: string): string {
  return text
    .replace(
      /(\b(?:proxy-)?authorization["']?\s*[:=]\s*["']?)(?:[a-z]+\s+)?[^\s"',}]+/gi,
      "$1[redacted]",
    )
    .replace(/\b(bearer|basic)\s+[\w.~+/=-]{8,}/gi, "$1 [redacted]")
    .replace(
      /(\b(?:x-)?(?:goog-)?(?:api[-_]?key|access[-_]?token|client[-_]?secret|password)["']?\s*[:=]\s*["']?)[^\s"',&}]+/gi,
      "$1[redacted]",
    )
    .replace(/\b(?:sk|pk|rk|gsk|xai)[-_][\w*-]{8,}/g, "[redacted]")
    .replace(/([?&]key=)[^\s"'&]+/gi, "$1[redacted]")
    .replace(/\bAIza[\w-]{20,}/g, "[redacted]")
    .replace(/(:\/\/)[^\s/@]+@/g, "$1[redacted]@")
}

function statusOf(value: unknown): number | undefined {
  if (typeof value !== "object" || value === null) return undefined
  const { status, statusCode } = value as {
    status?: unknown
    statusCode?: unknown
  }
  return [status, statusCode].find(
    (code): code is number =>
      typeof code === "number" && Number.isInteger(code) && code >= 100 && code <= 599,
  )
}

/** The HTTP status a failed request left on the error or on one it wraps. */
function httpStatus(error: unknown): number | undefined {
  let current = error
  for (let depth = 0; depth < MAX_CAUSE_DEPTH; depth++) {
    // A rejection's status is the app's own verdict, not a provider's answer.
    if (typeof current !== "object" || current === null || current instanceof MiddlewareAfterError)
      return undefined
    const link = current as { response?: unknown; cause?: unknown }
    const status = statusOf(link) ?? statusOf(link.response)
    if (status !== undefined) return status
    current = link.cause
  }
  return undefined
}
