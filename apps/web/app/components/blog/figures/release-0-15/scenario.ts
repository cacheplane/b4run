import capture from "./capture.json"

/*
 * Everything the 0.15 post's figures say. The figures' own words are written
 * here; events, statuses and labels are read from capture.json, which
 * capture.mts records from the published packages. Do not retype one here.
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
  }
  /** The call after this event, or nothing before it starts. */
  readonly step?: {
    readonly status: string
    readonly label?: string
    /** The sentence the activity kit shows for it. */
    readonly row: string
    readonly settled: boolean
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

const recorded = capture.fixtures as unknown as Readonly<Record<string, readonly RecordedFrame[]>>

/** A fixture's events, with what `call` was after each. */
function stepsOf(fixture: keyof typeof capture.fixtures, call: string): readonly EndingStep[] {
  return (recorded[fixture] ?? []).map(({ event, folded, rows }) => {
    const step = folded.steps[call]
    return {
      event: { type: event.type, detail: detailOf(event) },
      ...(step
        ? {
            step: {
              status: step.status,
              ...(step.label !== undefined ? { label: step.label } : {}),
              row: rows[call] ?? "",
              settled: step.status !== "running",
            },
          }
        : {}),
    }
  })
}

/** The four ways a run can end: the shared fixture that shows each, and the call to watch in it. */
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
  question: "How did the run end?",
  events: "Events",
  step: "The step",
  call: "Call",
  status: "Status",
  label: "Label",
  none: "none",
  notCalled: "Not called yet",
} as const

const { withoutDisplay, withDisplay } = capture.failedLabel

export const FAILED_LABEL = {
  beforeLabel: "Without display.failed",
  afterLabel: "With display.failed",
  before: { status: withoutDisplay.status, row: withoutDisplay.row },
  after: { status: withDisplay.status, row: withDisplay.row },
} as const
