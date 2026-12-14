import { setTimeout as sleep } from "node:timers/promises"
import type { SourceBundle, StagedWorkspaceReference } from "@b4run/workspace"
import { parseSse } from "./sse.js"
import {
  CurrentThreadSchema,
  CustomFrameSchema,
  ErrorBodySchema,
  type InterruptFrame,
  InterruptFrameSchema,
  RunFrameSchema,
  StagedSourceResponseSchema,
  type StreamFrame,
  ThreadSchema,
} from "./wire.js"

export type ResumePayload = "once" | "deny"

export interface Resolution {
  readonly interruptId: string
  readonly payload: ResumePayload
}

export type CancelResult = "interrupted" | "no_run_in_flight" | "thread_not_found"

/** The nine Agent Protocol calls the controller uses. Nothing else is reachable through this type. */
export interface WorkerClient {
  /**
   * Stage a workspace's files on the worker (`PUT /workspace/sources/:digest`),
   * content-addressed: `created` for new bytes, `held` when the worker had them.
   */
  uploadSource(bundle: SourceBundle, signal?: AbortSignal): Promise<"created" | "held">
  /**
   * `POST /threads`. With `workspace`, the thread is created with the staged source it
   * names (uploaded first), and the worker refuses a digest it does not hold.
   */
  createThread(
    metadata: Record<string, unknown>,
    workspace?: StagedWorkspaceReference,
    signal?: AbortSignal,
  ): Promise<string>
  startRun(
    threadId: string,
    route: string,
    content: string,
    signal?: AbortSignal,
  ): Promise<AsyncIterable<StreamFrame>>
  reattach(threadId: string, signal?: AbortSignal): Promise<AsyncIterable<StreamFrame>>
  pendingInterrupts(threadId: string): Promise<InterruptFrame[]>
  resume(
    threadId: string,
    route: string,
    resolutions: readonly Resolution[],
    signal?: AbortSignal,
  ): Promise<AsyncIterable<StreamFrame>>
  cancel(threadId: string): Promise<CancelResult>
  getThread(threadId: string): Promise<{ threadId: string; status: string } | null>
  /**
   * `DELETE /threads/:id`: the thread, its workspace and its staged reference. Idempotent: the
   * worker answers 204 for successful deletion or 404 if already absent. A thread
   * with a turn in flight is refused (409 `thread_busy`).
   */
  deleteThread(threadId: string): Promise<"deleted" | "not_found">
}

/** A non-2xx HTTP response from the worker. Transport failures (fetch rejecting) propagate as the underlying error, not this type. */
export class WorkerHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | undefined,
    message: string,
    /** The response's `retry-after`, in milliseconds, when it gave one in seconds. */
    readonly retryAfterMs?: number,
  ) {
    super(`Worker responded ${status}${code ? ` (${code})` : ""}: ${message}`)
    this.name = "WorkerHttpError"
  }
}

async function toError(response: Response): Promise<WorkerHttpError> {
  // Retry only a standard, unambiguous pre-admission refusal. A legacy or
  // malformed error is final and its untrusted response body stays private.
  const parsed = ErrorBodySchema.safeParse(await response.json().catch(() => undefined))
  const code = parsed.data?.code
  const message = parsed.data?.message ?? "Unrecognized worker response"
  const retryAfter = Number(response.headers.get("retry-after") ?? Number.NaN)
  return new WorkerHttpError(
    response.status,
    code,
    message,
    Number.isFinite(retryAfter) && retryAfter >= 0 ? retryAfter * 1000 : undefined,
  )
}

/**
 * How often, and how patiently, a busy worker's `429` is retried. A worker takes one upload
 * at a time (`upload_in_flight`) and a few creates naming a workspace at a time
 * (`workspace_create_in_flight`); both refuse before anything is kept, so sending the same
 * request again is safe. Any other refusal, a `429` with another code included, is final.
 */
export interface BusyRetryOptions {
  /** Retries after the first attempt. Default 5. */
  readonly attempts?: number
  /** The first wait; doubled per retry, and never shorter than the worker's `retry-after`. Default 250. */
  readonly baseDelayMs?: number
  /** The longest single wait, whatever `retry-after` asks for. Default 5,000. */
  readonly maxDelayMs?: number
}

export interface HttpWorkerClientOptions {
  /** `FACTORY_WORKER_TOKEN`: sent as `authorization: Bearer <token>` on every request. */
  readonly token: string
  readonly fetch?: typeof fetch
  readonly busyRetry?: BusyRetryOptions
}

/** The `429` codes that mean "this worker is busy with another upload or create; send it again". */
const BUSY_CODES: ReadonlySet<string> = new Set(["upload_in_flight", "workspace_create_in_flight"])

