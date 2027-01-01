import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { join, resolve } from "node:path"
import * as testing from "@b4run/testing"
import { compile } from "@mdx-js/mdx"
import matter from "gray-matter"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { webContentRoot } from "../../../../../lib/content-root"
import capture from "./capture.json"
import { shownIn } from "./derive"
import { filesOf, MODELS, observe, type Recording } from "./observe"
import { LONG_LIST, MODEL_CHOICES, OPENING_MODEL, OPENING_OUTAGE, OUTAGES } from "./scenario"
import shown from "./shown.json"

interface MdxNode {
  readonly name?: string | null
  readonly children?: readonly MdxNode[]
}

const webRoot = resolve(webContentRoot(), "..")
const { observed, waits, version } = capture

describe("this workspace", () => {
  const apps: string[] = []
  beforeEach(() => {
    vi.stubEnv("OPENAI_API_KEY", undefined)
    vi.stubEnv("OPENAI_BASE_URL", undefined)
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    for (const app of apps.splice(0)) rmSync(app, { recursive: true, force: true })
  })

  it("still does what was recorded", async () => {
    const replay = await observe(testing, () => {
      // Inside the web app's node_modules, so the app's imports find the workspace packages.
      const app = mkdtempSync(join(webRoot, "node_modules/.b4-blog-twenty-questions-"))
      apps.push(app)
      return app
    })
    expect(replay.observed).toEqual(observed)
    // The waits are random, and a retry's is at least a second.
    expect(replay.waits.recovered[1]).toBeGreaterThanOrEqual(1000)
  }, 180_000)
})

describe("the recording", () => {
  it("is what the figures read", () => {
    expect(shown).toEqual(shownIn(capture as unknown as Recording & { version: string }))
  })
})

describe("the model switch", () => {
  const [base, bigger] = MODELS

  it("changed the model field of every request, and nothing else", () => {
    const sent = (id: (typeof MODELS)[number]) => observed.models[id].requests
    expect(sent(bigger)).toHaveLength(2)
    expect(sent(bigger)).toEqual(sent(base).map((request) => ({ ...request, model: bigger })))
  })

  it("opens on the bigger model, with one changed field", () => {
    const opening = MODEL_CHOICES.find(({ id }) => id === OPENING_MODEL)
    expect(opening?.fields.map(({ name, change }) => [name, change])).toEqual([
      ["model", "Changed"],
      ["messages", "Same"],
      ["tools", "Same"],
      ["stream", "Same"],
      ["stream_options", "Same"],
    ])
    expect(opening?.fields[0]?.value).toBe(bigger)
    expect(opening?.verdict).toContain("in both requests")
  })

  it("names every field that was sent, and says what the last two hold", () => {
    for (const { requests } of Object.values(observed.models))
      for (const request of requests) {
        expect(Object.keys(request).sort()).toEqual(
          MODEL_CHOICES[0]?.fields.map(({ name }) => name).sort(),
        )
        expect(request).toMatchObject({ stream: true, stream_options: { include_usage: true } })
      }
  })

  it("leaves the refund waiting on both", () => {
    for (const run of Object.values(observed.models)) {
      expect(run.returned).toEqual(["lookupOrder"])
      expect(run.waiting.map(({ detail }) => detail.toolName)).toEqual(["refundOrder"])
      expect(run.finalMessage).toBe("")
    }
    for (const { calls } of MODEL_CHOICES)
      expect(calls).toEqual([
        { text: "lookupOrder", note: "ran", tone: "ok" },
        { text: "refundOrder", note: "waits for a person" },
      ])
  })
})

