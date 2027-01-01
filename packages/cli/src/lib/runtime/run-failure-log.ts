import { readRuntimeEnv } from "@b4run/core"
import { modelCallFailure } from "@b4run/langchain/internal/runtime"
import type { RuntimeRunRecord } from "@b4run/sdk/agent-protocol"
import { AnsweredRunError, HookFailedError, MiddlewareAfterError } from "../dev/middleware-after.js"
import { isEnvFlagSet } from "../signals/env.js"

const MAX_MESSAGE_LENGTH = 500
/** Masking sees no more of a message than this, so its cost has a ceiling. */
const MAX_MASKED_LENGTH = 4096
const MAX_CAUSE_DEPTH = 8
const MAX_ID_LENGTH = 200

/** Set to any value but `0` or `false` to leave `message=` out of the line. */
const NO_MESSAGE_ENV = "B4_LOG_ERROR_MESSAGE_DISABLED"

export interface FailedRun {
  readonly threadId: string
  /** Absent where no Run is stored, on a runtime with request-scoped stores. */
  readonly runId?: string
  readonly route: string | undefined
  /** The AG-UI client's own `runId`, when it is not the server's. */
  readonly clientRunId?: string
}

type Field = readonly [name: string, value: string | number | undefined]

export function failedRun(
  threadId: string,
  row: Pick<RuntimeRunRecord, "run" | "metadata">,
): FailedRun {
  const { submissionKind, submissionId } = row.metadata
  return {
    threadId,
    runId: row.run.run_id,
    route: row.run.agent_id,
    ...(submissionKind === "agui" && submissionId !== undefined && submissionId !== row.run.run_id
      ? { clientRunId: submissionId }
      : {}),
  }
}

/**
 * Write the operator's line for a Run that failed. Clients only learn that it
 * did. Never throws, whatever was thrown at it: it runs inside the executor's
 * settlement, where an exception would surface as a storage failure.
 */
export function logRunFailure(run: FailedRun, error: unknown): void {
  const line = formatRunFailure(run, error)
  if (line !== undefined) console.error(line)
}

/** The line for a Run whose owner died or was replaced. There is no error to describe. */
export function logLostRun(run: FailedRun): void {
  console.error(render([...identity(run), ["reason", "execution_lost"]]))
}

/** The line for a route that was still running when shutdown stopped waiting for it. */
export function logStuckRoute(run: FailedRun): void {
  console.error(render(identity(run), "route did not stop within the shutdown limit"))
}

/**
 * `undefined` for an `after` hook's `reject()`, which is an outcome the app
 * chose and not a failure; its text may quote the answer it refused.
 *
 * Only the fields named here are read off the error. A provider's error object
 * also carries the request, its headers and its body, which hold credentials
 * and the user's data, so it is never printed whole, and neither is its stack
 * or its cause chain.
 */
export function formatRunFailure(run: FailedRun, error: unknown): string | undefined {
  try {
    // An agent route hands over the hook's outcome wrapped.
    const outcome = error instanceof AnsweredRunError ? error.cause : error
    if (outcome instanceof MiddlewareAfterError) return undefined
    // A hook that threw has its own line, which knows to withhold the answer.
    if (outcome instanceof HookFailedError) return undefined
    const call = modelCallFailure(error)
    const source = call ? call.error : error
    return render([
      ...identity(run),
      ["error", errorClass(source)],
      ["message", messageOf(source)],
      ["status", httpStatus(source)],
      ["code", label(source, "code")],
      ["type", label(source, "type")],
      ["request_id", label(source, "requestID") ?? label(source, "request_id")],
      ["model", call?.model],
      ["attempts", call?.attempts],
    ])
  } catch {
    return render([...identity(run), ["error", "unprintable"]])
  }
}

function identity(run: FailedRun): Field[] {
  return [
    ["thread", run.threadId.slice(0, MAX_ID_LENGTH)],
    ["run", run.runId],
    ["client_run", run.clientRunId?.slice(0, MAX_ID_LENGTH)],
    ["route", run.route],
  ]
}

function render(fields: readonly Field[], event = "run failed"): string {
  return `B4.run ${event} — ${fields
    .filter(([, value]) => value !== undefined)
    .map(([name, value]) => `${name}=${name === "message" ? quote(value) : bare(value)}`)
    .join(" ")}`
}

