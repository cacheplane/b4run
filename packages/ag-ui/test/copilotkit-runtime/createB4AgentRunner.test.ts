import { AbstractAgent } from "@ag-ui/client"
import type { BaseEvent, RunAgentInput } from "@ag-ui/core"
import { EventType } from "@ag-ui/core"
import { InMemoryAgentRunner } from "@copilotkit/runtime/v2"
import { from, lastValueFrom, Observable, ReplaySubject, Subject, tap, toArray } from "rxjs"
import { afterEach, describe, expect, it, vi } from "vitest"
import { createB4AgentRunner } from "../../src/copilotkit-runtime/index.ts"

const id = "46e9bc34-76c9-8ea2-8fb1-7adac6cd9cda"
const slash = "c14cddc0-33f6-8b9d-aa80-ea675cf280a0"
const EVENTS: BaseEvent[] = [
  { type: EventType.RUN_STARTED, threadId: "t-1", runId: "u-1" } as BaseEvent,
  {
    type: EventType.RUN_FINISHED,
    threadId: "t-1",
    runId: "u-1",
    outcome: { type: "success" },
  } as BaseEvent,
]

function jsonFetch(status: number, body: unknown) {
  return vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
    Response.json(body, { status }),
  )
}

afterEach(() => vi.restoreAllMocks())

