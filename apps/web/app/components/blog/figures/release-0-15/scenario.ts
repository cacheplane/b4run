import recording from "./endings.json"

/*
 * Everything the 0.15 post's figures say. The figures' own words are written
 * here; events, statuses and labels are read from endings.json, the part
 * of capture.json these figures show, so readers do not download the rest.
 * capture.mts records both from the published packages. Do not retype one here.
 */

/** The parts of a recorded event the figure reads. */
interface RecordedEvent {
  readonly type: string
  readonly toolCallId?: string
  readonly metadata?: {
    readonly "b4.step"?: { readonly status?: string; readonly label?: string }
  }
  readonly outcome?: {
    readonly type: string
    readonly interrupts?: readonly { readonly reason?: string; readonly toolCallId?: string }[]
  }
}

interface RecordedFrame {
  readonly event: RecordedEvent
  readonly folded: {
    readonly steps: Readonly<
      Record<string, { readonly status: string; readonly label?: string } | undefined>
    >
  }
  readonly rows: Readonly<Record<string, string | undefined>>
}

export interface EndingStep {
  readonly event: {
    readonly type: string
    /** What matters in it, as recorded values: the call, its step, or the run's outcome. */
    readonly detail: readonly string[]
    /** Whether it is about a call other than the one being watched. */
    readonly otherCall: boolean
  }
  /** The call after this event, or nothing before it starts. */
  readonly step?: {
    readonly status: string
    readonly label?: string
    /** The sentence the activity kit shows for it. */
    readonly row: string
  }
}

function detailOf({ toolCallId, metadata, outcome }: RecordedEvent): readonly string[] {
  const step = metadata?.["b4.step"]
  const interrupts = outcome?.interrupts ?? []
  return [
    toolCallId,
    step?.status,
    step?.label,
    outcome?.type,
    ...interrupts.flatMap(({ reason, toolCallId: parked }) => [reason, parked]),
  ].filter((part) => part !== undefined)
}

const recorded = recording.fixtures as unknown as Readonly<Record<string, readonly RecordedFrame[]>>

/** A fixture's events, with what `call` was after each. */
function stepsOf(fixture: keyof typeof recording.fixtures, call: string): readonly EndingStep[] {
  return (recorded[fixture] ?? []).map(({ event, folded, rows }) => {
    const step = folded.steps[call]
    return {
      event: {
        type: event.type,
        detail: detailOf(event),
        otherCall: event.toolCallId !== undefined && event.toolCallId !== call,
      },
      ...(step
        ? {
            step: {
              status: step.status,
              ...(step.label !== undefined ? { label: step.label } : {}),
              row: rows[call] ?? "",
            },
          }
        : {}),
    }
  })
}

/**
 * Four of the recorded fixtures, and the call to watch in each. Not every outcome:
 * a call can also be denied, for one, and a waiting call is still running.
 */
export const ENDINGS = [
  {
    id: "completed",
    label: "Completed",
    fixture: "result-completes-running-step",
    call: "c1",
    steps: stepsOf("result-completes-running-step", "c1"),
  },
  {
    id: "failed",
    label: "Failed",
    fixture: "run-error-settles-open",
    call: "c2",
    steps: stepsOf("run-error-settles-open", "c2"),
  },
  {
    id: "waiting",
    label: "Waiting for approval",
    fixture: "interrupt-keeps-pending-open",
    call: "c1",
    steps: stepsOf("interrupt-keeps-pending-open", "c1"),
  },
  {
    id: "cancelled",
    label: "Cancelled",
    fixture: "cancelled-run-settles-open",
    call: "c1",
    steps: stepsOf("cancelled-run-settles-open", "c1"),
  },
] as const

export type EndingId = (typeof ENDINGS)[number]["id"]

export const OPENING_ENDING: EndingId = "cancelled"

export const ENDINGS_COPY = {
  question: "What happened to the call?",
  following: (call: string) => `Following call ${call}`,
  events: "Events",
  step: "The step",
  call: "Call",
  status: "Status",
  label: "Label",
  none: "none",
  notCalled: "Not called yet",
} as const

const { withoutDisplay, withDisplay } = recording.failedLabel

export const FAILED_LABEL = {
  beforeLabel: "Without display.failed",
  afterLabel: "With display.failed",
  before: { status: withoutDisplay.status, row: withoutDisplay.row },
  after: { status: withDisplay.status, row: withDisplay.row },
} as const
