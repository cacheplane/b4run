import recording from "./shown.json"
import type { Capture, RecordedRun } from "./to-shown"

/*
 * Everything the 0.9 to 0.12 post's figures say. The figures' own words are
 * written here; events, statuses, messages and requests are read from shown.json,
 * the part of capture.json these figures show. capture.mts records both from the
 * published 0.12.0 packages. Do not retype one here.
 */
const recorded: Capture = recording

export interface ShownEvent {
  readonly type: string
  /** How many of these arrived in a row: a streamed text or its arguments. */
  readonly count: number
  /** What it carried, joined over the row. */
  readonly detail: string
}

/** Events as the client received them, with a row of one type shown as one line. */
function rowsOf(events: NonNullable<RecordedRun["events"]>): readonly ShownEvent[] {
  const rows: ShownEvent[] = []
  for (const { event } of events) {
    const { type, toolCallName, delta, content, code, message } = event
    const last = rows.at(-1)
    if (last?.type === type && delta !== undefined) {
      rows[rows.length - 1] = { type, count: last.count + 1, detail: last.detail + delta }
      continue
    }
    const detail = [toolCallName, delta, content, code, message]
      .filter((part) => part !== undefined)
      .join(" · ")
    rows.push({ type, count: 1, detail })
  }
  return rows
}

/** The first message among these events. */
const textOf = (rows: readonly ShownEvent[]) =>
  rows.find(({ type }) => type === "TEXT_MESSAGE_CONTENT")?.detail

/** Beside every list of events, because these rows are not the whole of what arrived. */
export const UNWRAPPED_NOTE =
  "TOOL_CALL_RESULT shows only its message's text. In 0.12.0 the client got that text inside a serialized LangChain message."