describe("createB4AgentRunner(...).connect", () => {
  it("replays values.agui from GET /threads/:uuid from the B4 server when no run is live here", async () => {
    const fetch = jsonFetch(200, {
      thread_id: id,
      status: "idle",
      values: { agui: { events: EVENTS, warnings: [], truncated: false } },
    })
    const runner = createB4AgentRunner(InMemoryAgentRunner, { url: "http://b4.test/", fetch })
    const events = await lastValueFrom(runner.connect({ threadId: "t-1" }).pipe(toArray()))
    expect(events).toEqual(EVENTS)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(String(fetch.mock.calls[0]?.[0])).toBe(
      "http://b4.test/threads/46e9bc34-76c9-8ea2-8fb1-7adac6cd9cda",
    )
  })

  it("scopes a native slash-delimited ID to the server-configured Agent", async () => {
    const fetch = jsonFetch(200, {
      thread_id: slash,
      status: "idle",
      values: { agui: { events: [], warnings: [], truncated: false } },
    })
    await lastValueFrom(
      createB4AgentRunner(InMemoryAgentRunner, {
        url: "http://b4.test",
        fetch,
        agentId: "/chat#agent",
      })
        .connect({ threadId: "a/b" })
        .pipe(toArray()),
    )
    expect(new Headers(fetch.mock.calls[0]?.[1]?.headers).get("b4-native-agent-id")).toBe(
      "%2Fchat%23agent",
    )
    expect(new Headers(fetch.mock.calls[0]?.[1]?.headers).get("b4-native-thread-id")).toBe("a%2Fb")
    expect(String(fetch.mock.calls[0]?.[0])).toBe(
      "http://b4.test/threads/c14cddc0-33f6-8b9d-aa80-ea675cf280a0",
    )
  })

  it("never forwards the connect request's headers (auth comes from the host's fetch)", async () => {
    const fetch = jsonFetch(200, {
      thread_id: id,
      status: "idle",
      values: { agui: { events: [], warnings: [], truncated: false } },
    })
    await lastValueFrom(
      createB4AgentRunner(InMemoryAgentRunner, { url: "http://b4.test", fetch })
        .connect({
          threadId: "t-1",
          headers: {
            authorization: "Bearer browser",
            "b4-native-thread-id": "attack",
            "x-b4-visitor": "someone-else",
            Accept: "text/event-stream",
          },
        })
        .pipe(toArray()),
    )
    const headers = new Headers(fetch.mock.calls[0]?.[1]?.headers)
    expect(headers.get("authorization")).toBeNull()
    expect(headers.get("b4-native-thread-id")).toBe("t-1")
    expect(headers.get("x-b4-visitor")).toBeNull()
    expect(headers.get("accept")).toBe("application/json")
  })

  it.each([404])("completes empty on %i (nothing to restore)", async (status) => {
    const runner = createB4AgentRunner(InMemoryAgentRunner, {
      url: "http://b4.test",
      fetch: jsonFetch(status, { error: {} }),
    })
    expect(await lastValueFrom(runner.connect({ threadId: "t-1" }).pipe(toArray()))).toEqual([])
  })

  it("prevents denied viewers from joining an in-memory live producer", async () => {
    const runner = createB4AgentRunner(InMemoryAgentRunner, {
      url: "http://b4.test",
      fetch: jsonFetch(404, { code: "not_found" }),
    })
    vi.spyOn(runner, "isRunning").mockResolvedValue(true)
    const connect = vi.spyOn(InMemoryAgentRunner.prototype, "connect")
    expect(await lastValueFrom(runner.connect({ threadId: "t-1" }).pipe(toArray()))).toEqual([])
    expect(connect).not.toHaveBeenCalled()
  })
  it.each([
    [id, id],
    ["🧭/東京", "45a520a6-3679-851d-b0be-805834766963"],
  ])("binds %s to the canonical Thread resource", async (threadId, uuid) => {
    const fetch = jsonFetch(200, {
      thread_id: uuid,
      values: { agui: { events: [], warnings: [], truncated: false } },
    })
    const runner = createB4AgentRunner(InMemoryAgentRunner, { url: "http://b4.test", fetch })
    await lastValueFrom(runner.connect({ threadId }).pipe(toArray()))
    expect(fetch).toHaveBeenCalledWith(
      `http://b4.test/threads/${uuid}`,
      expect.objectContaining({ redirect: "error", cache: "no-store" }),
    )
    expect(new Headers(fetch.mock.calls[0]?.[1]?.headers).get("B4-Native-Thread-Id")).toBe(
      encodeURIComponent(threadId),
    )
  })
  it("rejects oversized encoded ids before making a request", async () => {
    const fetch = jsonFetch(404, {})
    const runner = createB4AgentRunner(InMemoryAgentRunner, { url: "http://b4.test", fetch })
    await expect(
      lastValueFrom(runner.connect({ threadId: "🧭".repeat(400) }).pipe(toArray())),
    ).rejects.toThrow()
    expect(fetch).not.toHaveBeenCalled()
  })
  it.each([
    { events: EVENTS },
    { thread_id: slash, values: { agui: { events: EVENTS, warnings: [], truncated: false } } },
    { thread_id: id, values: { agui: { events: [{}], warnings: [], truncated: false } } },
  ])("rejects stale, malformed or cross-thread snapshots", async (body) => {
    const runner = createB4AgentRunner(InMemoryAgentRunner, {
      url: "http://b4.test",
      fetch: jsonFetch(200, body),
    })
    await expect(
      lastValueFrom(runner.connect({ threadId: "t-1" }).pipe(toArray())),
    ).rejects.toThrow(/snapshot/)
  })

  it.each([409, 503])("errors with the status on read failure %i", async (status) => {
    const runner = createB4AgentRunner(InMemoryAgentRunner, {
      url: "http://b4.test",
      fetch: jsonFetch(status, { error: {} }),
    })
    await expect(
      lastValueFrom(runner.connect({ threadId: "t-1" }).pipe(toArray())),
    ).rejects.toThrow(String(status))
  })

  describe("while a run for the thread is live in this process", () => {
    const turn = (runId: string, text: string): BaseEvent[] => [
      {
        type: EventType.RUN_STARTED,
        threadId: "t-1",
        runId,
        input: { messages: [{ id: `${runId}-m`, role: "user", content: text }] },
      } as unknown as BaseEvent,
      {
        type: EventType.TEXT_MESSAGE_START,
        messageId: `${runId}-a`,
        role: "assistant",
      } as BaseEvent,
      { type: EventType.TEXT_MESSAGE_END, messageId: `${runId}-a` } as BaseEvent,
      {
        type: EventType.RUN_FINISHED,
        threadId: "t-1",
        runId,
        outcome: { type: "success" },
      } as BaseEvent,
    ]
    const closed = [...turn("r-1", "one"), ...turn("r-2", "two")]
    const openHead: BaseEvent[] = [
      { type: EventType.RUN_STARTED, threadId: "t-1", runId: "r-3" } as BaseEvent,
      { type: EventType.TEXT_MESSAGE_START, messageId: "ckpt-a", role: "assistant" } as BaseEvent,
    ]
    const currentStarted = {
      type: EventType.RUN_STARTED,
      threadId: "t-1",
      runId: "live-3",
      input: {
        threadId: "t-1",
        runId: "live-3",
        messages: [
          { id: "c-1", role: "user", content: "one" },
          { id: "c-2", role: "assistant", content: "hi" },
          { id: "c-3", role: "user", content: "three" },
          { id: "c-4", role: "assistant", content: "draft" },
        ],
      },
    } as unknown as BaseEvent
    const currentText = {
      type: EventType.TEXT_MESSAGE_START,
      messageId: "live-a",
      role: "assistant",
    } as BaseEvent
    const historic: BaseEvent[] = [
      { type: EventType.RUN_STARTED, threadId: "t-1", runId: "old" } as BaseEvent,
      {
        type: EventType.RUN_FINISHED,
        threadId: "t-1",
        runId: "old",
        outcome: { type: "success" },
      } as BaseEvent,
    ]

    function liveInner(
      replayed: readonly BaseEvent[] = [...historic, currentStarted, currentText],
    ) {
      const later = new Subject<BaseEvent>()
      let unsubscribed = false
      const inner = new Observable<BaseEvent>((subscriber) => {
        for (const event of replayed) subscriber.next(event)
        const subscription = later.subscribe(subscriber)
        return () => {
          unsubscribed = true
          subscription.unsubscribe()
        }
      })
      const spy = vi.spyOn(InMemoryAgentRunner.prototype, "connect").mockReturnValue(inner)
      return { later, spy, isUnsubscribed: () => unsubscribed }
    }

    it("emits B4 history without its open head, then this process's current run, then later live events", async () => {
      const fetch = jsonFetch(200, {
        thread_id: id,
        status: "busy",
        values: { agui: { events: [...closed, ...openHead], warnings: [], truncated: false } },
      })
      const runner = createB4AgentRunner(InMemoryAgentRunner, { url: "http://b4.test", fetch })
      vi.spyOn(runner, "isRunning").mockResolvedValue(true)
      const { later, spy } = liveInner()
      const seen: BaseEvent[] = []
      let done = false
      runner.connect({ threadId: "t-1" }).subscribe({
        next: (event) => seen.push(event),
        complete: () => {
          done = true
        },
      })
      await vi.waitFor(() => expect(spy).toHaveBeenCalledWith({ threadId: "t-1" }))
      const finished = {
        type: EventType.RUN_FINISHED,
        threadId: "t-1",
        runId: "live-3",
        outcome: { type: "success" },
      } as BaseEvent
      later.next(finished)
      later.complete()
      expect(done).toBe(true)
      expect(seen).toEqual([
        ...closed,
        {
          ...currentStarted,
          input: {
            ...(currentStarted as unknown as { input: object }).input,
            messages: [{ id: "c-3", role: "user", content: "three" }],
          },
        },
        currentText,
        finished,
      ])
    })

    it("rejoins a resumed run from the parked run it answers, so the turn keeps its start", async () => {
      // While the resume is in flight, B4 replays park + resume as one open turn.
      const fetch = jsonFetch(200, {
        thread_id: id,
        status: "busy",
        values: { agui: { events: [...closed, ...openHead], warnings: [], truncated: false } },
      })
      const runner = createB4AgentRunner(InMemoryAgentRunner, { url: "http://b4.test", fetch })
      vi.spyOn(runner, "isRunning").mockResolvedValue(true)
      const messages = [
        { id: "c-1", role: "user", content: "one" },
        { id: "c-3", role: "user", content: "three" },
        { id: "c-4", role: "assistant", content: "draft" },
      ]
      const parkedStart = {
        type: EventType.RUN_STARTED,
        threadId: "t-1",
        runId: "park",
        input: { threadId: "t-1", runId: "park", messages },
      } as unknown as BaseEvent
      const parkedText = {
        type: EventType.TEXT_MESSAGE_START,
        messageId: "park-a",
        role: "assistant",
      } as BaseEvent
      const parked = {
        type: EventType.RUN_FINISHED,
        threadId: "t-1",
        runId: "park",
        outcome: { type: "interrupt", interrupts: [{ id: "i-1", reason: "tool_call" }] },
      } as unknown as BaseEvent
      const resumeStart = {
        type: EventType.RUN_STARTED,
        threadId: "t-1",
        runId: "resume",
        input: {
          threadId: "t-1",
          runId: "resume",
          messages,
          resume: [{ interruptId: "i-1", status: "resolved", payload: { approved: true } }],
        },
      } as unknown as BaseEvent
      const resumeText = {
        type: EventType.TEXT_MESSAGE_START,
        messageId: "resume-a",
        role: "assistant",
      } as BaseEvent
      const { later, spy } = liveInner([
        ...historic,
        parkedStart,
        parkedText,
        parked,
        resumeStart,
        resumeText,
      ])
      const seen: BaseEvent[] = []
      runner.connect({ threadId: "t-1" }).subscribe({ next: (event) => seen.push(event) })
      await vi.waitFor(() => expect(spy).toHaveBeenCalled())
      const finished = {
        type: EventType.RUN_FINISHED,
        threadId: "t-1",
        runId: "resume",
        outcome: { type: "success" },
      } as BaseEvent
      later.next(finished)
      const cut = (event: BaseEvent) => ({
        ...event,
        input: {
          ...(event as unknown as { input: object }).input,
          messages: [{ id: "c-3", role: "user", content: "three" }],
        },
      })
      expect(seen).toEqual([
        ...closed,
        cut(parkedStart),
        parkedText,
        parked,
        cut(resumeStart),
        resumeText,
        finished,
      ])
    })

    it("rejoins a resumed run from its own start when the parked run ran elsewhere", async () => {
      const fetch = jsonFetch(200, {
        thread_id: id,
        status: "busy",
        values: { agui: { events: closed, warnings: [], truncated: false } },
      })
      const runner = createB4AgentRunner(InMemoryAgentRunner, { url: "http://b4.test", fetch })
      vi.spyOn(runner, "isRunning").mockResolvedValue(true)
      const resumeStart = {
        type: EventType.RUN_STARTED,
        threadId: "t-1",
        runId: "resume",
        input: { messages: [], resume: [{ interruptId: "i-1", status: "resolved" }] },
      } as unknown as BaseEvent
      const { spy } = liveInner([...historic, resumeStart, currentText])
      const seen: BaseEvent[] = []
      runner.connect({ threadId: "t-1" }).subscribe({ next: (event) => seen.push(event) })
      await vi.waitFor(() => expect(spy).toHaveBeenCalled())
      expect(seen).toEqual([...closed, resumeStart, currentText])
    })

    it("emits only the new run when the in-memory batch holds just finished runs", async () => {
      const fetch = jsonFetch(200, {
        thread_id: id,
        status: "busy",
        values: { agui: { events: closed, warnings: [], truncated: false } },
      })
      const runner = createB4AgentRunner(InMemoryAgentRunner, { url: "http://b4.test", fetch })
      vi.spyOn(runner, "isRunning").mockResolvedValue(true)
      const { later, spy } = liveInner(historic)
      const seen: BaseEvent[] = []
      runner.connect({ threadId: "t-1" }).subscribe({ next: (event) => seen.push(event) })
      await vi.waitFor(() => expect(spy).toHaveBeenCalled())
      const finished = {
        type: EventType.RUN_FINISHED,
        threadId: "t-1",
        runId: "live-3",
        outcome: { type: "success" },
      } as BaseEvent
      later.next(currentStarted)
      later.next(currentText)
      later.next(finished)
      expect(seen).toEqual([
        ...closed,
        {
          ...currentStarted,
          input: {
            ...(currentStarted as unknown as { input: object }).input,
            messages: [{ id: "c-3", role: "user", content: "three" }],
          },
        },
        currentText,
        finished,
      ])
    })

    it("re-reads the replay when the run ended while the history was being read", async () => {
      const bodies = [
        { threadId: "t-1", status: "busy", events: [...closed, ...openHead] },
        { threadId: "t-1", status: "idle", events: [...closed, ...turn("r-3", "three")] },
      ]
      const fetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
        Response.json({
          thread_id: id,
          values: { agui: { ...bodies.shift(), warnings: [], truncated: false } },
        }),
      )
      const runner = createB4AgentRunner(InMemoryAgentRunner, { url: "http://b4.test", fetch })
      vi.spyOn(runner, "isRunning").mockResolvedValueOnce(true).mockResolvedValueOnce(false)
      const { spy } = liveInner()
      const seen = await lastValueFrom(runner.connect({ threadId: "t-1" }).pipe(toArray()))
      expect(seen).toEqual([...closed, ...turn("r-3", "three")])
      expect(fetch).toHaveBeenCalledTimes(2)
      expect(spy).not.toHaveBeenCalled()
    })

    it("aborts the history read when the subscriber unsubscribes before it lands", async () => {
      let signal: AbortSignal | undefined
      const fetch = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
        signal = init?.signal ?? undefined
        return new Promise<Response>(() => {})
      })
      const runner = createB4AgentRunner(InMemoryAgentRunner, { url: "http://b4.test", fetch })
      vi.spyOn(runner, "isRunning").mockResolvedValue(true)
      const { spy } = liveInner()
      const subscription = runner.connect({ threadId: "t-1" }).subscribe()
      await vi.waitFor(() => expect(fetch).toHaveBeenCalled())
      subscription.unsubscribe()
      expect(signal?.aborted).toBe(true)
      expect(spy).not.toHaveBeenCalled()
    })

    it("unsubscribes the live inner stream when the subscriber unsubscribes", async () => {
      const fetch = jsonFetch(200, {
        thread_id: id,
        status: "busy",
        values: { agui: { events: closed, warnings: [], truncated: false } },
      })
      const runner = createB4AgentRunner(InMemoryAgentRunner, { url: "http://b4.test", fetch })
      vi.spyOn(runner, "isRunning").mockResolvedValue(true)
      const { spy, isUnsubscribed } = liveInner()
      const subscription = runner.connect({ threadId: "t-1" }).subscribe()
      await vi.waitFor(() => expect(spy).toHaveBeenCalled())
      subscription.unsubscribe()
      expect(isUnsubscribed()).toBe(true)
    })
  })

  it("reports replay warnings once through onWarnings", async () => {
    const onWarnings = vi.fn()
    const fetch = jsonFetch(200, {
      thread_id: id,
      status: "idle",
      values: { agui: { events: [], warnings: ["w"], truncated: false } },
    })
    await lastValueFrom(
      createB4AgentRunner(InMemoryAgentRunner, { url: "http://b4.test", fetch, onWarnings })
        .connect({ threadId: "t-1" })
        .pipe(toArray()),
    )
    expect(onWarnings).toHaveBeenCalledWith("t-1", ["w"])
  })

  it("aborts the replay read when the subscriber unsubscribes", async () => {
    let signal: AbortSignal | undefined
    const fetch = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      signal = init?.signal ?? undefined
      return new Promise<Response>(() => {})
    })
    const subscription = createB4AgentRunner(InMemoryAgentRunner, { url: "http://b4.test", fetch })
      .connect({ threadId: "t-1" })
      .subscribe()
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled())
    subscription.unsubscribe()
    expect(signal?.aborted).toBe(true)
  })
})