/** Unquoted when it cannot be confused with the next field. */
function bare(value: unknown): string {
  const text = String(value)
  return /^[^\s"=\p{Cc}\p{Cf}]+$/u.test(text) ? text : quote(text)
}

/** JSON, plus the characters JSON leaves alone that break or reorder a line. */
function quote(value: unknown): string {
  return JSON.stringify(String(value)).replace(
    /[\p{Cc}\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/gu,
    (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`,
  )
}

/** A property of something thrown, which may be a hostile getter or a dead Proxy. */
function read(value: unknown, key: string): unknown {
  if ((typeof value !== "object" && typeof value !== "function") || value === null) return undefined
  try {
    return (value as Record<string, unknown>)[key]
  } catch {
    return undefined
  }
}

function readText(value: unknown, key: string): string | undefined {
  const text = read(value, key)
  return typeof text === "string" && text.length > 0 ? text : undefined
}

/** Provider SDK errors often leave `name` as "Error" and differ only in class. */
function errorClass(error: unknown): string {
  // Throws for a revoked Proxy, which then has nothing else to read either.
  if (!(error instanceof Error) && typeof error !== "object") return typeof error
  const name = readText(error, "name")
  const found =
    name !== undefined && name !== "Error"
      ? name
      : (readText(read(error, "constructor"), "name") ?? "Error")
  return maskCredentials(found).slice(0, MAX_ID_LENGTH)
}

/**
 * An error's message as a log line may carry it: credentials masked, cut to
 * length, and absent when the operator turned messages off.
 */
export function loggedMessage(error: unknown): string | undefined {
  return messageOf(error)
}

/** An error's class as a log line may carry it. */
export function loggedClass(error: unknown): string {
  return errorClass(error)
}

function messageOf(error: unknown): string | undefined {
  if (isEnvFlagSet(readRuntimeEnv(NO_MESSAGE_ENV))) return undefined
  const text =
    (typeof error === "object" && error !== null) || typeof error === "function"
      ? readText(error, "message")
      : String(error)
  if (text === undefined) return undefined
  const masked = maskCredentials(text.slice(0, MAX_MASKED_LENGTH))
  return masked.length > MAX_MESSAGE_LENGTH || text.length > MAX_MASKED_LENGTH
    ? `${masked.slice(0, MAX_MESSAGE_LENGTH)}…`
    : masked
}

/** A provider's machine-readable label, from the error or the response body it parsed. */
function label(error: unknown, key: string): string | undefined {
  const body = read(error, "error")
  for (const source of [error, body, read(body, "error")]) {
    const text = readText(source, key)
    // Anything with other characters, or that masks, is prose or a credential.
    if (text && /^[\w.:/-]{1,128}$/.test(text) && maskCredentials(text) === text) return text
  }
  return undefined
}

/** The HTTP status a failed request left on the error or on one it wraps. */
function httpStatus(error: unknown): number | undefined {
  let current = error
  for (let depth = 0; depth < MAX_CAUSE_DEPTH && current; depth++) {
    const response = read(current, "response")
    for (const status of [
      read(current, "status"),
      read(current, "statusCode"),
      read(response, "status"),
      read(response, "statusCode"),
    ])
      if (Number.isInteger(status) && Number(status) >= 100 && Number(status) <= 599)
        return Number(status)
    current = read(current, "cause")
  }
  return undefined
}

const MASK = "[redacted]"
/**
 * Common credential formats, which gateways and misconfigured proxies echo in
 * their messages. A safety net, not a filter: it knows nothing of prompts, and
 * an unlisted key format passes.
 */
const CREDENTIALS: readonly (readonly [pattern: RegExp, replacement: string])[] = [
  // To the end of the text when the closing line was cut off.
  [
    /-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----|$)/g,
    MASK,
  ],
  // The value may hold spaces, commas and semicolons: to its closing quote, or the line's end.
  [
    /((?:authorization|cookie)\\*["']?\s*[:=]\s*\\*)(?:"[^"]*"?|'[^']*'?|[^\s"'][^\r\n]*)/gi,
    `$1${MASK}`,
  ],
  [/\b(bearer|basic)\s+[\w.~+/=-]{8,}/gi, `$1 ${MASK}`],
  [
    /((?:api[-_ ]?key|subscription-key|(?:access|refresh|id|auth|session|security)[-_]?token|client[-_]?secret|secret[-_]?(?:access[-_]?)?key|private[-_]?key|passw(?:or)?d|x-amz-(?:signature|credential))\\*["']?\s*[:=]\s*\\*)(?:"[^"]*"?|'[^']*'?|[^\s"',&}]+)/gi,
    `$1${MASK}`,
  ],
  [/([?&;]key=|(?<![a-z0-9])(?:token|sig|signature)=)[^\s"'&]+/gi, `$1${MASK}`],
  [/(?<![A-Za-z0-9])(?:sk|pk|rk|gsk|xai)[-_][\w*-]{8,}/g, MASK],
  [/(?<![A-Za-z0-9])(?:gh[opsur]_|github_pat_|hf_|xox[a-z]-)[\w-]{8,}/g, MASK],
  [/(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{12,}/g, MASK],
  [/(?<![A-Za-z0-9])AIza[\w-]{20,}/g, MASK],
  [/(?<![\w-])eyJ[\w-]+\.[\w-]+\.[\w-]*/g, MASK],
  // A password may hold "/" and "@", so to the last "@" of the word.
  [/(:\/\/)[^\s/:@"'<>]*:[^\s"'<>]*@/g, `$1${MASK}@`],
  [/(:\/\/)[^\s/@"'<>]+@/g, `$1${MASK}@`],
]

function maskCredentials(text: string): string {
  return CREDENTIALS.reduce(
    (masked, [pattern, replacement]) => masked.replace(pattern, replacement),
    text,
  )
}
