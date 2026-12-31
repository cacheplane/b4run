import recording from "./moments.json"

/*
 * Everything the 0.14 post's figures say. The figures' own words are written
 * here; events, labels, arguments and the approval are read from moments.json,
 * the part of capture.json these figures show, so readers do not download the
 * rest. capture.mts records both from the published packages. Do not retype one
 * here.
 */

interface Field {
  readonly key: string
  readonly value: string
}

/** One line of a turn, in the activity kit's words: a call, or calls it merged. */
export interface ActivityItem {
  readonly row: string
  readonly status: string
  /** The calls behind a merged line. Empty for a single call. */
  readonly steps: readonly { readonly row: string; readonly fields: readonly Field[] }[]
}

export interface Approval {
  readonly title: string
  readonly rows: readonly Field[]
  readonly offersAlways: boolean
}

interface RecordedMoment {
  readonly id: string
  readonly received: number
  readonly events: readonly { readonly type: string; readonly detail: readonly string[] }[]
  readonly chat: {
    readonly items: readonly ActivityItem[]
    readonly approval?: Approval
    readonly reply: string
  }
}

/** The one merged line of a recorded run that made two lookups. */
function lookupsIn(items: readonly ActivityItem[]): ActivityItem {
  const [item] = items
  if (!item || items.length !== 1) throw new Error("Expected one merged line of lookups")
  return item
}

export const LABELS = {
  beforeLabel: "Without display",
  afterLabel: "With display",
  before: lookupsIn(recording.labels.withoutDisplay),
  after: lookupsIn(recording.labels.withDisplay),
} as const

/** What each recorded moment is, in the figure's words. */
const TITLES: Readonly<Record<string, string>> = {
  looking: "the first lookup is running",
  looked: "both lookups are done",
  asking: "the run stops to ask",
  reloaded: "the page reloads",
  restored: "the server replays the thread",
  allowed: "the person allows it once",
}

export interface ReloadMoment extends RecordedMoment {
  readonly title: string
}

export const RELOAD_MOMENTS: readonly ReloadMoment[] = (
  recording.moments as readonly RecordedMoment[]
).map((moment) => {
  const title = TITLES[moment.id]
  if (title === undefined) throw new Error(`No title for the moment ${moment.id}`)
  return { ...moment, title }
})

/** The figure opens after the reload, with the chat back. */
export const OPENING_MOMENT = RELOAD_MOMENTS.findIndex(({ id }) => id === "restored")

export const RELOAD_COPY = {
  prompt: recording.prompt,
  events: "What the page receives",
  chat: "What the chat shows",
  asked: "You",
  replied: "Agent",
  counted: (shown: number, received: number) => `${shown} of ${received} events shown`,
  noEvents: "Nothing yet. The new page has no events.",
  emptyChat: "Empty. The old page held the steps and the card.",
  awaiting: "waiting",
  running: "running",
  answers: (offersAlways: boolean) =>
    offersAlways ? "Answers: Allow once, Always allow or Deny" : "Answers: Allow once or Deny",
} as const
