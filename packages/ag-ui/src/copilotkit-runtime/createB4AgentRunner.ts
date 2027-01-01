import { type BaseEvent, EventType } from "@ag-ui/core"
import { Observable } from "rxjs"
import { nativeThreadUUID } from "../view/native-thread.js"

/**
 * What the runner reads from a connect request. The host's request carries
 * more (agent id, the browser's headers, a join code); it is passed through to
 * the base runner's `connect` unchanged, and its headers are never read.
 */
export interface B4RunnerConnectRequest {
  readonly threadId: string
  /**
   * The identity CopilotKit resolved for the caller. Its runner reports another
   * owner's live run as not running, so the owner goes along with that check.
   */
  readonly ownerId?: string
}

/** The subscription a base runner's `connect` hands back (rxjs's `Subscription` by shape). */
export interface B4RunnerSubscription {
  unsubscribe(): void
}

/** An observer of a base runner's `connect` stream (rxjs's `Observer` by shape). */
export interface B4RunnerObserver {
  next(event: unknown): void
  error(error: unknown): void
  complete(): void
}

/**
 * The runner `createB4AgentRunner` extends, by shape: CopilotKit's
 * `InMemoryAgentRunner` (from `@copilotkit/runtime/v2`) fits it. Only
 * `connect` is overridden; `run`, `stop`, `isRunning` and the local-thread
 * methods stay the base runner's.
 */
export interface B4AgentRunnerBase {
  connect(request: B4RunnerConnectRequest): {
    subscribe(observer: B4RunnerObserver): B4RunnerSubscription
  }
  isRunning(request: { readonly threadId: string; readonly ownerId?: string }): Promise<boolean>
}

export interface B4AgentRunnerOptions {
  /** The B4 server's base URL: the origin `B4HttpAgent` posts `/agui/...` to. */
  readonly url: string
  /** Select the route that accepted an arbitrary native thread name. */
  readonly agentId?: string
  /**
   * Fetch for the replay read, and the only way to authenticate it: the runner
   * never forwards the connect request's headers (CopilotKit copies the
   * browser's `authorization` and `x-*` headers there, and forwarding them would
   * let a browser name another caller). It must carry the CURRENT caller's
   * identity, derived per request (for example from an `AsyncLocalStorage` the
   * route handler fills), never a fixed service credential: a fixed credential
   * lets any browser restore any thread whose id it knows. A read the thread
   * gate refuses (404) restores as an empty chat, with no error.
   */
  readonly fetch?: typeof fetch
  /**
   * Called once per replay that carried warnings (stamps the server could not
   * read). Defaults to `console.warn`.
   */
  readonly onWarnings?: (threadId: string, warnings: readonly string[]) => void
}

interface History {
  events: readonly BaseEvent[]
  cursor?: { threadId: string; generation: string; since: number; running: boolean }
}
interface NativeThread {
  readonly metadata?: {
    b4?: { v: number; generation: string; throughSeq: number; run?: { phase: string } | null }
  }

  readonly thread_id: string
  readonly values?: {
    readonly agui?: {
      readonly events: readonly BaseEvent[]
      readonly warnings: readonly string[]
      readonly truncated: boolean
      readonly canonicalThreadId?: string
    }
  }
}

/** `Array.prototype.findLastIndex` (ES2023; this package compiles against ES2022). */
function lastIndexOf<T>(items: readonly T[], match: (item: T) => boolean): number {
  for (let index = items.length - 1; index >= 0; index--) if (match(items[index] as T)) return index
  return -1
}

function isRunStart(event: BaseEvent): boolean {
  return event.type === EventType.RUN_STARTED
}

function isRunEnd(event: BaseEvent): boolean {
  return event.type === EventType.RUN_FINISHED || event.type === EventType.RUN_ERROR
}

/**
 * The replay without its trailing open turn: when the last `RUN_STARTED` has
 * no `RUN_FINISHED`/`RUN_ERROR` after it, that turn is the checkpoint's view
 * of a run still in flight, which the live tail carries in full.
 */
function withoutOpenTurn(events: readonly BaseEvent[]): readonly BaseEvent[] {
  const lastStart = lastIndexOf(events, isRunStart)
  if (lastStart === -1 || events.slice(lastStart + 1).some(isRunEnd)) return events
  return events.slice(0, lastStart)
}

