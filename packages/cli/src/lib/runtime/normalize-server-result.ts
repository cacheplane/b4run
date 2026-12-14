import { parsePublicMessages } from "../dev/protocol/messages.js"
import {
  createRuntimeFailureResult,
  createRuntimeSuccessResult,
  type RuntimeExecutionMode,
  type RuntimeExecutionResult,
} from "./result.js"

export interface NormalizeServerResultOptions {
  readonly appRoot: string
  readonly finishedAt?: number
  readonly mode: RuntimeExecutionMode
  readonly responseBodyText: string
  readonly routeId: string
  readonly routePath: string
  readonly startedAt: number
  readonly statusCode: number
}

/** Only a settled Run can prove execution success. A transport failure or
 * invalid wait envelope gives no authority to retry a possibly accepted Run. */
export function normalizeServerResult(
  options: NormalizeServerResultOptions,
): RuntimeExecutionResult {
  const context = {
    appRoot: options.appRoot,
    executionSource: "server" as const,
    ...(options.finishedAt === undefined ? {} : { finishedAt: options.finishedAt }),
    mode: options.mode,
    routeId: options.routeId,
    routePath: options.routePath,
    startedAt: options.startedAt,
  }
  const failure = (message: string) =>
    createRuntimeFailureResult({ ...context, kind: "server_transport_error", message })

  if (options.statusCode !== 200)
    return failure(`Server transport failed for /runs/wait with HTTP ${options.statusCode}`)
  let body: unknown
  try {
    body = JSON.parse(options.responseBodyText)
  } catch {
    return failure("Server returned a malformed JSON payload for /runs/wait")
  }
  const invalid = () => failure("Server returned an invalid protocol output payload for /runs/wait")
  if (!isRecord(body) || !isRecord(body.run)) return invalid()
  const { run, values } = body
  if (run.status !== "success") {
    if (run.status !== "error" && run.status !== "timeout" && run.status !== "interrupted")
      return invalid()
    return createRuntimeFailureResult({
      ...context,
      kind: "execution_error",
      message: `Run settled with status ${run.status}`,
      details: { run_id: run.run_id, thread_id: run.thread_id, status: run.status },
    })
  }
  if (values !== undefined && !isRecord(values)) return invalid()
  let output: unknown = values
  if (body.messages !== undefined) {
    try {
      output = { ...values, messages: parsePublicMessages(body.messages) }
    } catch {
      return invalid()
    }
  } else if (values && Object.keys(values).length === 1 && Object.hasOwn(values, "output")) {
    output = values.output
  }
  return createRuntimeSuccessResult({ ...context, output })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