// The suites above stub the base runner's `connect`. These run CopilotKit's own,
// with the owner its HTTP handlers pass to both `run` and `connect`.
describe("over CopilotKit's own InMemoryAgentRunner", () => {
  const ownerId = ""

  class ScriptedAgent extends AbstractAgent {
    constructor(private readonly events: Observable<BaseEvent>) {
      super()
    }
    run() {
      return this.events
    }
    override clone() {
      return this
    }
  }

  const runInput = (threadId: string, runId: string, extra: Partial<RunAgentInput> = {}) =>
    ({
      threadId,
      runId,
      state: {},
      messages: [{ id: "c-1", role: "user", content: "one" }],
      tools: [],
      context: [],
      forwardedProps: {},
      ...extra,
    }) as RunAgentInput

  function serve(events: readonly BaseEvent[]) {
    return createB4AgentRunner(InMemoryAgentRunner, {
      url: "http://b4.test",
      fetch: vi.fn(async (input: RequestInfo | URL) =>
        Response.json({
          thread_id: String(input).split("/").at(-1),
          values: { agui: { events, warnings: [], truncated: false } },
        }),
      ),
    })
  }

  it("joins a live run owned by the caller the connect request names", async () => {
    const threadId = "own-live"
    const live = new ReplaySubject<BaseEvent>()
    const runner = serve([])
    runner.run({
      threadId,
      ownerId,
      agent: new ScriptedAgent(live),
      input: runInput(threadId, "r-1"),
    })
    live.next({ type: EventType.RUN_STARTED, threadId, runId: "r-1" } as BaseEvent)
    const seen: BaseEvent[] = []
    let done = false
    runner.connect({ threadId, ownerId }).subscribe({
      next: (event) => seen.push(event),
      complete: () => {
        done = true
      },
    })
    await vi.waitFor(() => expect(seen.map(({ type }) => type)).toEqual([EventType.RUN_STARTED]))
    live.next({
      type: EventType.RUN_FINISHED,
      threadId,
      runId: "r-1",
      outcome: { type: "success" },
    } as BaseEvent)
    live.complete()
    await vi.waitFor(() => expect(done).toBe(true))
    expect(seen.map(({ type }) => type)).toEqual([EventType.RUN_STARTED, EventType.RUN_FINISHED])
  })

  // From 1.90.1 CopilotKit's runner replays an empty MESSAGES_SNAPSHOT, then its
  // own stored messages, just before the last finished run's end. A resumed run is
  // rejoined from that parked run, so the pair lands after the B4 history.
  it("keeps the B4 history when it rejoins a live resumed run", async () => {
    const threadId = "own-resume"
    const text = (messageId: string, delta: string): BaseEvent[] => [
      { type: EventType.TEXT_MESSAGE_START, messageId, role: "assistant" } as BaseEvent,
      { type: EventType.TEXT_MESSAGE_CONTENT, messageId, delta } as BaseEvent,
      { type: EventType.TEXT_MESSAGE_END, messageId } as BaseEvent,
    ]
    const started = (runId: string) =>
      ({ type: EventType.RUN_STARTED, threadId, runId }) as BaseEvent
    const history: BaseEvent[] = [
      started("h-1"),
      ...text("history-a", "from the checkpoint"),
      {
        type: EventType.RUN_FINISHED,
        threadId,
        runId: "h-1",
        outcome: { type: "success" },
      } as BaseEvent,
    ]
    const runner = serve(history)
    await lastValueFrom(
      runner.run({
        threadId,
        ownerId,
        agent: new ScriptedAgent(
          from([
            started("park"),
            ...text("park-a", "before the approval"),
            {
              type: EventType.RUN_FINISHED,
              threadId,
              runId: "park",
              outcome: { type: "interrupt", interrupts: [{ id: "i-1", reason: "tool_call" }] },
            } as unknown as BaseEvent,
          ]),
        ),
        input: runInput(threadId, "park"),
      }),
    )
    const live = new ReplaySubject<BaseEvent>()
    runner.run({
      threadId,
      ownerId,
      agent: new ScriptedAgent(live),
      input: runInput(threadId, "resume", {
        resume: [{ interruptId: "i-1", status: "resolved", payload: { approved: true } }],
      }),
    })
    live.next(started("resume"))
    const seen: BaseEvent[] = []
    const reloaded = lastValueFrom(
      runner.connect({ threadId, ownerId }).pipe(
        tap((event) => seen.push(event)),
        toArray(),
      ),
    )
    await vi.waitFor(() =>
      expect(seen.at(-1)).toMatchObject({ type: EventType.RUN_STARTED, runId: "resume" }),
    )
    for (const event of text("resume-a", "after the approval")) live.next(event)
    live.next({
      type: EventType.RUN_FINISHED,
      threadId,
      runId: "resume",
      outcome: { type: "success" },
    } as BaseEvent)
    live.complete()

    const client = new ScriptedAgent(from(await reloaded))
    client.threadId = threadId
    await client.runAgent({ runId: "reload" })
    expect(client.messages.map(({ content }) => content)).toEqual([
      "from the checkpoint",
      "one",
      "before the approval",
      "after the approval",
    ])
  })

  it("keeps another owner's live run out of a connect", async () => {
    const threadId = "own-other"
    const live = new ReplaySubject<BaseEvent>()
    const runner = serve(EVENTS)
    const isRunning = vi.spyOn(runner, "isRunning")
    runner.run({
      threadId,
      ownerId: "someone-else",
      agent: new ScriptedAgent(live),
      input: runInput(threadId, "r-1"),
    })
    live.next({ type: EventType.RUN_STARTED, threadId, runId: "r-1" } as BaseEvent)
    expect(await lastValueFrom(runner.connect({ threadId, ownerId }).pipe(toArray()))).toEqual(
      EVENTS,
    )
    // Without the owner the check says "not running" for every caller, which
    // would replay the same events here for the wrong reason.
    expect(isRunning.mock.calls).toEqual([[{ threadId, ownerId }]])
    live.complete()
  })
})

