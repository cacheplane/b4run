import { normalizeServerResult } from "./normalize-server-result.js"
import {
  createRuntimeFailureResult,
  formatErrorMessage,
  type RuntimeExecutionResult,
} from "./result.js"
import { createRouteAssistantId, routeAddress, routeParamNames } from "./route-identity.js"

const DEFAULT_SERVER_REQUEST_TIMEOUT_MS = 30_000

export interface ExecuteRouteServerOptions {
  readonly appRoot: string
  readonly baseUrl: string
  readonly input: unknown
  readonly mode: "agent" | "chain" | "graph" | "workflow"
  readonly routeId: string
  readonly routePath: string
  /** The app's routes. Given them, call the address `input` fills in, when it does. */
  readonly routes?: Parameters<typeof routeAddress>[2]
  /** The filled-in address got a 404, and the bracketed id is called instead. */
  readonly onBracketedFallback?: (address: string) => void
  readonly timeoutMs?: number
}

export async function executeRouteServer(
  options: ExecuteRouteServerOptions,
): Promise<RuntimeExecutionResult> {
  // An HTTP timeout does not prove execution-owner loss or authorize a retry.
  const startedAt = Date.now()
  const timeoutMs = options.timeoutMs ?? DEFAULT_SERVER_REQUEST_TIMEOUT_MS
  const controller = new AbortController()
  let timedOut = false
  const timeoutHandle = setTimeout(() => {
    timedOut = true
    controller.abort(new Error(`Timed out after ${timeoutMs}ms waiting for /runs/wait`))
  }, timeoutMs)

  try {
    const assistantId = createRouteAssistantId(options.routeId, options.mode)
    const post = (agentId: string) =>
      fetch(createRunsWaitUrl(options.baseUrl), {
        body: JSON.stringify({
          input: options.input,
          agent_id: agentId,
          metadata: { b4: { v: 1, submissionId: globalThis.crypto.randomUUID() } },
        }),
        headers: {
          "content-type": "application/json",
        },
        method: "POST",
        signal: controller.signal,
      })
    const address = filledInAddress(options) ?? assistantId
    let response = await post(address)
    // A server older than filled-in addresses knows only the bracketed id. An
    // unknown agent is refused before anything runs, so this is no retry of work.
    if (response.status === 404 && address !== assistantId) {
      await response.body?.cancel()
      options.onBracketedFallback?.(address)
      response = await post(assistantId)
    }
    const responseBodyText = await response.text()
    const finishedAt = Date.now()

    return normalizeServerResult({
      appRoot: options.appRoot,
      finishedAt,
      mode: options.mode,
      responseBodyText,
      routeId: options.routeId,
      routePath: options.routePath,
      startedAt,
      statusCode: response.status,
    })
  } catch (error) {
    const finishedAt = Date.now()
    const diagnostics = timedOut ? { timeoutMs } : undefined

    return createRuntimeFailureResult({
      appRoot: options.appRoot,
      executionSource: "server",
      kind: "server_transport_error",
      message: timedOut
        ? `Server transport timed out after ${timeoutMs}ms waiting for /runs/wait`
        : `Server transport failed for /runs/wait: ${formatErrorMessage(error)}`,
      mode: options.mode,
      finishedAt,
      routeId: options.routeId,
      routePath: options.routePath,
      startedAt,
      ...(diagnostics ? { diagnostics } : {}),
    })
  } finally {
    clearTimeout(timeoutHandle)
  }
}

/** The route's address with every dynamic segment taken from `input`, if it has them all. */
function filledInAddress(options: ExecuteRouteServerOptions): string | undefined {
  const { input, routes } = options
  const names = routeParamNames(options.routeId)
  if (!routes || names.length === 0 || typeof input !== "object" || input === null) return undefined
  const params: Record<string, string> = {}
  for (const name of names) {
    const value: unknown = Object.hasOwn(input, name) ? Reflect.get(input, name) : undefined
    if (typeof value !== "string") return undefined
    params[name] = value
  }
  try {
    return routeAddress({ id: options.routeId, kind: options.mode }, params, routes)
  } catch {
    // A lone surrogate has no URL encoding, so no address can carry it.
    return undefined
  }
}

function createRunsWaitUrl(baseUrl: string): URL {
  const url = new URL(baseUrl)
  const base = url.pathname.endsWith("/") ? url.pathname.slice(0, -1) : url.pathname
  url.pathname = `${base}/runs/wait`
  return url
}
