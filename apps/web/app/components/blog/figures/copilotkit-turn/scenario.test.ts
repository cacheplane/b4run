import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { join, resolve } from "node:path"
import * as testing from "@b4run/testing"
import { compile } from "@mdx-js/mdx"
import matter from "gray-matter"
import { describe, expect, it } from "vitest"
import { webContentRoot } from "../../../../../lib/content-root"
import capture from "./capture.json"
import { drawChats, observeRun, type RecordedEvent, withoutIdsAndTimes } from "./observe"
import { ENTRIES, ENTRY_COPY, OPENING_ENTRY, ROWS, ROWS_COPY, rowsWithout } from "./scenario"
import shown from "./shown.json"

interface MdxNode {
  readonly name?: string | null
  readonly children?: readonly MdxNode[]
}

const webRoot = resolve(webContentRoot(), "..")
const { events, drawn, drawnNewer } = capture

describe("this workspace", () => {
  it("still streams the recorded turn, and its CopilotKit still draws Figure 2 the same", async () => {
    // Inside the web app's node_modules, so the route's imports find the workspace packages.
    const app = mkdtempSync(join(webRoot, "node_modules/.b4-blog-copilotkit-turn-"))
    try {
      const replayed = await observeRun(testing, app)
      expect(withoutIdsAndTimes(replayed)).toEqual(
        withoutIdsAndTimes(events as readonly RecordedEvent[]),
      )
      const now = drawChats(replayed)
      expect(now.messages).toEqual(drawn.messages)
      expect(now.merged).toEqual(drawn.merged)
      // Figure 1's left side stays as 1.77.1 drew it, the version the post names:
      // from 1.80.0, CopilotKit's default cards for calls in a row share one.
      const { stockWithToolCards, ...others } = drawn.chats
      const { stockWithToolCards: grouped, ...othersNow } = now.chats
      expect(othersNow).toEqual(others)
      expect(grouped).toEqual(drawnNewer.chats.stockWithToolCards)
    } finally {
      rmSync(app, { recursive: true, force: true })
    }
  }, 120_000)
})

describe("the recording", () => {
  it("reaches the figures as the chats they draw", () => {
    const { stockWithToolCards, all, transformMessages, assistantMessage, reasoningMessage } =
      drawn.chats
    expect(shown).toEqual({
      question: capture.question,
      messages: drawn.messages,
      merged: drawn.merged,
      stock: stockWithToolCards,
      without: { none: all, transformMessages, assistantMessage, reasoningMessage },
    })
  })

  it("leaves four empty messages in a chat with no tool renderer", () => {
    expect(
      drawn.chats.stock.filter((row) => row.kind === "assistant" && row.text === ""),
    ).toHaveLength(4)
  })

  it("keeps every message that isn't a call, and every call", () => {
    const others = ({ calls }: { readonly calls: readonly string[] }) => calls.length === 0
    const calls = (list: typeof drawn.messages) => list.flatMap((message) => message.calls)
    expect(calls(drawn.merged)).toEqual(calls(drawn.messages))
    expect(drawn.merged.filter(others)).toEqual(drawn.messages.filter(others))
  })

  it("draws no tool cards with the entries in place, whoever registers a renderer", () => {
    expect(drawn.chats.allWithToolCards).toEqual(drawn.chats.all)
    const [, calls] = drawn.chats.assistantMessageWithToolCards
    expect(calls).toMatchObject({ cards: drawn.messages.flatMap((message) => message.calls) })
  })

  it("draws Figure 2's chats the same with a newer CopilotKit, which groups its own cards", () => {
    for (const chat of [
      "all",
      "transformMessages",
      "assistantMessage",
      "reasoningMessage",
    ] as const)
      expect(drawnNewer.chats[chat]).toEqual(drawn.chats[chat])
    expect(drawnNewer.chats.stockWithToolCards[2]).toMatchObject({
      cards: ["findRoute", "getForecast", "checkClosures", "findTrain"],
    })
  })
})

describe("the scenario", () => {
  it("counts six rows, and two after the merge", () => {
    expect(ROWS.before.map(({ kind }) => kind)).toEqual([
      "reasoning",
      ...Array(5).fill("assistant"),
    ])
    expect(ROWS.after).toHaveLength(2)
    expect(ROWS_COPY.countBefore).toBe("6 rows. 4 messages carry a call each.")
    expect(ROWS_COPY.countAfter).toBe("2 rows. 1 message carries all 4 calls.")
    // One step for each call, and one for the reasoning.
    expect(ROWS.after[0]?.block?.steps).toHaveLength(ROWS.callsBefore + 1)
  })

  it("marks what each missing entry changed, opening on the missing merge", () => {
    expect(OPENING_ENTRY).toBe("transformMessages")
    const marked = (entry: (typeof ENTRIES)[number]) =>
      rowsWithout(entry).map(({ changed }) => changed)
    expect(ENTRIES.map(marked)).toEqual([
      [false, false],
      [false, true, true, true, false],
      [true, false],
      [true, false, false],
    ])
    expect(ENTRY_COPY.result.transformMessages).toContain("drawn 4 times")
    expect(rowsWithout("assistantMessage")[0]).toMatchObject({ text: "", cards: [] })
    expect(rowsWithout("reasoningMessage")[1]?.block?.steps[0]).toBe("Show reasoning")
  })
})

describe("the post", () => {
  const post = readFileSync(
    join(webContentRoot(), "blog/2026-10-19-first-class-copilotkit.mdx"),
    "utf8",
  )

  it.each(["TurnRows", "SlotSwitch"])("uses %s once, inside a Figure", async (name) => {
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

  it("names the versions it was recorded with", () => {
    expect(post).toContain(
      `This post covers **B4.run ${capture.version}** with \`@copilotkit/react-core\` ${drawn.copilotkit}`,
    )
    expect(post).toContain(`In ${drawnNewer.copilotkit}, the latest as of December 31, 2026`)
    expect(post).toContain(`with ${drawnNewer.copilotkit} as well`)
  })

  it("names every entry, and counts the rows as recorded", () => {
    for (const entry of ENTRIES.filter((name) => name !== "none"))
      expect(post).toContain(`- **\`${entry}\`**`)
    expect(post).toContain(
      "makes six rows when every reasoning and assistant message gets its own, and two",
    )
  })
})