/**
 * The live run's `RUN_STARTED` with `input.messages` cut to the final user
 * message. The in-memory runner records the client's whole message list there;
 * the earlier ones are already in the B4 history (under checkpoint ids) and
 * would render twice.
 */
function withLastUserMessageOnly(event: BaseEvent): BaseEvent {
  const input = (event as { input?: unknown }).input
  if (typeof input !== "object" || input === null) return event
  const messages = (input as { messages?: unknown }).messages
  if (!Array.isArray(messages)) return event
  const lastUserIndex = lastIndexOf(
    messages as readonly unknown[],
    (message) =>
      typeof message === "object" &&
      message !== null &&
      (message as { role?: unknown }).role === "user",
  )
  const lastUser = lastUserIndex === -1 ? undefined : messages[lastUserIndex]
  return {
    ...event,
    input: { ...input, messages: lastUser === undefined ? [] : [lastUser] },
  } as BaseEvent
}

/** True when the `RUN_STARTED` opens a run that answers interrupts (`input.resume`). */
function isResumeStart(event: BaseEvent): boolean {
  const input = (event as { input?: { resume?: unknown } }).input
  return Array.isArray(input?.resume) && input.resume.length > 0
}

/**
 * Where the live turn starts in the in-memory batch. A resumed run continues
 * the turn its parked run opened (B4 replays both as one turn), so when the
 * run right before it in the batch ended on an interrupt, the turn starts at
 * that parked run's `RUN_STARTED`.
 */
function liveTurnStart(replayed: readonly BaseEvent[], currentStart: number): number {
  if (!isResumeStart(replayed[currentStart] as BaseEvent)) return currentStart
  const parkedStart = lastIndexOf(replayed.slice(0, currentStart), isRunStart)
  if (parkedStart === -1) return currentStart
  const parkedEnd = replayed[currentStart - 1] as { type: string; outcome?: { type?: unknown } }
  const parked =
    parkedEnd.type === EventType.RUN_FINISHED && parkedEnd.outcome?.type === "interrupt"
  return parked ? parkedStart : currentStart
}

/** `url` without trailing slashes; a loop, not a regex, so a long run of slashes stays linear. */
function withoutTrailingSlashes(url: string): string {
  let end = url.length
  while (end > 0 && url.charCodeAt(end - 1) === 47) end--
  return url.slice(0, end)
}

/**
 * A CopilotKit runtime runner: an instance of a subclass of `Base` (pass
 * CopilotKit's `InMemoryAgentRunner`) with `connect` served from B4's storage.
 * `@b4run/ag-ui` never imports `@copilotkit/runtime`: the host supplies the
 * class, so the runner always extends the copy the host's runtime uses. Runs
 * are the base runner's (a run forwards to the route's agent and keeps
 * the live tail in this process). `connect` always reads the thread's history
 * from `GET /threads/:uuid`, so a reload, a restart or another instance
 * restores the chat, its activity and any parked approval from the checkpoint.
 * The read carries only what the configured `fetch` adds, so that fetch must
 * carry the current caller's identity; the browser's headers on the connect
 * request are never forwarded.
 *
 * Coordinated hosts use authorized journal notifications for live recovery.
 * On standalone hosts while a run is live here, the history drops its open head and the runner
 * appends this process's current run, from its `RUN_STARTED`, then passes the
 * live events through as they arrive. A resumed run is appended from the
 * parked run it answers, so the turn keeps its start. Limitation: when the
 * parked run ran on another instance (it is not in this process's memory),
 * the turn restores from the resume's `RUN_STARTED` only, until the next
 * reload after the run ends.
 */