const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`

// ---- Figure 1: is the schema applied? ----

const { agent, workflow } = recorded.schema

export const SCHEMA_COPY = {
  question: "Where did the client send its schema?",
  sent: "The request",
  answered: "What came back",
  field: "hashbrown.responseSchema",
  post: "POST",
  body: "Body carries",
  modelRequests: "Model requests",
  none: "None",
} as const

interface SchemaCase {
  readonly id: string
  readonly label: string
  readonly path: string
  readonly status: number
  readonly tone: "ok" | "danger"
  /** What the response was, beside its status. */
  readonly outcome: string
  /** The final message, or the error's own words. */
  readonly message: string
  /** One line per request the model got: the format it carried, and how it replied. */
  readonly requests: readonly { readonly format: string; readonly reply: string }[]
  readonly summary: string
}

const requestsOf = ({ modelRequests }: RecordedRun) =>
  modelRequests.map(({ response_format, reply }) => ({
    format: `response_format: ${response_format?.type ?? "none"}`,
    reply: reply.toolCalls
      ? `Calls ${reply.toolCalls.map(({ name }) => name).join(", ")}`
      : `Answers ${reply.content}`,
  }))

export const SCHEMA_CASES = [
  {
    id: "workflow",
    label: "A workflow route",
    path: "/agui/%2Freport%23workflow",
    status: workflow.status,
    tone: "danger",
    outcome: workflow.body?.error.code ?? "",
    message: workflow.body?.error.message ?? "",
    requests: requestsOf(workflow),
    summary: "The run was refused before it started, and the error says why.",
  },
  {
    id: "agent",
    label: "An agent route",
    path: "/agui/%2Fassistant%23agent",
    status: agent.status,
    tone: "ok",
    outcome: agent.events?.at(-1)?.event.type ?? "",
    message: textOf(rowsOf(agent.events ?? [])) ?? "",
    requests: requestsOf(agent),
    summary: "The schema went out with both model requests, and the tool call still worked.",
  },
] as const satisfies readonly SchemaCase[]

export type SchemaCaseId = (typeof SCHEMA_CASES)[number]["id"]
export const OPENING_SCHEMA_CASE: SchemaCaseId = "workflow"

// ---- Figure 2: what does the client receive? ----

export const AFTER_COPY = {
  question: "What did after() return?",
  events: "What the client received",
  message: "The final message",
  hook: "after() runs here",
  wrote: "The model wrote",
  returned: "after() returned",
  shown: "The client was shown",
  kept: "The thread keeps",
  nothing: "Nothing",
} as const

interface AfterCase {
  readonly id: string
  readonly label: string
  readonly before: readonly ShownEvent[]
  readonly after: readonly ShownEvent[]
  readonly wrote: string
  readonly returned: string
  readonly shown: string
  readonly shownTone: "ok" | "danger" | "highlight"
  readonly kept: string
  readonly summary: string
}

function afterCase(run: RecordedRun) {
  const events = run.events ?? []
  // The recording marks what had reached the client when the hook was called.
  const before = rowsOf(events.filter(({ phase }) => phase === "before after()"))
  const after = rowsOf(events.filter(({ phase }) => phase !== "before after()"))
  const error = events.find(({ event }) => event.type === "RUN_ERROR")?.event.message
  const [call] = run.afterCalls
  return {
    before,
    after,
    wrote: call?.finalMessage ?? "",
    returned:
      call?.returned === undefined ? AFTER_COPY.nothing : describeReturned(call.returned as object),
    shown: textOf(after) ?? error ?? "",
    kept: String(run.savedLast),
  }
}

/** What the hook returned, written as the post's code writes it. */
function describeReturned(returned: {
  readonly finalMessage?: string
  readonly status?: number
  readonly body?: { readonly error: string }
}): string {
  return returned.finalMessage !== undefined
    ? `{ finalMessage: '${returned.finalMessage}' }`
    : `reject(${returned.status}, { error: "${returned.body?.error}" })`
}

export const AFTER_CASES = [
  {
    id: "rejected",
    label: "A rejection",
    ...afterCase(recorded.after.rejected),
    shownTone: "danger",
    summary: "The client got an error in place of the message, and never the message's text.",
  },
  {
    id: "replaced",
    label: "A new message",
    ...afterCase(recorded.after.replaced),
    shownTone: "highlight",
    summary:
      "The client was shown the replacement. The thread, and the history in RUN_FINISHED, still hold the original.",
  },
  {
    id: "kept",
    label: "Nothing, so it's kept",
    ...afterCase(recorded.after.kept),
    shownTone: "ok",
    summary: "The client was shown the model's message, but only after the check.",
  },
] as const satisfies readonly AfterCase[]

export type AfterCaseId = (typeof AFTER_CASES)[number]["id"]
export const OPENING_AFTER_CASE: AfterCaseId = "rejected"

// ---- Figure 3: what ends the run? ----

export const DIRECT_COPY = {
  question: "What did render() do?",
  turn: (number: number) => `Model call ${number}`,
  back: "Back to the model",
  ends: "Ends the run",
} as const

/** One model call: the events it caused, up to its tool's result. */
export interface DirectTurn {
  readonly events: readonly ShownEvent[]
  readonly result: string
  readonly ended: boolean
}

interface DirectCase {
  readonly id: string
  readonly label: string
  readonly turns: readonly DirectTurn[]
  readonly summary: string
}

function turnsOf(run: RecordedRun): readonly DirectTurn[] {
  const rows = rowsOf(run.events ?? [])
  const starts = rows.flatMap(({ type }, index) => (type === "TOOL_CALL_START" ? [index] : []))
  return starts.map((start, turn) => {
    // The run's own first event goes with the first call, and its last with the last.
    const events = rows.slice(turn === 0 ? 0 : start, starts[turn + 1])
    return {
      events,
      result: events.find(({ type }) => type === "TOOL_CALL_RESULT")?.detail ?? "",
      ended: events.at(-1)?.type === "RUN_FINISHED",
    }
  })
}

const calls = (run: RecordedRun) => plural(run.modelRequests.length, "model call")

export const DIRECT_CASES = [
  {
    id: "throws",
    label: "It threw, then succeeded",
    turns: turnsOf(recorded.returnDirect.throws),
    summary: `${calls(recorded.returnDirect.throws)}. The error went back to the model, and the corrected call ended the run.`,
  },
  {
    id: "succeeds",
    label: "It succeeded",
    turns: turnsOf(recorded.returnDirect.succeeds),
    summary: `${calls(recorded.returnDirect.succeeds)}. The result ended the run, with no closing message.`,
  },
] as const satisfies readonly DirectCase[]

export type DirectCaseId = (typeof DIRECT_CASES)[number]["id"]
export const OPENING_DIRECT_CASE: DirectCaseId = "throws"
