import recording from "./capture.json"

/*
 * Everything the figures in "Why we built B4.run" say. The figures' own words
 * are written here; code, tool definitions, prompts and command output are read
 * from capture.json, which capture.mts records. Do not retype one here.
 */

const { asOneFile, byHand, rename } = recording

interface SourceFile {
  readonly file: string
  readonly code: string
}
const filesOf = (files: Readonly<Record<string, string>>): readonly SourceFile[] =>
  Object.entries(files).map(([file, code]) => ({ file, code: code.trimEnd() }))

/** One tool, in every file that describes it, and what each version sent the model. */
export const ONE_TOOL = {
  before: { label: "Wired by hand: three files", files: filesOf(byHand.files) },
  after: { label: "In B4.run: one file", files: filesOf(asOneFile.files) },
  sent: {
    label: "What each one sent the model",
    status: "The same tool definition, from both",
    definition: JSON.stringify(asOneFile.tools[0]?.function, null, 2),
  },
} as const

/** The line of `source` that holds `text`. */
const lineWith = (source: string, text: string) =>
  source
    .split("\n")
    .find((line) => line.includes(text))
    ?.trim() ?? ""
const inputOf = (tools: typeof rename.after.tools | typeof rename.before.tools) => {
  const parameters = tools[0]?.function.parameters
  return JSON.stringify({ properties: parameters?.properties, required: parameters?.required })
}
const { staleTest, stalePrompt } = rename

interface Notice {
  readonly id: "types" | "model" | "prompt"
  readonly label: string
  readonly summary: string
  readonly status: string
  readonly tone: "danger" | "ok" | "highlight"
  readonly fields: readonly { readonly label: string; readonly value: string }[]
}

/** The same rename, seen from three places. */
export const NOTICES: readonly Notice[] = [
  {
    id: "types",
    label: "Your test",
    summary: "TypeScript notices. The test still passes name, so it stops compiling.",
    status: "The type check fails",
    tone: "danger",
    fields: [
      { label: rename.testFile, value: lineWith(rename.test, "greet({") },
      { label: "tsc --noEmit", value: staleTest.output },
    ],
  },
  {
    id: "model",
    label: "The model's schema",
    summary: "The schema follows. Nobody edited one, and the next request asks for fullName.",
    status: "The schema is up to date",
    tone: "ok",
    fields: [
      { label: "Input sent before", value: inputOf(rename.before.tools) },
      { label: "Input sent after", value: inputOf(rename.after.tools) },
    ],
  },
  {
    id: "prompt",
    label: "Your prompt",
    summary:
      "No check notices. With the test fixed, tsc and b4 check pass and the prompt is still wrong.",
    status: "No check reports it",
    tone: "highlight",
    fields: [
      { label: "System prompt sent after", value: rename.after.systemPrompt },
      {
        label: "tsc --noEmit",
        value: `No errors (exit code ${stalePrompt.typecheck.exitCode})`,
      },
      { label: "b4 check", value: stalePrompt.check.output },
    ],
  },
]

export const OPENING_NOTICE: Notice["id"] = "types"

export const RENAME = {
  question: "You renamed the tool's input. What notices?",
  label: "The change",
  result: "What happened",
  fields: [
    { label: "File", value: rename.toolFile },
    { label: "Before", value: lineWith(rename.from, "input:") },
    { label: "After", value: lineWith(rename.to, "input:") },
  ],
} as const