describe("createB4AgentRunner", () => {
  it("returns an instance of the host's runner class, keeping everything but connect", async () => {
    const runner = createB4AgentRunner(InMemoryAgentRunner, {
      url: "http://b4.test",
      fetch: jsonFetch(404, {}),
    })
    expect(runner).toBeInstanceOf(InMemoryAgentRunner)
    expect(runner.ɵsupportsLocalThreadEndpoints).toBe(true)
    expect(runner.run).toBe(InMemoryAgentRunner.prototype.run)
    expect(runner.stop).toBe(InMemoryAgentRunner.prototype.stop)
    expect(runner.isRunning).toBe(InMemoryAgentRunner.prototype.isRunning)
    expect(runner.listThreads).toBe(InMemoryAgentRunner.prototype.listThreads)
    expect(runner.connect).not.toBe(InMemoryAgentRunner.prototype.connect)
    expect(await runner.isRunning({ threadId: "t-1" })).toBe(false)
  })

  it("extends any runner of the right shape, joining its live connect stream", async () => {
    const live = new Subject<BaseEvent>()
    const connects: unknown[] = []
    class FakeRunner {
      readonly marker = "fake"
      connect(request: { threadId: string; agentId?: string }) {
        connects.push(request)
        return live
      }
      async isRunning(_request: { threadId: string }) {
        return true
      }
    }
    const runner = createB4AgentRunner(FakeRunner, {
      url: "http://b4.test",
      fetch: jsonFetch(200, {
        thread_id: id,
        values: { agui: { events: [], warnings: [], truncated: false } },
      }),
    })
    expect(runner).toBeInstanceOf(FakeRunner)
    expect(runner.marker).toBe("fake")
    const seen: BaseEvent[] = []
    let done = false
    runner.connect({ threadId: "t-1", agentId: "a" }).subscribe({
      next: (event: BaseEvent) => seen.push(event),
      complete: () => {
        done = true
      },
    })
    await vi.waitFor(() => expect(connects).toEqual([{ threadId: "t-1", agentId: "a" }]))
    live.next(EVENTS[0] as BaseEvent)
    live.next(EVENTS[1] as BaseEvent)
    live.complete()
    expect(done).toBe(true)
    expect(seen).toEqual(EVENTS)
  })
})

