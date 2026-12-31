import { readFileSync } from "node:fs"
import { join } from "node:path"
import { compile } from "@mdx-js/mdx"
import matter from "gray-matter"
import { describe, expect, it } from "vitest"
import { webContentRoot } from "../../../../../lib/content-root"
import capture from "./capture.json"
import recording from "./moments.json"
import { LABELS, OPENING_MOMENT, RELOAD_COPY, RELOAD_MOMENTS } from "./scenario"

interface MdxNode {
  readonly name?: string | null
  readonly children?: readonly MdxNode[]
}

const { labels, reload } = capture
const momentOf = (id: string) => {
  const moment = RELOAD_MOMENTS.find((candidate) => candidate.id === id)
  if (!moment) throw new Error(`no moment ${id}`)
  return moment
}

describe("the recording", () => {
  it("is of the published 0.14.0 packages, with the LangGraph of that week", () => {
    expect(capture.packages).toEqual({
      "@b4run/sdk": "0.14.0",
      "@b4run/core": "0.14.0",
      "@b4run/cli": "0.14.0",
      "@b4run/workspace": "0.14.0",
      "@b4run/testing": "0.14.0",
      "@b4run/ag-ui": "0.14.0",
      "@langchain/langgraph": "1.4.21",
    })
  })

  it("reaches the figures as the part of it they show", () => {
    expect(recording.labels).toEqual(labels)
    expect(recording.prompt).toBe(capture.prompts.plan)
    expect(recording.moments.map(({ id, received, chat }) => ({ id, received, chat }))).toEqual(
      reload.moments.map(({ id, events, chat }) => ({ id, received: events.length, chat })),
    )
    recording.moments.forEach(({ events }, index) => {
      const recorded = JSON.stringify(reload.moments[index]?.events)
      for (const { type, detail } of events) {
        for (const part of [type, ...detail]) expect(recorded).toContain(JSON.stringify(part))
      }
    })
  })
})

describe("the same calls, without and with display", () => {
  it("differ only in how they read", () => {
    const callsOf = ({ steps }: { readonly steps: readonly { readonly fields: unknown }[] }) =>
      steps.map(({ fields }) => fields)
    expect(callsOf(LABELS.before)).toEqual(callsOf(LABELS.after))
    expect(LABELS.before).toEqual(labels.withoutDisplay[0])
    expect(LABELS.after).toEqual(labels.withDisplay[0])
    expect(LABELS.before.row).toBe("Used lookupAirport 2 times")
    expect(LABELS.after.row).toBe("Looked up KPAO and KSBA")
  })
})

describe("a reload in the middle of an approval", () => {
  it("runs through six moments and opens on the restored one", () => {
    expect(RELOAD_MOMENTS.map(({ id }) => id)).toEqual([
      "looking",
      "looked",
      "asking",
      "reloaded",
      "restored",
      "allowed",
    ])
    expect(RELOAD_MOMENTS[OPENING_MOMENT]?.id).toBe("restored")
  })

  it("brings back the chat the old page had, from fewer events", () => {
    expect(momentOf("restored").chat).toEqual(momentOf("asking").chat)
    expect(momentOf("restored").chat.approval?.title).toBe(
      "The agent wants to file N734ST from KPAO to KSBA",
    )
    const live = ["looking", "looked", "asking"].map((id) => momentOf(id).received)
    expect([live.reduce((sum, n) => sum + n, 0), momentOf("restored").received]).toEqual([18, 16])
  })

  it("replays only how each finished call ended", () => {
    const statuses = (id: string) =>
      momentOf(id)
        .events.filter(({ type }) => type === "CUSTOM")
        .map(({ detail }) => detail[1])
    expect(["looking", "looked", "asking"].flatMap(statuses)).toEqual([
      "running",
      "completed",
      "running",
      "completed",
      "running",
    ])
    expect(statuses("restored")).toEqual(["completed", "completed", "running"])
  })

  it("replays the same events from a second server process", () => {
    expect(new Set(reload.serverPids).size).toBe(2)
    expect(reload.replayAfterRestart).toEqual(reload.replay)
    expect(reload.replay.warnings).toEqual([])
    expect(reload.moments.find(({ id }) => id === "restored")?.events).toEqual(
      reload.replayAfterRestart.events,
    )
  })

  it("replays the answered thread with the chat the page ended on, and the turn's real time", () => {
    const { settled } = reload
    expect(settled.chat).toEqual(momentOf("allowed").chat)
    expect(settled.endedAt - settled.startedAt).toBeGreaterThan(settled.decidingMs)
    expect(settled.summary.text).toMatch(/^Worked for \d+s$/)
  })
})

describe("the post", () => {
  const post = readFileSync(
    join(webContentRoot(), "blog/2026-10-09-b4-0-14-show-your-work.mdx"),
    "utf8",
  )

  it.each(["MergedLabels", "ReloadMidApproval"])("uses %s once, inside a Figure", async (name) => {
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

  it.each([
    LABELS.before.row,
    LABELS.after.row,
    momentOf("restored").chat.approval?.title ?? "no approval",
  ])("says %s", (words) => {
    expect(post).toContain(words)
  })

  it.each([
    "src/app/planner/tools/lookupAirport.ts",
    "src/app/planner/tools/fileFlightPlan.ts",
    "src/app/planner/index.ts",
  ] as const)("prints %s as the recording ran it", (path) => {
    expect(post).toContain(`\`\`\`ts title="${path}"\n${capture.app[path].trim()}\n\`\`\``)
  })

  it("names the versions it was recorded with", () => {
    expect(post).toContain(
      `This run was recorded against ${capture.packages["@b4run/cli"]} with a scripted model and LangGraph ${capture.packages["@langchain/langgraph"]}.`,
    )
  })

  it("counts the events as recorded", () => {
    expect(post).toContain("the page saw 18 events live, and the replay has 16")
  })

  it("asks what the recorded person asked", () => {
    expect(RELOAD_COPY.prompt).toBe(capture.prompts.plan)
  })
})
