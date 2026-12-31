import recording from "./capture.json"

/*
 * Everything the 0.4 post's figures say. The figures' own words are written
 * here; messages, prompts, tool calls, results and test outcomes are read from
 * capture.json, which capture.mts records from the published starter. Do not
 * retype one here.
 */

/** Who produced a step: the app, the script standing in for the model, or the test itself. */
export type StepKind = "input" | "real" | "scripted"

interface RunStep {
  readonly title: string
  readonly kind: StepKind
  readonly fields: readonly { readonly label: string; readonly value: string }[]
}

const run = recording.runs.none.observed
const [first, second] = run.exchanges
const scriptedCall = first?.answer.toolCalls?.[0]
const contentOf = (exchange: typeof first, role: string) =>
  exchange?.request.messages.find((message) => message.role === role)?.content ?? ""

/** One scripted turn of /hello, in the order it happened. */
export const RUN_STEPS: readonly RunStep[] = [
  {
    title: "The test sends a message",
    kind: "input",
    fields: [{ label: "Message", value: run.input }],
  },
  {
    title: "The app asks the model",
    kind: "real",
    fields: [
      { label: "Model", value: first?.request.model ?? "" },
      { label: "Prompt", value: contentOf(first, "developer") },
      { label: "Tools", value: first?.request.tools.join(", ") ?? "" },
    ],
  },
  {
    title: "The mock answers with a tool call",
    kind: "scripted",
    fields: [
      { label: "Tool", value: scriptedCall?.name ?? "" },
      { label: "Arguments", value: scriptedCall?.arguments ?? "" },
    ],
  },
  {
    title: "The app runs the tool",
    kind: "real",
    fields: [
      { label: "Tool", value: run.toolResults[0]?.name ?? "" },
      { label: "Returned", value: run.toolResults[0]?.content ?? "" },
    ],
  },
  {
    title: "The app asks the model again",
    kind: "real",
    fields: [
      { label: "Model", value: second?.request.model ?? "" },
      { label: "Tool result", value: contentOf(second, "tool") },
    ],
  },
  {
    title: "The mock answers with text",
    kind: "scripted",
    fields: [
      { label: "Reply", value: second?.answer.content ?? "" },
      { label: "Final message", value: run.finalMessage },
    ],
  },
]

/** The tool running: the step a reader may expect to be faked. */
export const OPENING_STEP = 3

export const RUN_COPY = {
  steps: "One test run",
  recorded: "What was recorded",
  tags: { input: "Input", real: "Real", scripted: "Scripted" },
  kinds: {
    input: "The test's own input",
    real: "Your app did this",
    scripted: "The script supplied this",
  },
} as const

interface TestResult {
  readonly title: string
  readonly status: string
  readonly error?: string
}

const { tool, prompt, model } = recording.runs

/** Three edits to the app, and what the post's two tests did after each. */
export const CHANGES = [
  {
    id: "tool",
    label: "Break the tool",
    change: tool.change,
    tests: tool.tests as readonly TestResult[],
    verdict:
      "One test notices. The starter's test never calls greet, so it passes with the tool broken.",
  },
  {
    id: "prompt",
    label: "Reword the prompt",
    change: prompt.change,
    tests: prompt.tests as readonly TestResult[],
    verdict:
      "Neither test notices. The new prompt no longer mentions greet, and the script still calls it.",
  },
  {
    id: "model",
    label: "Switch the model",
    change: model.change,
    tests: model.tests as readonly TestResult[],
    verdict: `These tests can't tell. The mock answered for ${model.change.to}, so whether the real model would call greet is still an open question.`,
  },
] as const

export type ChangeId = (typeof CHANGES)[number]["id"]

export const OPENING_CHANGE: ChangeId = "tool"

export const CHANGES_COPY = {
  question: "What did you change?",
  change: "The change",
  file: "File",
  before: "Before",
  after: "After",
  tests: "The tests",
} as const
