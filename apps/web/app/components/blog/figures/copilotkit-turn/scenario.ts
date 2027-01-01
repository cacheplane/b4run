import type { DrawnRow } from "./observe"
import recording from "./shown.json"

/*
 * Everything the CopilotKit post's figures say. The figures' own words are
 * written here; rows, steps and counts are read from shown.json, the part of
 * capture.json these figures draw. capture.mts records both. Do not retype one
 * here.
 */

const answers = (rows: readonly DrawnRow[]) => rows.filter(({ kind }) => kind !== "question")
const callingMessages = (list: readonly { readonly calls: readonly string[] }[]) =>
  list.filter(({ calls }) => calls.length > 0)

export const QUESTION = recording.question

/** The same turn, before and after the merge. */
export const ROWS = {
  before: answers(recording.stock),
  after: answers(recording.without.none),
  callsBefore: callingMessages(recording.messages).length,
  callsAfter: callingMessages(recording.merged).length,
} as const

export const ROWS_COPY = {
  asked: "You",
  before: "A row for each message drawn",
  after: "A block for the turn",
  reasoning: "Reasoning message",
  call: "Assistant message, one call",
  answer: "Assistant message, the answer",
  countBefore: `${ROWS.before.length} rows. ${ROWS.callsBefore} messages carry a call each.`,
  countAfter: `${ROWS.after.length} rows. ${ROWS.callsAfter} message carries all ${ROWS.callsBefore} calls.`,
} as const

export const ENTRIES = [
  "none",
  "transformMessages",
  "assistantMessage",
  "reasoningMessage",
] as const
export type Entry = (typeof ENTRIES)[number]
export const OPENING_ENTRY: Entry = "transformMessages"

const blocksWithout = (entry: Entry) =>
  recording.without[entry].filter((row) => "block" in row && row.block).length

export const ENTRY_COPY = {
  group: "Entry left out",
  pane: "What the chat draws",
  empty: "An empty message",
  options: {
    none: "None",
    transformMessages: "transformMessages",
    assistantMessage: "assistantMessage",
    reasoningMessage: "reasoningMessage",
  },
  result: {
    none: "One block for the turn, then the answer.",
    transformMessages: `The same block is drawn ${blocksWithout("transformMessages")} times, once for each message that carries a call. Steps are left out here.`,
    assistantMessage:
      "The block is gone, and CopilotKit's tool cards stay hidden. The calls leave an empty message.",
    reasoningMessage:
      "The reasoning shows twice: as CopilotKit's own row, and as a step inside the block.",
  },
} as const satisfies {
  readonly options: Readonly<Record<Entry, string>>
  readonly result: Readonly<Record<Entry, string>>
  readonly [key: string]: unknown
}

export interface EntryRow extends DrawnRow {
  /** What leaving the entry out changed. */
  readonly changed: boolean
}

/** The rows drawn without a entry. A row the full chat doesn't draw is a change. */
export const rowsWithout = (entry: Entry): readonly EntryRow[] => {
  const expected = new Set(ROWS.after.map((row) => JSON.stringify(row)))
  return answers(recording.without[entry]).map((row) => ({
    ...row,
    // Each expected row counts once, so a repeated block is a change too.
    changed: !expected.delete(JSON.stringify(row)),
  }))
}
