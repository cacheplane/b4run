import { readFileSync } from "node:fs"
import { join } from "node:path"
import { compile } from "@mdx-js/mdx"
import matter from "gray-matter"
import { describe, expect, it } from "vitest"
import { webContentRoot } from "../../../../../lib/content-root"
import capture from "./capture.json"
import endings from "./endings.json"
import { ENDINGS, FAILED_LABEL, OPENING_ENDING } from "./scenario"

interface MdxNode {
  readonly name?: string | null
  readonly children?: readonly MdxNode[]
}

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

  it("reaches the figures as the part of it they show", () => {
    expect(Object.keys(endings.fixtures).sort()).toEqual(
      ENDINGS.map(({ fixture }) => fixture).sort(),
    )
    for (const { fixture } of ENDINGS) {
      expect(endings.fixtures[fixture]).toEqual(capture.fixtures[fixture])
    }
    expect(endings.failedLabel).toEqual(capture.failedLabel)
  })
})

describe("how a run can end", () => {
  it("offers four recorded runs, each from its fixture, and opens on the cancelled one", () => {
    expect(ENDINGS.map(({ id, label, fixture, call }) => [id, label, fixture, call])).toEqual([
      ["completed", "Completed", "result-completes-running-step", "c1"],
      ["failed", "Failed", "run-error-settles-open", "c2"],
      ["waiting", "Waiting for approval", "interrupt-keeps-pending-open", "c1"],
      ["cancelled", "Cancelled", "cancelled-run-settles-open", "c1"],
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

  it.each([
    ["completed", [["c1", "running", "Rendering chart"], ["c1"], ["c1"]]],
    [
      "failed",
      [
        [],
        ["c1", "completed", "Done early"],
        ["c1"],
        ["c1"],
        ["c2", "running", "Slow query"],
        ["c2"],
        ["c3"],
        [],
      ],
    ],
    [
      "waiting",
      [
        [],
        ["c1", "running", "Waiting for approval"],
        ["c1"],
        ["c2", "running", "Orphaned call"],
        ["c2"],
        ["interrupt", "tool_approval", "c1"],
      ],
    ],
    [
      "cancelled",
      [
        [],
        ["c1", "running", "Exporting data"],
        ["c1"],
        ["c2", "completed", "Counted rows"],
        ["c2"],
        ["c2"],
        ["cancelled"],
      ],
    ],
  ])("%s gives each event its whole detail", (id, details) => {
    const ending = ENDINGS.find((candidate) => candidate.id === id)
    expect(ending?.steps.map(({ event }) => event.detail)).toEqual(details)
  })
})

describe("the call each run follows", () => {
  it.each([
    ["completed", []],
    ["failed", [1, 2, 3, 6]],
    ["waiting", [3, 4]],
    ["cancelled", [3, 4, 5]],
  ])("%s marks the events that belong to other calls", (id, others) => {
    const steps = ENDINGS.find((candidate) => candidate.id === id)?.steps ?? []
    expect(steps.flatMap(({ event }, index) => (event.otherCall ? [index] : []))).toEqual(others)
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
  const post = readFileSync(
    join(webContentRoot(), "blog/2026-10-22-b4-0-15-give-each-step-a-contract.mdx"),
    "utf8",
  )

  it.each(["ToolStepEndings", "FailedLabel"])("uses %s once, inside a Figure", async (name) => {
    const parents: (string | null | undefined)[] = []
    const visit = (node: MdxNode) => {
      for (const child of node.children ?? []) {
        if (child.name === name) parents.push(node.name)
        visit(child)
      }
    }
    await compile(matter(post).content, {
      remarkPlugins: [() => (tree: unknown) => visit(tree as MdxNode)],
    })
    expect(parents).toEqual(["Figure"])
  })

  it.each([FAILED_LABEL.before.row, FAILED_LABEL.after.row, "cancelled"])("says %s", (words) => {
    expect(post).toContain(words)
  })
})
