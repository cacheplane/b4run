import { createHash, randomUUID } from "node:crypto"
import type { CreateInput } from "./routes/input.js"
import type { RouteOutcome } from "./routes/outcome.js"

export class ControllerHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | undefined,
    message: string,
  ) {
    super(message)
    this.name = "ControllerHttpError"
  }
}

/** Stable UUIDv8 mapping. Work-order keys remain application data and
 * never appear as protocol resource identifiers. */
export function controllerThreadId(key: string) {
  const bytes = createHash("sha256").update("b4.software-factory.controller\0").update(key).digest()
  bytes[6] = ((bytes[6] ?? 0) & 15) | 128
  bytes[8] = ((bytes[8] ?? 0) & 63) | 128
  const hex = bytes.toString("hex", 0, 16)
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-")
}
async function read(response: Response) {
  const body = (await response.json().catch(() => ({}))) as {
    code?: string
    message?: string
    status?: string
    metadata?: { b4?: { run?: { runId: string; status: string } } }
    run?: { status: string }
    values?: RouteOutcome
  }
  if (!response.ok)
    throw new ControllerHttpError(
      response.status,
      body.code === "thread_busy" ? "run_in_flight" : body.code,
      body.message ?? `HTTP ${response.status}`,
    )
  return body
}

/** The controller's routes over the Agent Protocol. One thread per work order; `create` runs on a key-derived thread. */
export function createControllerClient(baseUrl: string, fetchImpl: typeof fetch = fetch) {
  const base = baseUrl.replace(/\/$/, "")
  async function run(
    threadId: string,
    route: string,
    input: unknown,
    signal?: AbortSignal,
  ): Promise<RouteOutcome> {
    const response = await fetchImpl(`${base}/runs/wait`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        thread_id: controllerThreadId(threadId),
        agent_id: route,
        if_not_exists: "create",
        input,
      }),
      ...(signal ? { signal } : {}),
    })
    const body = await read(response)
    if (body.run?.status === "interrupted")
      throw new ControllerHttpError(409, "run_cancelled", "Command interrupted")
    if (body.run?.status !== "success" || !body.values)
      throw new ControllerHttpError(500, "execution_error", "Controller execution failed")
    return body.values
  }
  async function current(id: string) {
    const response = await fetchImpl(`${base}/threads/${controllerThreadId(id)}`)
    return response.status === 404 ? null : read(response)
  }
  const withKey = (id: string, operationKey?: string) => ({
    id,
    ...(operationKey ? { operationKey } : {}),
  })
  return {
    create: (input: CreateInput) =>
      run(`create:${input.operationKey ?? randomUUID()}`, "/work-orders/create#workflow", input),
    dispatch: (id: string, operationKey?: string, signal?: AbortSignal) =>
      run(id, "/work-orders/dispatch#workflow", withKey(id, operationKey), signal),
    approve: (
      id: string,
      input: { revision: number; bundleDigest: string; operationKey?: string },
    ) => run(id, "/work-orders/approve#workflow", { id, ...input }),
    /** Returns a candidate-blocked work order to `received`; it does not dispatch. */
    retry: (id: string, operationKey?: string) =>
      run(id, "/work-orders/retry#workflow", withKey(id, operationKey)),
    /** Resumes a healable delivery block; awaits the worker, as approve does. */
    redeliver: (
      id: string,
      input: { revision: number; bundleDigest: string; operationKey?: string },
    ) => run(id, "/work-orders/redeliver#workflow", { id, ...input }),
    deny: (id: string, operationKey?: string) =>
      run(id, "/work-orders/deny#workflow", withKey(id, operationKey)),
    /** Starts intake and awaits the drafter turn and the oracle proof, like `dispatch`. */
    intake: (id: string, operationKey?: string, signal?: AbortSignal) =>
      run(id, "/work-orders/intake#workflow", withKey(id, operationKey), signal),
    approveIntake: (
      id: string,
      input: { revision: number; taskDigest: string; operationKey?: string },
    ) => run(id, "/work-orders/approve-intake#workflow", { id, ...input }),
    /** Awaits the redraft the rejection starts, when attempts remain. */
    rejectIntake: (
      id: string,
      input: { note: string; operationKey?: string },
      signal?: AbortSignal,
    ) => run(id, "/work-orders/reject-intake#workflow", { id, ...input }, signal),
    cancel: (id: string, operationKey?: string) =>
      run(id, "/work-orders/cancel#workflow", withKey(id, operationKey)),
    reconcile: () => run("controller", "/reconcile#workflow", {}),
    /**
     * The runtime's status for the work order's thread, read-only (`GET /threads/<id>`):
     * `busy` while a command runs on it, `none` when the runtime has no thread for it. The
     * runtime persists the status, so a controller killed mid-run leaves `busy` behind.
     */
    async threadStatus(id: string): Promise<string> {
      const thread = await current(id)
      return thread ? (thread.status ?? "unknown") : "none"
    },
    async interrupt(id: string): Promise<"interrupted" | "no_run_in_flight"> {
      const run = (await current(id))?.metadata?.b4?.run
      if (run?.status !== "pending") return "no_run_in_flight"
      const result = await fetchImpl(`${base}/runs/${encodeURIComponent(run.runId)}/cancel`, {
        method: "POST",
      })
      if (result.status === 404) return "no_run_in_flight"
      if (result.status !== 204) {
        await read(result)
        throw new ControllerHttpError(
          result.status,
          "invalid_response",
          "Unexpected cancellation response",
        )
      }
      return "interrupted"
    },
  }
}
export type ControllerClient = ReturnType<typeof createControllerClient>