export function createB4AgentRunner<R extends B4AgentRunnerBase>(
  Base: new () => R,
  options: B4AgentRunnerOptions,
): R {
  const url = withoutTrailingSlashes(options.url)
  const fetchImpl = options.fetch ?? globalThis.fetch
  const onWarnings =
    options.onWarnings ??
    ((threadId: string, warnings: readonly string[]) =>
      console.warn(`B4 replay of thread ${threadId}: ${warnings.join("; ")}`))

  /** Absent or denied threads cannot join a local live stream either. */
  async function readHistory(
    request: B4RunnerConnectRequest,
    signal: AbortSignal,
  ): Promise<History | undefined> {
    const threadId = await nativeThreadUUID(request.threadId)
    signal.throwIfAborted()
    const response = await fetchImpl(`${url}/threads/${threadId}`, {
      // Deliberately not `request.headers`: those come from the browser.
      headers: {
        accept: "application/json",
        "B4-Native-Thread-Id": encodeURIComponent(request.threadId),
        ...(options.agentId !== undefined
          ? { "B4-Native-Agent-Id": encodeURIComponent(options.agentId) }
          : {}),
      },
      redirect: "error",
      cache: "no-store",
      signal,
    })
    // A racing snapshot (409) remains an error so callers can retry the read.
    if (response.status === 404) {
      await response.body?.cancel()
      return
    }
    if (!response.ok) {
      await response.body?.cancel()
      throw new Error(`B4 replay of thread ${request.threadId} failed with ${response.status}`)
    }
    const result = (await response.json()) as NativeThread
    const replay = result?.values?.agui
    if (
      result?.thread_id !== threadId ||
      !replay ||
      !Array.isArray(replay.events) ||
      replay.events.some((event) => !event || typeof event.type !== "string") ||
      !Array.isArray(replay.warnings) ||
      replay.warnings.some((message) => typeof message !== "string") ||
      typeof replay.truncated !== "boolean"
    )
      throw new Error("Invalid native Thread snapshot")
    const warnings = replay.truncated
      ? [...replay.warnings, "Native history is truncated"]
      : replay.warnings
    if (warnings.length) onWarnings(request.threadId, warnings)
    const b4 = result.metadata?.b4
    const canonical = replay.canonicalThreadId
    if (canonical === undefined && !b4) return { events: replay.events }
    const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/
    if (
      typeof canonical !== "string" ||
      !uuid.test(canonical) ||
      b4?.v !== 1 ||
      typeof b4.generation !== "string" ||
      !uuid.test(b4.generation) ||
      !Number.isSafeInteger(b4.throughSeq) ||
      b4.throughSeq < 0
    )
      throw new Error("Invalid native recovery cursor")
    return {
      events: replay.events,
      cursor: {
        threadId: canonical,
        generation: b4.generation,
        since: b4.throughSeq,
        running: b4.run?.phase === "accepted" || b4.run?.phase === "running",
      },
    }
  }

  // A local runner indexes its buffer by the untrusted display name. Only the
  // authorized server can bind that name to the correct generation. Use ASP
  // lifecycle notifications to refresh the open turn without replaying a POST.
  async function follow(
    request: B4RunnerConnectRequest,
    signal: AbortSignal,
    history: History,
    emit: (event: BaseEvent) => void,
  ) {
    const cursor = history.cursor!
    const prefix = cursor.running ? withoutOpenTurn(history.events) : history.events
    for (const event of prefix) emit(event)
    if (!cursor.running) return
    const { threadId, generation, since } = cursor
    const response = await fetchImpl(url + "/threads/" + threadId + "/stream", {
      method: "POST",
      headers: { accept: "text/event-stream", "content-type": "application/json" },
      body: JSON.stringify({ channels: ["lifecycle"], since, b4: { v: 1, generation } }),
      signal,
      redirect: "error",
      cache: "no-store",
    })
    if (
      !response.ok ||
      !response.body ||
      !response.headers.get("content-type")?.startsWith("text/event-stream")
    ) {
      await response.body?.cancel()
      throw new Error("Unable to follow native Thread")
    }
    const reader = response.body
      .pipeThrough(new TextDecoderStream("utf-8", { fatal: true }))
      .getReader()
    let buffer = ""
    try {
      while (!signal.aborted) {
        const { done, value } = await reader.read()
        if (done) throw new Error("Thread stream ended before settlement")
        buffer += value
        if (buffer.length > 4194304) throw new Error("Thread event exceeds viewer limit")
        const frames = buffer.split(/\r?\n\r?\n/)
        buffer = frames.pop()!
        let changed = false
        for (const frame of frames) {
          const data = frame
            .split(/\r?\n/)
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5))
            .join("\n")
          if (!data) continue
          if (JSON.parse(data)?.type !== "event")
            throw new Error("Thread resynchronization required")
          changed = true
        }
        if (!changed) continue
        const next = await readHistory(request, signal)
        if (
          next?.cursor?.generation !== generation ||
          next.cursor.threadId !== threadId ||
          next.cursor.since < since ||
          next.events.length < prefix.length ||
          prefix.some(
            (event, i) =>
              isRunStart(event) &&
              (event as { runId?: string }).runId !== (next.events[i] as { runId?: string })?.runId,
          )
        )
          throw new Error("Thread changed during replay")
        if (next.cursor.running) continue
        for (const event of next.events.slice(prefix.length)) emit(event)
        return
      }
    } finally {
      await reader.cancel().catch(() => undefined)
    }
  }

  class B4AgentRunner extends (Base as new () => B4AgentRunnerBase) {
    override connect(request: B4RunnerConnectRequest): Observable<BaseEvent> {
      const connectLive = (live: B4RunnerConnectRequest) => super.connect(live)
      return new Observable<BaseEvent>((subscriber) => {
        const controller = new AbortController()
        let live: B4RunnerSubscription | undefined
        const running = {
          threadId: request.threadId,
          ...(request.ownerId !== undefined ? { ownerId: request.ownerId } : {}),
        }
        const restore = async (): Promise<void> => {
          // Narrow race: a run that starts in this process during the history read
          // is replayed as an open head with no live tail until the next reload.
          const wasRunning = await this.isRunning(running)
          const initial = await readHistory(request, controller.signal)
          if (controller.signal.aborted) return
          if (!initial) return subscriber.complete()
          if (initial.cursor) {
            await follow(request, controller.signal, initial, (event) => subscriber.next(event))
            return subscriber.complete()
          }
          const history = initial.events
          if (!wasRunning) {
            for (const event of history) subscriber.next(event)
            subscriber.complete()
            return
          }
          if (!(await this.isRunning(running))) {
            // The run ended while the history was read busy; its open head is stale.
            const settled = await readHistory(request, controller.signal)
            if (controller.signal.aborted) return
            for (const event of settled?.events ?? []) subscriber.next(event)
            subscriber.complete()
            return
          }
          if (controller.signal.aborted) return
          for (const event of withoutOpenTurn(history)) subscriber.next(event)
          // The in-memory runner replays its retained runs and the current run's
          // buffer synchronously during subscribe; only the current run (from its
          // RUN_STARTED) is new to the B4 history. Later events pass straight through.
          let buffer: BaseEvent[] | undefined = []
          let ended: { error: unknown } | "complete" | undefined
          // Set when the current run has not emitted yet: its RUN_STARTED arrives live.
          let cutNextRunStart = false
          live = connectLive(request).subscribe({
            next: (event) => {
              if (buffer !== undefined) {
                buffer.push(event as BaseEvent)
              } else if (cutNextRunStart && isRunStart(event as BaseEvent)) {
                cutNextRunStart = false
                subscriber.next(withLastUserMessageOnly(event as BaseEvent))
              } else {
                subscriber.next(event as BaseEvent)
              }
            },
            error: (error: unknown) => {
              if (buffer !== undefined) ended = { error }
              else subscriber.error(error)
            },
            complete: () => {
              if (buffer !== undefined) ended = "complete"
              else subscriber.complete()
            },
          })
          // CopilotKit 1.90.1 and later add their stored copy of the messages to
          // this batch: an empty MESSAGES_SNAPSHOT, then a full one. Either would
          // make the client drop the B4 history sent above. B4 emits none itself.
          const replayed = buffer.filter((event) => event.type !== EventType.MESSAGES_SNAPSHOT)
          buffer = undefined
          const currentStart = lastIndexOf(replayed, isRunStart)
          const lastRunClosed =
            currentStart !== -1 && replayed.slice(currentStart + 1).some(isRunEnd)
          if (currentStart === -1 || (lastRunClosed && ended === undefined)) {
            // Connected between run() and the run's first event: the batch holds
            // only finished runs the B4 history already has.
            cutNextRunStart = true
          } else {
            for (const event of replayed.slice(liveTurnStart(replayed, currentStart))) {
              subscriber.next(isRunStart(event) ? withLastUserMessageOnly(event) : event)
            }
          }
          if (ended === "complete") subscriber.complete()
          else if (ended !== undefined) subscriber.error(ended.error)
        }
        restore().catch((error: unknown) => {
          if (!controller.signal.aborted) subscriber.error(error)
        })
        return () => {
          controller.abort()
          live?.unsubscribe()
        }
      })
    }
  }
  return new B4AgentRunner() as unknown as R
}
