import { formatErrorChain } from "./runtime-error-report.js"
import { b4ErrorCodeOf } from "./server-errors.js"

type ReadinessCheck =
  | { readonly status: "ready" }
  | { readonly status: "not_ready"; readonly code?: string }

export interface ReadinessReport {
  readonly status: "ready" | "not_ready"
  readonly checks: Record<string, ReadinessCheck>
}

// An impossible public Thread ID exercises the real schema without disclosing data.
export const READINESS_PROBE_THREAD_ID = "b4-readyz-probe"

export async function awaitReady(store: unknown): Promise<void> {
  const ready = (store as { ready?: unknown }).ready
  if (typeof ready === "function") await (ready as () => Promise<void>).call(store)
}

/** Only registry codes are public. Driver causes are for the operator. */
export async function runReadinessChecks(
  probes: Record<string, () => Promise<void>>,
  logged: Set<string>,
): Promise<ReadinessReport> {
  const checks: Record<string, ReadinessCheck> = {}
  await Promise.all(
    Object.entries(probes).map(async ([name, probe]) => {
      try {
        await probe()
        checks[name] = { status: "ready" }
      } catch (error) {
        const code = b4ErrorCodeOf(error)
        checks[name] = { status: "not_ready", ...(code ? { code } : {}) }
        // Driver messages can contain URLs, query parameters and credentials.
        // Keep a bounded set of actionable connection diagnostics, never the text.
        const reason =
          code ??
          /\b(?:ECONNREFUSED|ENOTFOUND|ETIMEDOUT|ECONNRESET|EAI_AGAIN)\b/.exec(
            formatErrorChain(error),
          )?.[0] ??
          "unavailable"
        const line = `readiness check ${name} failed (${reason})`
        // The normal request path reports this same configuration failure.
        const key = name === "runtime" && error instanceof Error ? error.message : line
        if (!logged.has(key)) {
          logged.add(key)
          console.error(`B4.run runtime not ready — ${line}`)
        }
      }
    }),
  )
  const ready = Object.values(checks).every((check) => check.status === "ready")
  return { checks, status: ready ? "ready" : "not_ready" }
}

export function readinessResponse(report: ReadinessReport): Response {
  return Response.json(report, {
    status: report.status === "ready" ? 200 : 503,
    headers: { "cache-control": "no-store" },
  })
}

/** Bound the full probe (including pool creation) below the chart's five-second
 * timeout. Late queries retain their own request lifetime through disposal. */
export async function boundReadiness(serving: Promise<Response>): Promise<Response> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      serving,
      new Promise<Response>((resolve) => {
        timer = setTimeout(
          () =>
            resolve(
              readinessResponse({
                status: "not_ready",
                checks: { runtime: { status: "not_ready", code: "timeout" } },
              }),
            ),
          4_000,
        )
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}
