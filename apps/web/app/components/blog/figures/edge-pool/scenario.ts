import recording from "./shown.json"

/*
 * Everything the edge post's figures say. The figures' own words are written
 * here; statuses, times, replies, workerd's message and the order of events are
 * read from shown.json, the part of capture.json the figures use. Do not retype
 * one here.
 */

interface RecordedRequest {
  readonly status: number
  readonly ms: number
  readonly reply?: string
  readonly error?: string
  readonly modelCalls: number
  readonly handedConnectionsOf: readonly number[]
}

const NUMBERS = ["one", "two", "three", "four"] as const

/** workerd's sentence, without the link Wrangler's error page puts after it. */
const reasonOf = (error = "") => error.replace(/^Error: /, "").replace(/ Refer to: .*$/, "")

const requestsOf = (requests: readonly RecordedRequest[]) =>
  requests.map(({ status, ms, reply }, index) => ({
    name: `Request ${NUMBERS[index]}`,
    answered: reply !== undefined,
    outcome: reply ?? "Cancelled",
    note: `${status} · ${ms} ms`,
  }))

/** The second request: the first one that can show the mistake. */
const secondOf = ([, second]: readonly RecordedRequest[]) => [
  {
    label: "Connection it was handed",
    value: `Opened by request ${NUMBERS[(second?.handedConnectionsOf[0] ?? 0) - 1]}`,
  },
  { label: "Calls to the model", value: String(second?.modelCalls) },
  second?.error === undefined
    ? { label: "Reply", value: second?.reply ?? "" }
    : { label: "What workerd said", value: reasonOf(second.error) },
]

const poolCase = (requests: readonly RecordedRequest[]) => ({
  requests: requestsOf(requests),
  second: secondOf(requests),
})

/** The same four requests, with one thing different: where the pool is created. */
export const POOLS = [
  {
    id: "module",
    label: "At module scope",
    ...poolCase(recording.pools.module),
    verdict:
      "Request one answers. The next three are each handed a connection that request one opened, and workerd cancels them.",
  },
  {
    id: "request",
    label: "In each request",
    ...poolCase(recording.pools.request),
    verdict: "Each request opens its own connections, and all four answer.",
  },
] as const

export type PoolId = (typeof POOLS)[number]["id"]

export const OPENING_POOL: PoolId = "module"

export const POOLS_COPY = {
  question: "Where is the pool created?",
  requests: "Four requests, one isolate",
  second: "Inside request two",
} as const

const events: readonly { readonly ms: number; readonly event: string; readonly text?: string }[] =
  recording.stream
const indexOf = (event: string) => events.findIndex((candidate) => candidate.event === event)
const lastUse = events.map(({ event }) => event).lastIndexOf("pool used")
const firstText = events.findIndex(({ text }) => text !== undefined)
const lastText = events.map(({ text }) => text !== undefined).lastIndexOf(true)

/** How often the pool is used after an event. */
const usesAfter = (index: number) =>
  events.slice(index + 1).filter(({ event }) => event === "pool used").length

const stepAt = (title: string, index: number) => {
  const has = (event: string) => indexOf(event) <= index
  const usesLeft = usesAfter(index)
  return {
    title,
    ms: events[index]?.ms ?? 0,
    usesLeft,
    handler: has("handler returned") ? "Returned" : "Working",
    body: has("body finished")
      ? "Finished"
      : has("handler returned")
        ? "Still streaming"
        : "Not started",
    run: has("run settled") ? "Settled" : "Still going",
    pool: has("pool closed")
      ? "Closed"
      : usesLeft > 0
        ? `Open, used ${usesLeft} more times`
        : "Open, not used again",
  }
}

/** One streamed answer, in the order the worker logged it. */
export const LIFETIME_STEPS = [
  stepAt("The run starts", indexOf("run started")),
  stepAt("The handler returns a Response", indexOf("handler returned")),
  stepAt("The first words stream", firstText),
  stepAt("The run finishes with the database", lastUse),
  stepAt("The run settles", indexOf("run settled")),
  stepAt("The body finishes", indexOf("body finished")),
  stepAt("The pool closes", indexOf("pool closed")),
]

/** The handler returning: where a handler that tidies up would close the pool. */
export const OPENING_STEP = 1

/** How often the pool was used after the last words went out. */
export const USES_AFTER_LAST_TEXT = usesAfter(lastText)

export const LIFETIME_COPY = {
  steps: "One streamed answer",
  state: "At this moment",
  handler: "Handler",
  body: "Response body",
  run: "Run",
  pool: "Pool",
  at: (ms: number) => `${ms} ms`,
} as const