it("follows only the caller's canonical Thread for a shared native name", async () => {
  const threadId = "8845b2ef-c491-4b45-97ca-7a9086241f61"
  const generation = "2155e41a-571e-430f-8e67-ea65e21b5094"
  const snapshot = (done: boolean) =>
    Response.json({
      thread_id: id,
      metadata: {
        b4: {
          v: 1,
          generation,
          throughSeq: done ? 6 : 5,
          run: { phase: done ? "settled" : "running" },
        },
      },
      values: {
        agui: {
          canonicalThreadId: threadId,
          events: done ? EVENTS : EVENTS.slice(0, 1),
          truncated: false,
          warnings: [],
        },
      },
    })
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(snapshot(false))
    .mockResolvedValueOnce(
      new Response("id: b4e1." + generation + '.6\nevent: message\ndata: {"type":"event"}\n\n', {
        headers: { "content-type": "text/event-stream" },
      }),
    )
    .mockResolvedValueOnce(snapshot(true))
  const runner = createB4AgentRunner(InMemoryAgentRunner, { url: "http://b4.test", fetch })
  vi.spyOn(runner, "isRunning").mockResolvedValue(true)
  const other = vi.spyOn(InMemoryAgentRunner.prototype, "connect")
  expect(await lastValueFrom(runner.connect({ threadId: "t-1" }).pipe(toArray()))).toEqual(EVENTS)
  expect(other).not.toHaveBeenCalled()
  expect(fetch.mock.calls[1]?.[0]).toBe("http://b4.test/threads/" + threadId + "/stream")
  expect(JSON.parse(String(fetch.mock.calls[1]?.[1]?.body))).toMatchObject({
    since: 5,
    b4: { generation },
  })
})
