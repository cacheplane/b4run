import { createHash } from "node:crypto"
import { writeFileSync } from "node:fs"
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http"
import { join } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"

/**
 * happy:                prepareReview result, then the exportForReview gate (parks)
 * gate_before_prepare:  the gate arrives with no prepareReview result (digest unknown)
 * route_error:          done with output.error
 * no_candidate:         done without a candidate or a gate
 * edits_only:           emits two tool_result frames for writeFile and then a clean done, with
 *                       no interrupt and no candidate claim
 * hang:                 one chunk frame, then ping comments until cancelled
 * close_midway:         prepareReview result, then the socket is destroyed; the run parks on the gate 50 ms later
 * unexpected_interrupt: a `command` kind interrupt instead of the gate
 * reattach_ends_busy:   prepareReview result, then the socket is destroyed and the turn never
 *                       ends: the thread keeps reporting `busy`, and a reattached GET stream
 *                       ends without a terminal frame instead of waiting for one. The only
 *                       shape in which a reattachment can end while the run is still live,
 *                       which is what the controller's reattach bound is for.
 */
export type RunBehaviour =
  | "happy"
  | "gate_before_prepare"
  | "route_error"
  | "no_candidate"
  | "edits_only"
  | "edits_only_close_midway"
  | "hang"
  | "close_midway"
  | "reattach_ends_busy"
  | "unexpected_interrupt"
/** What a resume with payload `once` does. `deny` always ends the turn without a receipt. */
export type ResumeBehaviour = "receipt" | "no_receipt" | "route_error"

export interface FakeWorkerOptions {
  readonly outboxDir: string
  /**
   * Id for the FIRST thread this worker creates, instead of an invented one. Only the
   * end-to-end lane needs it: there the thread already exists, with a real workspace a real
   * builder filled, and the controller has to be pointed at that one.
   */
  readonly threadId?: string
  readonly run?: RunBehaviour
  readonly resume?: ResumeBehaviour
  /** Milliseconds between frames; keep small in tests. */
  readonly frameDelayMs?: number
}

export interface LoggedRequest {
  readonly method: string
  readonly path: string
  readonly body: unknown
  /** The request's `authorization` header, as received. */
  readonly authorization: string | undefined
}

interface Thread {
  readonly id: string
  agentId: string
  runId: string | null
  pause: string
  status: "idle" | "busy" | "interrupted"
  runActive: boolean
  resumeActive: boolean
  pending: Record<string, unknown> | null
  /** Ends the live POST stream (hang) with the given terminal frame. */
  endLive: ((done: unknown) => void) | null
  /** Reattached GET streams waiting for this run's terminal frame. */
  waiters: Set<(done: unknown) => void>
  /** The staged workspace `POST /threads` named, as sent. */
  readonly workspace: unknown
}

export interface FakeWorker {
  readonly baseUrl: string
  readonly digest: string
  readonly candidate: Record<string, unknown>
  readonly requests: LoggedRequest[]
  behaviour: { run: RunBehaviour; resume: ResumeBehaviour }
  thread(id: string): Readonly<Thread> | undefined
  waitForRunStart(threadId: string): Promise<void>
  /**
   * What a worker restarted after a `kill -9` holds: the thread's persisted status still
   * says `busy`, and no run is in memory behind it, so a reattach answers `live: false`.
   */
  markStaleBusy(threadId: string): void
  /**
   * The next request with this method answers `status` with an error body (and `code`, when
   * given) instead of being served; queued, one per call. A `429` carries `retry-after: 1`.
   */
  failNext(method: string, status: number, code?: string): void
  /** Digests `PUT /workspace/sources/:digest` has staged. */
  readonly staged: ReadonlySet<string>
  close(): Promise<void>
}

const DIGEST = createHash("sha256").update("fake-candidate").digest("hex")
const CANDIDATE = {
  version: 1,
  workspaceId: "fake-workspace",
  sourceDigest: "a".repeat(64),
  changes: { "src/cli.ts": "export const fixed = true\n" },
  receiptDigest: DIGEST,
}

