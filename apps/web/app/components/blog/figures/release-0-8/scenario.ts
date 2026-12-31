import recording from "./shown.json"

/*
 * Everything the 0.8 post's figures say. The figures' own words are written here;
 * tool names, arguments, results and command output are read from shown.json, the
 * part of capture.json these figures show. capture.mts records both from the
 * published packages. Do not retype a recorded value here.
 */

interface ToolResult {
  readonly name: string
  readonly content: string
}
interface RecordedTurn {
  /** The tools each model request carried. */
  readonly offered: readonly (readonly string[])[]
  /** The tools whose own code ran. */
  readonly ran: readonly { readonly tool: string; readonly inAppProcess: boolean }[]
  readonly interrupts: readonly { readonly detail: { readonly argsPreview?: string } }[]
  readonly toolResults: readonly ToolResult[]
}
interface RecordedCall extends RecordedTurn {
  readonly id: string
  readonly tool: string
  readonly args: Readonly<Record<string, string | number>>
  readonly approved?: RecordedTurn
}

const recordedCalls = recording.calls as unknown as readonly RecordedCall[]

/** A tool's text result is stored as JSON, and an error as plain text. */
function resultOf({ toolResults }: RecordedTurn): string | undefined {
  const content = toolResults[0]?.content
  if (content === undefined) return undefined
  return content.startsWith('"') ? (JSON.parse(content) as string) : content.replace(/\s+/g, " ")
}

export type CallId = "lookup" | "delete" | "refund" | "large-refund"
type Outcome = "ran" | "hidden" | "paused" | "refused"
export type Tone = "ok" | "highlight"

export interface GateAnswer {
  readonly text: string
  readonly tone?: Tone
  readonly note?: string
}

export interface GatedCall {
  readonly id: CallId
  readonly label: string
  readonly tool: string
  readonly call: string
  readonly outcome: Outcome
  readonly summary: string
  readonly gates: readonly GateAnswer[]
  /** What the model was given back, if the call has been answered. */
  readonly result?: string
  /** The same, once a person approved it. */
  readonly approvedResult?: string
}

export const OPENING_CALL: CallId = "refund"

export const CALLS_COPY = {
  question: "What happens to this call?",
  gates: ["1. Is it offered?", "2. May it run?", "3. Where does it run?"],
  result: "What the model gets back",
  noResult: "Nothing yet",
  approvedResult: "After one approval",
} as const

const SUMMARIES: Readonly<Record<Outcome, (tool: string) => string>> = {
  ran: (tool) => `${tool} runs without asking.`,
  hidden: (tool) => `${tool} can't run. The model was never offered it.`,
  paused: (tool) => `${tool} waits for a person, and its code hasn't run.`,
  refused: (tool) => `${tool} is refused, and nobody is asked.`,
}

function outcomeOf({ tool, offered, interrupts, ran }: RecordedCall): Outcome {
  if (!offered[0]?.includes(tool)) return "hidden"
  if (interrupts.length > 0) return "paused"
  return ran.some((entry) => entry.tool === tool) ? "ran" : "refused"
}

const NOT_REACHED: GateAnswer = { text: "Never reached" }

/** Where a tool's own code ran, from the process it recorded. */
function placeOf({ tool, ran }: Pick<RecordedCall, "tool" | "ran">): string {
  const run = ran.find((entry) => entry.tool === tool)
  if (!run) return "Nowhere"
  return run.inAppProcess ? "In the app's process" : "Outside the app's process"
}

function gatesOf(call: RecordedCall, outcome: Outcome): readonly GateAnswer[] {
  const names = (call.offered[0] ?? []).join(" and ")
  if (outcome === "hidden") {
    return [
      {
        text: "No",
        note: `The request offered ${names}. The scripted model called ${call.tool} anyway.`,
      },
      NOT_REACHED,
      NOT_REACHED,
    ]
  }
  const offered: GateAnswer = { text: "Yes", tone: "ok", note: `The request offered ${names}.` }
  if (outcome === "paused") {
    return [
      offered,
      {
        text: "Waiting for approval",
        tone: "highlight",
        note: `The person is shown ${call.interrupts[0]?.detail.argsPreview}`,
      },
      {
        text: "Nowhere yet",
        note: `Once approved: ${placeOf({ tool: call.tool, ran: call.approved?.ran ?? [] })}.`,
      },
    ]
  }
  if (outcome === "refused") {
    return [
      offered,
      { text: "No", note: "The constraint read the amount and refused." },
      NOT_REACHED,
    ]
  }
  return [
    offered,
    { text: "Yes", tone: "ok", note: "No rule names it." },
    { text: placeOf(call), tone: "ok" },
  ]
}

const LABELS: Readonly<Record<CallId, (call: RecordedCall) => string>> = {
  lookup: ({ tool }) => tool,
  delete: ({ tool }) => tool,
  refund: ({ tool, args }) => `${tool}, $${args.amount}`,
  "large-refund": ({ tool, args }) => `${tool}, $${args.amount}`,
}

export const CALLS: readonly GatedCall[] = recordedCalls.map((call) => {
  const id = call.id as CallId
  const outcome = outcomeOf(call)
  const result = resultOf(call)
  const approvedResult = call.approved && resultOf(call.approved)
  return {
    id,
    label: LABELS[id](call),
    tool: call.tool,
    call: `${call.tool}(${JSON.stringify(call.args)})`,
    outcome,
    summary: SUMMARIES[outcome](call.tool),
    gates: gatesOf(call, outcome),
    ...(result !== undefined ? { result } : {}),
    ...(approvedResult !== undefined ? { approvedResult } : {}),
  }
})

const { probe } = recording

/** The command prints one line per question. */
function linesOf(content: string): readonly string[] {
  const { stdout } = JSON.parse(content) as { stdout: string }
  return stdout.trimEnd().split("\n")
}
const [hostUser = "", hostWrite = "", hostNetwork = ""] = linesOf(probe.host)
const [boxUser = "", boxWrite = "", boxNetwork = ""] = linesOf(probe.sandbox)

export interface ProbeRow {
  readonly question: string
  readonly text: string
  readonly output: string
  readonly tone?: Tone
}

const QUESTIONS = {
  user: "Who does it run as?",
  write: "Can it write outside the workspace?",
  network: "Can it reach the network?",
} as const

export const PROBE = {
  commandLabel: "The command, approved once in each run",
  command: probe.command,
  output: "Printed",
  panes: [
    {
      label: "On the host",
      rows: [
        { question: QUESTIONS.user, text: "The app's own user", output: hostUser },
        {
          question: QUESTIONS.write,
          text: "Yes, beside b4.config.ts",
          output: hostWrite,
          tone: "highlight",
        },
        { question: QUESTIONS.network, text: "Yes", output: hostNetwork },
      ],
    },
    {
      label: "In the Docker sandbox",
      rows: [
        { question: QUESTIONS.user, text: "The sandbox's user", output: boxUser },
        { question: QUESTIONS.write, text: "No, not there", output: boxWrite },
        { question: QUESTIONS.network, text: "No", output: boxNetwork },
      ],
    },
  ] satisfies readonly { readonly label: string; readonly rows: readonly ProbeRow[] }[],
} as const
