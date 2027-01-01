import recording from "./shown.json"

/*
 * Everything the 20 questions post's figures say. The figures' own words are
 * written here; models, prompts, sizes, statuses and events are read from
 * shown.json, which capture.mts derives from the recorded runs. Do not retype
 * one here.
 */

const { models, list, outages } = recording
const { base, bigger } = models

const count = (value: number) => value.toLocaleString("en-US")

/** The body of a request, one row per field, in the order a reader needs them. */
const valuesOf = (run: typeof base): Readonly<Record<string, string>> => ({
  model: run.model,
  messages: `${run.prompt} / ${run.message}`,
  tools: run.tools,
  stream: "Streaming on",
  stream_options: "Usage included",
})
const FIELD_ORDER = ["model", "messages", "tools", "stream", "stream_options"]

interface ModelChoice {
  readonly id: string
  readonly label: string
  readonly fields: readonly {
    readonly name: string
    readonly value: string
    /** Set when there is another run to compare with. */
    readonly change?: "Changed" | "Same"
  }[]
  /** What the app did with the model's two calls. */
  readonly calls: readonly {
    readonly text: string
    readonly note: string
    /** Waiting is neither a success nor a failure, so it has none. */
    readonly tone?: "ok"
  }[]
  readonly verdict: string
}

const choiceOf = (
  id: string,
  label: string,
  run: typeof base,
  compared: boolean,
  verdict: string,
): ModelChoice => ({
  id,
  label,
  fields: FIELD_ORDER.map((name) => ({
    name,
    value: valuesOf(run)[name] ?? "",
    ...(compared
      ? { change: models.changed.includes(name) ? ("Changed" as const) : ("Same" as const) }
      : {}),
  })),
  calls: [
    ...run.returned.map((text) => ({ text, note: "ran", tone: "ok" as const })),
    ...run.waiting.map((text) => ({
      text,
      note: "waits for a person",
    })),
  ],
  verdict,
})

/** The same app and the same scripted refund, on two models. */
export const MODEL_CHOICES: readonly ModelChoice[] = [
  choiceOf(
    "base",
    `Stay on ${base.model}`,
    base,
    false,
    "This is the app as written: three tools, and a refund that waits for a person.",
  ),
  choiceOf(
    "bigger",
    `Switch to ${bigger.model}`,
    bigger,
    true,
    "Only the model field changed, in both requests. The refund still waits for a person.",
  ),
]

export const OPENING_MODEL = "bigger"

export const MODEL_COPY = {
  question: "Which model does the app use?",
  request: "What the model was sent first",
  app: "What the app did with its calls",
} as const

const REQUESTS = ["First request", "With the result", "One call later"] as const
const largest = Math.max(...list.inline.sizes, ...list.offloaded.sizes)

const listSide = (label: string, side: typeof list.inline, rest: string) => ({
  label,
  requests: REQUESTS.map((name, index) => {
    const chars = side.sizes[index] ?? 0
    return { name, size: `${count(chars)} characters`, percent: (100 * chars) / largest }
  }),
  excerpt: side.excerpt,
  rest,
})

/** One 600-order result, kept whole and offloaded. */
export const LONG_LIST = {
  before: listSide(
    "Kept whole",
    list.inline,
    `And ${count(list.inline.chars - list.inline.excerpt.length)} more characters`,
  ),
  after: listSide(
    "Offloaded, the default",
    list.offloaded,
    "That's all of it. The full list is in the file.",
  ),
} as const

export const LIST_COPY = {
  requests: "Size of each request",
  result: "What the model got from listOrders",
} as const

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`

/** How often the tool ran, by the number of results the chat got. */
const TIMES = ["didn't run", "ran once", "ran twice"]

interface OutageRow {
  readonly text: string
  readonly note: string
  readonly tone: "ok" | "danger"
}

interface OutageChoice {
  readonly id: string
  readonly label: string
  readonly requests: readonly OutageRow[]
  readonly chat: readonly OutageRow[]
  readonly verdict: string
}

const outageOf = (id: keyof typeof outages, label: string, verdict: string): OutageChoice => {
  const run: {
    readonly statuses: readonly number[]
    readonly waits: readonly number[]
    readonly tools: readonly string[]
    readonly results: number
    readonly text: string
    readonly end: string
    readonly error?: string
  } = outages[id]
  return {
    id,
    label,
    requests: run.statuses.map((status, index) => ({
      // A retry follows a failed request; the wait before it is LangChain's.
      text:
        (run.statuses[index - 1] ?? 200) >= 500
          ? `Request ${index + 1}, after ${seconds(run.waits[index - 1] ?? 0)}`
          : `Request ${index + 1}`,
      note: String(status),
      tone: status >= 500 ? "danger" : "ok",
    })),
    chat: [
      ...run.tools.map((tool) => ({
        text: tool,
        note: TIMES[run.results] ?? "",
        tone: "ok" as const,
      })),
      run.error === undefined
        ? { text: run.text, note: run.end, tone: "ok" }
        : { text: run.error, note: run.end, tone: "danger" },
    ],
    verdict,
  }
}

/** A provider that answers 500 after the tool has run. */
export const OUTAGES: readonly OutageChoice[] = [
  outageOf(
    "once",
    "1 attempt, one 500",
    "One failed request ended the run, because this route allows one attempt. The chat isn't told that the provider was the cause.",
  ),
  outageOf(
    "recovered",
    "3 attempts (default), one 500",
    "The second attempt worked. The chat saw a pause and no error, and the tool didn't run again.",
  ),
  outageOf(
    "down",
    "3 attempts, only 500s",
    "All three attempts failed, so the run failed too, a few seconds later than it would have with one.",
  ),
]

export const OPENING_OUTAGE = "once"

export const OUTAGE_COPY = {
  question: "What happens when the provider returns a 500?",
  requests: "What the provider was asked",
  chat: "What the chat received",
} as const