function errorBody(message: string, code?: string) {
  return JSON.stringify({ message, ...(code ? { code } : {}) })
}

function json(res: ServerResponse, status: number, body: string) {
  res.writeHead(status, { "content-type": "application/json" })
  res.end(body)
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  try {
    for await (const chunk of req) chunks.push(chunk as Buffer)
  } catch {
    return null
  }
  const text = Buffer.concat(chunks).toString("utf8")
  if (text === "") return null
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

class Sse {
  constructor(
    private readonly res: ServerResponse,
    private readonly thread: Thread,
  ) {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" })
    res.on("error", () => {})
    this.frame("metadata", {
      run: {
        run_id: thread.runId,
        thread_id: thread.id,
        status: "pending",
        metadata: { b4: { continuation: "closed" } },
      },
    })
    res.flushHeaders()
  }
  frame(event: string, data: unknown) {
    if (event === "interrupt" || event === "chunk") return
    if (event === "done") {
      const output = (data as { output: { error?: string; cancelled?: boolean } }).output
      const status =
        this.thread.pending || output?.cancelled
          ? "interrupted"
          : output?.error
            ? "error"
            : "success"
      event = "end"
      data = {
        run: {
          run_id: this.thread.runId,
          thread_id: this.thread.id,
          status,
          metadata: { b4: { continuation: this.thread.pending ? "waiting" : "closed" } },
        },
        values: output,
      }
    } else if (event !== "metadata") {
      data = { namespace: [], name: event, payload: data }
      event = "custom"
    }
    this.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
  }
  comment(text: string) {
    this.res.write(`: ${text}\n\n`)
  }
  end() {
    this.res.end()
  }
  /** Cut the socket, but only once the frames already written have reached it. */
  async destroy() {
    await new Promise<void>((resolve) => {
      this.res.write(": flush\n\n", () => resolve())
    })
    // The write callback means "handed to the socket", not "read by the client": yield once
    // more so the frames already written are not lost with the connection.
    await new Promise<void>((resolve) => setImmediate(resolve))
    this.res.destroy()
  }
}

export async function createFakeWorker(options: FakeWorkerOptions): Promise<FakeWorker> {
  const threads = new Map<string, Thread>()
  const requests: LoggedRequest[] = []
  const behaviour = { run: options.run ?? "happy", resume: options.resume ?? "receipt" }
  const delay = options.frameDelayMs ?? 5
  let counter = 0,
    threadSequence = 0
  const runStarted = new Map<string, () => void>()
  /** Consumed by the first POST /threads; every later thread gets an invented id. */
  let assignedThreadId = options.threadId
  const closing = new AbortController()
  const failures: { method: string; status: number; code: string | undefined }[] = []
  const staged = new Set<string>()

  /** Sleeps for `ms`, or resolves `true` early if `close()` has fired — the caller must stop writing. */
  async function sleepOrAbort(ms: number): Promise<boolean> {
    try {
      await sleep(ms, undefined, { signal: closing.signal })
      return false
    } catch (err) {
      if (closing.signal.aborted) return true
      throw err
    }
  }

  const gateInterrupt = () => ({
    interruptId: `perm-export-${++counter}`,
    type: "permission-request",
    kind: "tool",
    detail: {
      toolName: "exportForReview",
      argsPreview: JSON.stringify({ candidate: CANDIDATE }).slice(0, 500),
      suggestedPattern: "exportForReview",
    },
  })
  const prepareResult = () => ({
    id: "call-2",
    name: "prepareReview",
    output: JSON.stringify({
      task: "cli-flags",
      candidate: CANDIDATE,
      diff: "--- a/src/cli.ts\n+++ b/src/cli.ts\n",
      verification: { passed: true },
    }),
  })

  function notify(thread: Thread, done: unknown) {
    for (const waiter of thread.waiters) waiter(done)
    thread.waiters.clear()
  }
  /** The turn finished with no pending prompt. */
  function finishRun(thread: Thread, sse: Sse | null) {
    thread.runActive = false
    thread.endLive = null
    thread.status = "idle"
    notify(thread, { output: {} })
    sse?.end()
  }
  /** The turn parked on `thread.pending`. */
  function parkRun(thread: Thread, sse: Sse | null) {
    thread.runActive = false
    thread.endLive = null
    thread.status = "interrupted"
    notify(thread, { output: {} })
    sse?.end()
  }

  async function streamRun(thread: Thread, sse: Sse) {
    const kind = behaviour.run
    if (kind === "route_error") {
      sse.frame("done", { output: { error: "route exploded" } })
      return finishRun(thread, sse)
    }
    if (kind === "no_candidate") {
      sse.frame("chunk", "I could not repair it.")
      sse.frame("done", { output: {} })
      return finishRun(thread, sse)
    }
    if (kind === "edits_only") {
      // The runtime forwards each finished model call's counts as a `usage` frame.
      sse.frame("usage", {
        provider: "openai",
        model: "gpt-5-mini",
        usage_metadata: {
          input_tokens: 1200,
          output_tokens: 80,
          total_tokens: 1280,
          input_token_details: { audio: 0, cache_read: 1000 },
          output_token_details: { audio: 0, reasoning: 30 },
        },
      })
      sse.frame("tool_result", { id: "call-1", name: "readFile", output: "TASK.md contents" })
      if (await sleepOrAbort(delay)) return
      sse.frame("usage", {
        provider: "openai",
        model: "gpt-5-mini",
        usage_metadata: { input_tokens: 2500, output_tokens: 400, total_tokens: 2900 },
      })
      sse.frame("tool_result", { id: "call-2", name: "writeFile", output: "written" })
      if (await sleepOrAbort(delay)) return
      sse.frame("chunk", "Repair written.")
      sse.frame("done", { output: {} })
      return finishRun(thread, sse)
    }
    if (kind === "edits_only_close_midway") {
      sse.frame("tool_result", { id: "call-1", name: "readFile", output: "TASK.md contents" })
      sse.frame("tool_result", { id: "call-2", name: "writeFile", output: "written" })
      await sse.destroy()
      if (await sleepOrAbort(50)) return
      // No SSE to end: the turn finishes on a connection the controller no longer holds.
      return finishRun(thread, null)
    }
    if (kind === "hang") {
      // A real frame, not just a comment: the SSE parser drops comments, so a comment-only
      // hang would never let the controller observe the run as started.
      sse.frame("chunk", "working")
      sse.comment("ping")
      await new Promise<void>((resolve) => {
        thread.endLive = (done) => {
          sse.frame("done", done)
          sse.end()
          resolve()
        }
      })
      return
    }
    if (kind === "unexpected_interrupt") {
      thread.pending = {
        interruptId: `perm-cmd-${++counter}`,
        type: "permission-request",
        kind: "command",
        detail: { command: "rm -rf /", suggestedPattern: "rm" },
      }
      sse.frame("interrupt", thread.pending)
      sse.frame("done", { output: {} })
      return parkRun(thread, sse)
    }
    if (kind === "gate_before_prepare") {
      thread.pending = gateInterrupt()
      sse.frame("interrupt", thread.pending)
      sse.frame("done", { output: {} })
      return parkRun(thread, sse)
    }
    sse.frame("tool_result", { id: "call-1", name: "readFile", output: "TASK.md contents" })
    if (await sleepOrAbort(delay)) return
    sse.frame("tool_result", prepareResult())
    if (kind === "close_midway") {
      await sse.destroy()
      if (await sleepOrAbort(50)) return
      thread.pending = gateInterrupt()
      return parkRun(thread, null)
    }
    if (kind === "reattach_ends_busy") {
      // Nothing clears runActive or status: the turn stays live for as long as the worker does.
      await sse.destroy()
      return
    }
    if (await sleepOrAbort(delay)) return
    thread.pending = gateInterrupt()
    sse.frame("interrupt", thread.pending)
    sse.frame("done", { output: {} })
    return parkRun(thread, sse)
  }

  async function streamResume(thread: Thread, sse: Sse, payload: string) {
    thread.resumeActive = true
    thread.pending = null
    thread.status = "busy"
    if (payload === "deny") {
      sse.frame("chunk", "Export was denied; stopping.")
      sse.frame("done", { output: {} })
    } else if (behaviour.resume === "route_error") {
      sse.frame("done", { output: { error: "export failed" } })
    } else {
      if (behaviour.resume === "receipt")
        writeFileSync(
          join(options.outboxDir, `${DIGEST}.json`),
          JSON.stringify({ task: "cli-flags", candidate: CANDIDATE, diff: "" }),
        )
      sse.frame("tool_result", { id: "call-3", name: "exportForReview", output: "exported" })
      sse.frame("done", { output: {} })
    }
    thread.resumeActive = false
    thread.status = "idle"
    sse.end()
  }

  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1")
    const body = await readBody(req)
    requests.push({
      method: req.method ?? "",
      path: url.pathname,
      body,
      authorization: req.headers.authorization,
    })
    const parts = url.pathname.split("/").filter(Boolean)

    const failure = failures.findIndex((f) => f.method === req.method)
    if (failure !== -1) {
      const [{ status, code }] = failures.splice(failure, 1) as [(typeof failures)[number]]
      res.writeHead(status, {
        "content-type": "application/json",
        ...(status === 429 ? { "retry-after": "1" } : {}),
      })
      return res.end(errorBody(`fake failure ${status}`, code))
    }

    // The real worker verifies the bundle byte for byte; the fake only requires the digest in
    // the path to be the body's, which is all a controller test can get wrong.
    if (req.method === "PUT" && parts[0] === "workspace" && parts[1] === "sources" && parts[2]) {
      const digest = parts[2]
      if ((body as { digest?: unknown } | null)?.digest !== digest)
        return json(res, 400, errorBody("digest mismatch", "digest_mismatch"))
      const held = staged.has(digest)
      staged.add(digest)
      return json(
        res,
        held ? 200 : 201,
        JSON.stringify({ digest, status: held ? "held" : "created" }),
      )
    }

    if (req.method === "POST" && url.pathname === "/threads") {
      const workspace = (body as { workspace?: { sourceDigest?: unknown } } | null)?.workspace
      if (
        workspace !== undefined &&
        !(typeof workspace?.sourceDigest === "string" && staged.has(workspace.sourceDigest))
      )
        return json(
          res,
          422,
          errorBody("Workspace source is not held", "workspace_source_not_held"),
        )
      const id =
        assignedThreadId ?? `5cd0b329-c378-40b0-9986-${String(++threadSequence).padStart(12, "0")}`
      assignedThreadId = undefined
      threads.set(id, {
        id,
        agentId: "",
        runId: null,
        pause: crypto.randomUUID(),
        status: "idle",
        runActive: false,
        resumeActive: false,
        pending: null,
        endLive: null,
        waiters: new Set(),
        workspace,
      })
      return json(
        res,
        200,
        JSON.stringify({
          thread_id: id,
          status: "idle",
          metadata: (body as { metadata?: unknown })?.metadata ?? {},
        }),
      )
    }

    // Thread deletion requires an existing, idle Thread.
    if (req.method === "DELETE" && parts[0] === "threads" && parts[1] && parts.length === 2) {
      const doomed = threads.get(parts[1])
      if (!doomed) return json(res, 404, errorBody("Not found", "not_found"))
      if (doomed.runActive || doomed.resumeActive)
        return json(res, 409, errorBody("Thread is busy", "thread_busy"))
      threads.delete(parts[1])
      res.writeHead(204)
      return res.end()
    }

    const request = body as {
      thread_id?: string
      agent_id?: string
      metadata?: { b4?: { expected?: { runId: string; pausedGeneration: string } } }
      input?: { decision?: string }
    }
    const opening = req.method === "POST" && url.pathname === "/runs/stream"
    const thread = opening
      ? threads.get(request?.thread_id ?? "")
      : parts[0] === "threads"
        ? threads.get(parts[1] ?? "")
        : parts[0] === "runs"
          ? [...threads.values()].find((t) => t.runId === parts[1])
          : undefined
    if (!thread) return json(res, 404, errorBody("Not found", "not_found"))
    const tail = parts.slice(2).join("/")
    if (req.method === "GET" && tail === "" && parts[0] === "threads") {
      const run = thread.runId
        ? {
            runId: thread.runId,
            agentId: thread.agentId,
            status:
              thread.runActive || thread.resumeActive
                ? "pending"
                : thread.pending
                  ? "interrupted"
                  : "success",
          }
        : null
      const pending = thread.pending
        ? [
            {
              runId: thread.runId,
              namespace: [],
              data: {
                interruptId: thread.pending.interruptId,
                b4: { pausedGeneration: thread.pause },
                payload: { type: "b4.permission", request: thread.pending },
              },
            },
          ]
        : []
      return json(
        res,
        200,
        JSON.stringify({
          thread_id: thread.id,
          status: thread.status,
          metadata: { b4: { run, pending } },
        }),
      )
    }
    if (opening && request?.metadata?.b4?.expected) {
      const expected = request.metadata.b4.expected
      if (
        !thread.pending ||
        expected.runId !== thread.runId ||
        expected.pausedGeneration !== thread.pause ||
        request.agent_id !== thread.agentId ||
        !request.input?.decision
      )
        return json(res, 409, errorBody("Changed input", "stale_generation"))
      thread.runId = crypto.randomUUID()
      await streamResume(thread, new Sse(res, thread), request.input.decision)
      return
    }
    if (opening) {
      if (!request.agent_id) return json(res, 422, errorBody("No agent", "invalid_argument"))
      if (thread.runActive || thread.resumeActive || thread.pending)
        return json(res, 409, errorBody("Thread is busy", "thread_busy"))
      thread.runId = crypto.randomUUID()
      thread.agentId = request.agent_id
      thread.runActive = true
      thread.status = "busy"
      runStarted.get(thread.id)?.()
      await streamRun(thread, new Sse(res, thread))
      return
    }

    if (req.method === "GET" && parts[0] === "runs" && tail === "stream") {
      const sse = new Sse(res, thread)
      if (!thread.runActive) {
        sse.frame("done", { output: {} })
        return sse.end()
      }
      // `reattach_ends_busy` ends the reattached stream although the run is still live.
      if (behaviour.run === "reattach_ends_busy") return sse.end()
      await new Promise<void>((resolve) => {
        thread.waiters.add((done) => {
          sse.frame("done", done)
          resolve()
        })
      })
      return sse.end()
    }

    if (req.method === "POST" && parts[0] === "runs" && tail === "cancel") {
      if (!thread.runActive) {
        res.writeHead(204)
        return res.end()
      }
      const done = { output: { cancelled: true } }
      thread.endLive?.(done)
      thread.runActive = false
      thread.endLive = null
      thread.status = "idle"
      notify(thread, done)
      res.writeHead(204)
      return res.end()
    }

    return json(res, 404, errorBody("Not found"))
  })

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const address = server.address()
  if (typeof address !== "object" || address === null) throw new Error("fake worker did not bind")

  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    digest: DIGEST,
    candidate: CANDIDATE,
    requests,
    behaviour,
    thread: (id) => threads.get(id),
    waitForRunStart(threadId) {
      const thread = threads.get(threadId)
      if (thread?.runActive) return Promise.resolve()
      return new Promise((resolve) => runStarted.set(threadId, resolve))
    },
    failNext(method, status, code) {
      failures.push({ method, status, code })
    },
    staged,
    markStaleBusy(threadId) {
      const thread = threads.get(threadId)
      if (!thread) throw new Error(`no thread ${threadId}`)
      thread.status = "busy"
      thread.runActive = false
    },
    async close() {
      closing.abort()
      for (const thread of threads.values()) {
        thread.endLive?.({ output: { cancelled: true } })
        notify(thread, { output: { cancelled: true } })
      }
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}
