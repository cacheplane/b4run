import { describe, expect, it } from "vitest"
import capture from "./capture.json"
import { ENDINGS, FAILED_LABEL, OPENING_ENDING } from "./scenario"

interface Frame {
  readonly event: { readonly type: string }
  readonly folded: {
    readonly steps: Readonly<
      Record<string, { readonly status: string; readonly label?: string } | undefined>
    >
  }
  readonly rows: Readonly<Record<string, string | undefined>>
}
const framesOf = (fixture: string) =>
  (capture.fixtures as unknown as Readonly<Record<string, readonly Frame[]>>)[fixture] ?? []

describe("the recording", () => {
  it("is of the published 0.15.0 packages", () => {
    expect(capture.packages).toEqual({
      "@b4run/sdk": "0.15.0",
      "@b4run/langchain": "0.15.0",
      "@b4run/ag-ui": "0.15.0",
    })
  })
})

describe("how a run can end", () => {
  it("offers the four endings, each from its fixture, and opens on the cancelled one", () => {
    expect(ENDINGS.map(({ id, label, fixture }) => [id, label, fixture])).toEqual([
      ["completed", "Completed", "result-completes-running-step"],
      ["failed", "Failed", "run-error-settles-open"],
      ["waiting", "Waiting for approval", "interrupt-keeps-pending-open"],
      ["cancelled", "Cancelled", "cancelled-run-settles-open"],
    ])
    expect(OPENING_ENDING).toBe("cancelled")
  })

  it.each(ENDINGS)("$label shows what was recorded at every step", ({ fixture, call, steps }) => {
    const frames = framesOf(fixture)
    expect(steps.length).toBeGreaterThan(0)
    expect(
      steps.map(({ event, step }) => [event.type, step?.status, step?.label, step?.row]),
    ).toEqual(
      frames.map(({ event, folded, rows }) => [
        event.type,
        folded.steps[call]?.status,
        folded.steps[call]?.label,
        rows[call],
      ]),
    )
    // Each word of an event's detail is a value in that recorded event.
    steps.forEach(({ event }, index) => {
      const recorded = JSON.stringify(frames[index]?.event)
      for (const part of event.detail) expect(recorded).toContain(`"${part}"`)
    })
  })

  it.each([
    ["completed", ["running", "running", "completed"]],
    [
      "failed",
      [undefined, undefined, undefined, undefined, "running", "running", "running", "failed"],
    ],
    ["waiting", [undefined, "running", "running", "running", "running", "running"]],
    ["cancelled", [undefined, "running", "running", "running", "running", "running", "cancelled"]],
  ])("%s settles, or stays open, where the post says", (id, statuses) => {
    const ending = ENDINGS.find((candidate) => candidate.id === id)
    expect(ending?.steps.map(({ step }) => step?.status)).toEqual(statuses)
  })

  it("says what the last event of each run was", () => {
    expect(
      ENDINGS.map(({ steps }) => {
        const event = steps.at(-1)?.event
        return [event?.type, event?.detail]
      }),
    ).toEqual([
      ["TOOL_CALL_RESULT", ["c1"]],
      ["RUN_ERROR", []],
      ["RUN_FINISHED", ["interrupt", "tool_approval", "c1"]],
      ["RUN_FINISHED", ["cancelled"]],
    ])
  })
})

describe("a failed call's label", () => {
  it("is what the published packages said", () => {
    const { withoutDisplay, withDisplay } = capture.failedLabel
    expect(FAILED_LABEL.before).toMatchObject(withoutDisplay)
    expect(FAILED_LABEL.after).toMatchObject({ status: withDisplay.status, row: withDisplay.row })
    expect(FAILED_LABEL.before.row).toBe("searchCorpus failed")
    expect(FAILED_LABEL.after.row).toBe("Couldn't find KXYZ")
  })
})

describe("the post", () => {
  it.todo("uses each figure exactly once")
  it.todo("contains each scenario string it quotes verbatim")
})