export function createHttpWorkerClient(
  baseUrl: string,
  options: HttpWorkerClientOptions,
): WorkerClient {
  const base = baseUrl.replace(/\/$/, "")
  const fetchImpl = options.fetch ?? fetch
  const authorization = `Bearer ${options.token}`
  /** Every request, with no exception: the worker's policy denies anything without it. */
  const send = (url: string, init: RequestInit): Promise<Response> => {
    const headers = new Headers(init.headers)
    headers.set("authorization", authorization)
    // A redirect would carry the token to wherever it points: refuse it.
    return fetchImpl(url, { ...init, headers, redirect: "error" })
  }
  const retry = {
    attempts: options.busyRetry?.attempts ?? 5,
    baseDelayMs: options.busyRetry?.baseDelayMs ?? 250,
    maxDelayMs: options.busyRetry?.maxDelayMs ?? 5_000,
  }
  const threadPath = (threadId: string, tail = "") =>
    `${base}/threads/${encodeURIComponent(threadId)}${tail}`

  async function jsonRequest(url: string, init: RequestInit): Promise<Response> {
    const headers = new Headers(init.headers)
    if (!headers.has("content-type")) headers.set("content-type", "application/json")
    const response = await send(url, { ...init, headers })
    if (!response.ok) throw await toError(response)
    return response
  }

  /**
   * `jsonRequest`, sending the same request again while the worker answers that it is busy
   * (`BUSY_CODES`), at most `retry.attempts` more times. Only for the upload and the create,
   * whose busy refusals keep nothing; the body must be a string so it can be sent again.
   * The wait between attempts ends with the request's own signal: an aborted command stops
   * at once, with the signal's reason, and sends nothing more.
   */
  async function busyRetried(url: string, init: RequestInit & { body: string }): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await jsonRequest(url, init)
      } catch (error) {
        if (
          !(error instanceof WorkerHttpError) ||
          error.status !== 429 ||
          error.code === undefined ||
          !BUSY_CODES.has(error.code) ||
          attempt >= retry.attempts
        )
          throw error
        const asked = error.retryAfterMs ?? 0
        const wait = Math.min(retry.maxDelayMs, Math.max(asked, retry.baseDelayMs * 2 ** attempt))
        const signal = init.signal ?? undefined
        signal?.throwIfAborted()
        await sleep(wait, undefined, signal ? { signal } : {}).catch((cause: unknown) => {
          // `sleep` rejects with its own AbortError; the caller asked with its reason.
          signal?.throwIfAborted()
          throw cause
        })
      }
    }
  }

  async function current(threadId: string, signal?: AbortSignal) {
    const response = await send(threadPath(threadId), {
      method: "GET",
      ...(signal ? { signal } : {}),
    })
    if (response.status === 404) return null
    if (!response.ok) throw await toError(response)
    const thread = CurrentThreadSchema.parse(await response.json())
    if (thread.thread_id !== threadId) throw new Error("Unexpected Thread")
    return thread.metadata.b4
  }
  async function pending(threadId: string, runId?: string) {
    const snapshot = await current(threadId)
    if (!snapshot) throw new WorkerHttpError(404, "not_found", "Thread not found")
    if (runId && snapshot.run?.runId !== runId)
      throw new WorkerHttpError(409, "interrupt_mismatch", "Run changed")
    return snapshot.pending.map(({ data }) =>
      InterruptFrameSchema.parse({
        ...data.payload.request,
        type: "permission-request",
        interruptId: data.interruptId,
      }),
    )
  }
  /** Convert public Run events into the controller's small domain event set.
   * A disconnected observation without an end remains lost and is reconciled. */
  async function* observe(
    threadId: string,
    body: ReadableStream<Uint8Array>,
    joining?: string,
  ): AsyncGenerator<StreamFrame> {
    let runId: string | undefined
    for await (const frame of parseSse(body)) {
      if (frame.event === "metadata") {
        const { run } = RunFrameSchema.parse(frame.data)
        if (runId || run.thread_id !== threadId || (joining && joining !== run.run_id))
          throw new Error("Unexpected Run metadata")
        runId = run.run_id
        yield { event: "state", data: { live: run.status === "pending" } }
      } else if (frame.event === "custom") {
        const custom = CustomFrameSchema.safeParse(frame.data)
        if (custom.success && ["usage", "tool_result"].includes(custom.data.name))
          yield { event: custom.data.name, data: custom.data.payload }
      } else if (frame.event === "error") throw new Error("Worker observation failed")
      else if (frame.event === "end") {
        const { run, values } = RunFrameSchema.parse(frame.data)
        if (
          !runId ||
          runId !== run.run_id ||
          run.thread_id !== threadId ||
          run.status === "pending"
        )
          throw new Error("Unexpected Run outcome")
        const waiting = run.metadata.b4.continuation === "waiting"
        if (waiting) {
          if (run.status !== "interrupted") throw new Error("Unexpected Run continuation")
          const prompts = await pending(threadId, runId)
          if (!prompts.length) throw new Error("Missing Run prompts")
          for (const interrupt of prompts) yield { event: "interrupt", data: interrupt }
        }
        const output =
          waiting || run.status === "success"
            ? (values ?? {})
            : run.status === "interrupted"
              ? { cancelled: true }
              : { error: "Worker execution failed" }
        yield { event: "done", data: { output } }
        return
      }
    }
  }
  async function streamRequest(threadId: string, url: string, init: RequestInit, joining?: string) {
    const response = await jsonRequest(url, init)
    if (!response.body) throw new WorkerHttpError(response.status, undefined, "Stream had no body")
    return observe(threadId, response.body, joining)
  }
  function submit(
    threadId: string,
    route: string,
    fields: Record<string, unknown>,
    signal?: AbortSignal,
  ) {
    return streamRequest(threadId, `${base}/runs/stream`, {
      method: "POST",
      body: JSON.stringify({
        thread_id: threadId,
        agent_id: route,
        stream_mode: "custom",
        on_disconnect: "continue",
        ...fields,
      }),
      ...(signal ? { signal } : {}),
    })
  }
  return {
    async uploadSource(bundle, signal) {
      const response = await busyRetried(
        `${base}/workspace/sources/${encodeURIComponent(bundle.digest)}`,
        { method: "PUT", body: JSON.stringify(bundle), ...(signal ? { signal } : {}) },
      )
      const staged = StagedSourceResponseSchema.parse(await response.json())
      if (staged.digest !== bundle.digest)
        throw new WorkerHttpError(
          response.status,
          "digest_mismatch",
          `The worker staged ${staged.digest}, not ${bundle.digest}`,
        )
      return staged.status
    },
    async createThread(metadata, workspace, signal) {
      const response = await busyRetried(`${base}/threads`, {
        method: "POST",
        body: JSON.stringify({ metadata, ...(workspace !== undefined ? { workspace } : {}) }),
        ...(signal ? { signal } : {}),
      })
      return ThreadSchema.parse(await response.json()).thread_id
    },
    startRun(threadId, route, content, signal) {
      return submit(threadId, route, { messages: [{ role: "user", content }] }, signal)
    },
    async reattach(threadId, signal) {
      const run = (await current(threadId, signal))?.run
      if (run?.status !== "pending")
        return (async function* () {
          yield { event: "state", data: { live: false } }
        })()
      return streamRequest(
        threadId,
        `${base}/runs/${run.runId}/stream`,
        { method: "GET", ...(signal ? { signal } : {}) },
        run.runId,
      )
    },
    pendingInterrupts: pending,
    async resume(threadId, route, resolutions, signal) {
      const snapshot = await current(threadId, signal)
      const mismatch = () =>
        new WorkerHttpError(409, "interrupt_mismatch", "Pending approval changed")
      const first = snapshot?.pending[0]
      if (
        !first ||
        !snapshot ||
        snapshot.run?.agentId !== route ||
        snapshot.pending.length !== resolutions.length ||
        new Set(resolutions.map((r) => r.interruptId)).size !== resolutions.length
      )
        throw mismatch()
      const responses = snapshot.pending.map(({ runId, namespace, data }) => {
        const decision = resolutions.find((item) => item.interruptId === data.interruptId)?.payload
        if (
          !decision ||
          runId !== first.runId ||
          runId !== snapshot.run?.runId ||
          data.b4.pausedGeneration !== first.data.b4.pausedGeneration
        )
          throw mismatch()
        return {
          namespace,
          interruptId: data.interruptId,
          response: { decision, ...(data.b4.grant ? { grant: data.b4.grant } : {}) },
        }
      })
      return submit(
        threadId,
        route,
        {
          input: responses.length === 1 ? responses[0]?.response : { responses },
          metadata: {
            b4: {
              v: 1,
              submissionId: crypto.randomUUID(),
              expected: { runId: first.runId, pausedGeneration: first.data.b4.pausedGeneration },
            },
          },
        },
        signal,
      )
    },
    async cancel(threadId) {
      const snapshot = await current(threadId)
      if (!snapshot) return "thread_not_found"
      const run = snapshot.run
      if (run?.status !== "pending") return "no_run_in_flight"
      const response = await send(`${base}/runs/${run.runId}/cancel`, { method: "POST" })
      if (response.status === 204) return "interrupted"
      if (response.status === 404) return "no_run_in_flight"
      throw await toError(response)
    },
    async deleteThread(threadId) {
      const response = await send(threadPath(threadId), { method: "DELETE" })
      if (response.status === 404) return "not_found"
      if (!response.ok) throw await toError(response)
      return "deleted"
    },
    async getThread(threadId) {
      const response = await send(threadPath(threadId), { method: "GET" })
      if (response.status === 404) return null
      if (!response.ok) throw await toError(response)
      const thread = ThreadSchema.parse(await response.json())
      if (thread.thread_id !== threadId) throw new Error("Unexpected Thread")
      return { threadId: thread.thread_id, status: thread.status }
    },
  }
}
