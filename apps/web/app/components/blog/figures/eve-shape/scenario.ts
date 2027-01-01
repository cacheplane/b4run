import recording from "./shown.json"
import type { StoredMessage } from "./to-shown"

/*
 * Everything the eve post's figures say. The figures' own words are written
 * here; messages, process ids, statuses and the refund log are read from
 * shown.json, the part of capture.json these figures show. capture.mts records
 * both from real `b4 start` processes. Do not retype a recorded value here.
 */

const { conversation, approval } = recording

/** One line in a pane: what it is, and what was recorded. */
export interface Line {
  readonly term: string
  readonly text: string
  /** The one thing to notice, or a refusal. */
  readonly tone?: "highlight" | "danger"
  /** The state in a word, so it is not only a color. */
  readonly note?: string
}

export interface RestartMoment {
  readonly id: string
  /** What is happening, after "Step 2 of 4: ". */
  readonly title: string
  /** Undefined while nothing is running. */
  readonly pid: number | undefined
  readonly server: readonly Line[]
  readonly disk: readonly Line[]
}

export const COPY = {
  server: "Server process",
  store: "In the SQLite store",
  disk: "On disk",
  process: (pid: number) => `Process ${pid}`,
  running: "running",
  noProcess: "No process",
  stopped: "stopped",
} as const

const text = (value: unknown) => (typeof value === "string" ? value : JSON.stringify(value))

const SPEAKERS: Readonly<Record<string, string>> = {
  user: "User",
  assistant: "Agent",
  tool: "Tool result",
}

/** A stored message as one line. A message that only calls a tool names the call. */
function messageLine({ role, content, calls }: StoredMessage): Line {
  const [call] = calls ?? []
  if (call) return { term: "Tool call", text: `${call.name} ${JSON.stringify(call.args)}` }
  const term = SPEAKERS[role]
  if (term === undefined) throw new Error(`No name for the role ${role}`)
  return { term, text: text(content) }
}

const { first, stopped, restored, second } = conversation
/** How many stored messages went to the model ahead of the new one. */
const savedAndSent = (second.sentToModel ?? 0) - 1

export const CONVERSATION: readonly RestartMoment[] = [
  {
    id: "answered",
    title: "the first process answers",
    pid: first.pid,
    server: [
      { term: first.endpoint, text: text(first.asked) },
      { term: "Reply", text: text(first.reply) },
    ],
    disk: first.store.messages.map(messageLine),
  },
  {
    id: "stopped",
    title: "the server is stopped",
    pid: undefined,
    server: [{ term: "Signal", text: stopped.sent }],
    disk: stopped.store.messages.map(messageLine),
  },
  {
    id: "restarted",
    title: "a new process starts on the same store",
    pid: restored.pid,
    server: [{ term: "Messages received", text: "None yet" }],
    disk: restored.store.messages.map(messageLine),
  },
  {
    id: "continued",
    title: "the new process continues the conversation",
    pid: second.pid,
    server: [
      { term: second.endpoint, text: text(second.asked) },
      {
        term: "Sent to the model",
        text: `${savedAndSent} saved messages, then the new one`,
        tone: "highlight",
      },
      { term: "Reply", text: text(second.reply) },
    ],
    disk: second.store.messages.map(messageLine),
  },
]
/** The figure opens on the process that never saw the first message. */
export const OPENING_CONVERSATION = CONVERSATION.findIndex(({ id }) => id === "continued")

const QUESTION_NOTES: Readonly<Record<string, string>> = {
  pending: "waiting",
  answered: "answered",
}

interface OnDisk {
  readonly store: {
    readonly pending: readonly {
      readonly status: string
      readonly tool: string
      readonly args: string
    }[]
  }
  readonly refunds: readonly string[]
}

/** The one question in the store, and the file the tool writes a line to when it runs. */
function approvalDisk({ store, refunds }: OnDisk): readonly Line[] {
  const [question, ...others] = store.pending
  const note = question && QUESTION_NOTES[question.status]
  if (!question || !note || others.length > 0) throw new Error("Expected one known question")
  return [
    { term: "Question in the store", text: `${question.tool} ${question.args}`, note },
    {
      term: "refunds.log",
      text: refunds.length === 0 ? "No lines" : refunds.join("\n"),
      ...(refunds.length > 0
        ? {
            tone: "highlight" as const,
            note: refunds.length === 1 ? "1 line" : `${refunds.length} lines`,
          }
        : {}),
    },
  ]
}

const { asked, killed, restored: reopened, answered, again } = approval

export const APPROVAL: readonly RestartMoment[] = [
  {
    id: "asked",
    title: "the run stops to ask",
    pid: asked.pid,
    server: [
      { term: asked.endpoint, text: text(asked.asked) },
      { term: "Run", text: text(asked.run) },
    ],
    disk: approvalDisk(asked),
  },
  {
    id: "killed",
    title: "the server is killed",
    pid: undefined,
    server: [{ term: "Signal", text: killed.sent }],
    disk: approvalDisk(killed),
  },
  {
    id: "restarted",
    title: "a new process finds the question",
    pid: reopened.pid,
    server: [{ term: "Thread", text: text(reopened.thread) }],
    disk: approvalDisk(reopened),
  },
  {
    id: "approved",
    title: "the decision arrives and the tool runs",
    pid: answered.pid,
    server: [
      { term: "Decision", text: answered.decision },
      { term: "Run", text: text(answered.run) },
      { term: "Reply", text: text(answered.reply) },
    ],
    disk: approvalDisk(answered),
  },
  {
    id: "repeated",
    title: "the same decision is sent again",
    pid: again.pid,
    server: [
      { term: "Decision", text: again.decision },
      { term: "Error", text: again.error, tone: "danger" },
    ],
    disk: approvalDisk(again),
  },
]
/** The figure opens on the resumed run. */
export const OPENING_APPROVAL = APPROVAL.findIndex(({ id }) => id === "approved")