describe("the long result", () => {
  const { inline, offloaded, readBack } = observed.list

  it("went along with every later request when it was kept", () => {
    const resultIn = ({ requests }: typeof inline) =>
      requests.slice(1).map(({ messages }) => messages[3]?.chars)
    expect(resultIn(inline)).toEqual([inline.result.length, inline.result.length])
    expect(resultIn(offloaded)).toEqual([offloaded.result.length, offloaded.result.length])
    expect(JSON.parse(inline.result)).toHaveLength(600)
  })

  it("shows the recorded sizes on one scale", () => {
    expect(LONG_LIST.before.requests.map(({ size }) => size)).toEqual([
      "4,331 characters",
      "55,554 characters",
      "55,860 characters",
    ])
    expect(LONG_LIST.after.requests.map(({ size }) => size)).toEqual([
      "4,331 characters",
      "4,969 characters",
      "5,275 characters",
    ])
    expect(LONG_LIST.before.requests[2]?.percent).toBe(100)
  })

  it("quotes the start of one result and all of the other", () => {
    expect(inline.result.startsWith(LONG_LIST.before.excerpt)).toBe(true)
    const rest = inline.result.length - LONG_LIST.before.excerpt.length
    expect(LONG_LIST.before.rest).toBe(`And ${rest.toLocaleString("en-US")} more characters`)
    expect(LONG_LIST.after.excerpt).toBe(offloaded.result)
  })

  it("is right about the post's other numbers", () => {
    for (const index of [1, 2]) {
      const ratio = (inline.requests[index]?.chars ?? 0) / (offloaded.requests[index]?.chars ?? 1)
      expect(Math.round(ratio)).toBe(11)
    }
    expect(offloaded.result.match(/"orderId"/g)).toHaveLength(2)
    expect(readBack.requests[2]?.chars).toBe(73_021)
    expect(readBack.requests[2]?.chars).toBeGreaterThan(inline.requests[2]?.chars ?? 0)
  })
})

describe("the outage", () => {
  it("shows each request's status and what reached the chat, opening on one attempt", () => {
    expect(OPENING_OUTAGE).toBe("once")
    expect(
      OUTAGES.map(({ label, requests, chat }) => [
        label,
        requests.map(({ note }) => note).join(" "),
        ...chat.map(({ text, note }) => `${text}: ${note}`),
      ]),
    ).toEqual([
      ["1 attempt, one 500", "200 500", "lookupOrder: ran once", "Run execution failed: RUN_ERROR"],
      [
        "3 attempts (default), one 500",
        "200 500 200",
        "lookupOrder: ran once",
        "Order 1042 was delivered.: RUN_FINISHED",
      ],
      [
        "3 attempts, only 500s",
        "200 500 500 500",
        "lookupOrder: ran once",
        "Run execution failed: RUN_ERROR",
      ],
    ])
  })

  it("ran the tool once in every case, and kept the provider's message from the chat", () => {
    for (const { events } of Object.values(observed.outages)) {
      expect(events.filter(({ type }) => type === "TOOL_CALL_RESULT")).toHaveLength(1)
      expect(JSON.stringify(events)).not.toContain("The server had an error")
    }
  })

  it("gives a route with no retry setting three attempts", () => {
    expect(observed.outages.unset).toEqual(observed.outages.down)
  })

  it("shows the waits before the retries only", () => {
    const secondsOf = (ms: number | undefined) => `${((ms ?? 0) / 1000).toFixed(1)} s`
    expect(OUTAGES.map(({ requests }) => requests.map(({ text }) => text))).toEqual([
      ["Request 1", "Request 2"],
      ["Request 1", "Request 2", `Request 3, after ${secondsOf(waits.recovered[1])}`],
      [
        "Request 1",
        "Request 2",
        `Request 3, after ${secondsOf(waits.down[1])}`,
        `Request 4, after ${secondsOf(waits.down[2])}`,
      ],
    ])
    // "More than four seconds", and "a few seconds later".
    expect((waits.down[1] ?? 0) + (waits.down[2] ?? 0)).toBeGreaterThan(4000)
  })
})

describe("the post", () => {
  const post = readFileSync(
    join(webContentRoot(), "blog/2026-10-11-20-questions-on-ai-engineering.mdx"),
    "utf8",
  )

  it.each(["ModelSwitch", "LongResult", "ProviderOutage"])(
    "uses %s once, inside a Figure",
    async (name) => {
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
    },
  )

  it("shows the route exactly as it ran", () => {
    const path = "src/app/orders/index.ts"
    const source = filesOf({ model: MODELS[0] })[path]
    expect(post).toContain(`\`\`\`ts title="${path}"\n${source}\`\`\``)
  })

  it("quotes the recording", () => {
    for (const words of [
      `**B4.run ${version}**`,
      "over 40,000 characters",
      "returns 600 orders",
      "about eleven times bigger",
      "73,021 characters",
      shown.outages.once.error,
    ])
      expect(post).toContain(words)
    expect(observed.list.offloaded.result).toContain("the 40,000-char limit")
  })

  it("asks twenty questions, numbered in order, each with a link", () => {
    const questions = post.match(/^\d+\. \*\*.+$/gm) ?? []
    expect(questions.map((question) => Number.parseInt(question, 10))).toEqual(
      Array.from({ length: 20 }, (_, index) => index + 1),
    )
    for (const question of questions) expect(question).toMatch(/\]\(\/(blog|docs)\//)
  })
})
