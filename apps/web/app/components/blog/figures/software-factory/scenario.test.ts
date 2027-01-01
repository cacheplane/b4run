import { readFileSync } from "node:fs"
import { join } from "node:path"
import { compile } from "@mdx-js/mdx"
import matter from "gray-matter"
import { describe, expect, it } from "vitest"
import { webContentRoot } from "../../../../../lib/content-root"
import record from "./record.json"
import { ANSWERS, CASES, OPENING_CASE, TESTS, VERDICT } from "./scenario"

interface MdxNode {
  readonly name?: string | null
  readonly children?: readonly MdxNode[]
}
const flat = (text: string) => text.replace(/\s+/g, " ")
const source = readFileSync(
  join(webContentRoot(), "blog/2026-09-22-what-is-a-software-factory.mdx"),
  "utf8",
)
const post = matter(source).content
const prose = flat(post)

describe("five cases against four tests", () => {
  it("answers every test for every case, in the post's order", () => {
    for (const { answers } of CASES) expect(answers).toHaveLength(TESTS.length)
    expect(
      Object.fromEntries(CASES.map(({ id, answers }) => [id, answers.map((a) => a.answer)])),
    ).toEqual({
      bemer: ["unsaid", "yes", "unsaid", "unsaid"],
      sdc: ["no", "partly", "yes", "partly"],
      toshiba: ["yes", "yes", "partly", "partly"],
      schedule: ["yes", "no", "no", "no"],
      example: ["partly", "yes", "partly", "yes"],
    })
  })

  it("opens on SDC, whose separate check was not enough, and the post says why", () => {
    expect(OPENING_CASE).toBe("sdc")
    expect(prose).toContain(
      "its factory still stalled, mostly because contract work never flowed steadily",
    )
    expect(prose).toContain("Bemer's plan answers only one of the four.")
    expect(prose).toContain("Our own example doesn't get four either.")
  })

  it("has a source for every case but the made-up one, and the post cites the history", () => {
    expect(CASES.filter((c) => !c.source).map((c) => c.id)).toEqual(["schedule"])
    for (const { id, source: cited } of CASES) {
      if (cited) expect(post, id).toContain(cited.href)
    }
    expect(Object.values(ANSWERS).every(({ text }) => text.length > 0)).toBe(true)
  })
})

describe("who chose the verdict", () => {
  const notes = flat(readFileSync(join(webContentRoot(), "../../..", record.file), "utf8"))

  it("quotes the repository's design notes word for word", () => {
    const { before, during, later, otherDirection } = record
    for (const quote of [
      before.result,
      during.payload,
      during.result,
      later.payload,
      later.result,
      otherDirection,
    ]) {
      expect(notes).toContain(quote)
    }
  })

  it("takes each verdict from its quote", () => {
    for (const { result, checks } of [record.before, record.later]) {
      expect(result).toContain(`visible:${checks.visible}`)
      expect(result).toContain(`independent:${checks.independent}`)
    }
    expect(record.before.checks.tamper).toBe("none")
    expect(record.before.result).toContain("no tamper at all")
    expect(record.during.result).toContain(`\`${record.during.checks.tamper}\` tamper check`)
    expect(record.during.result).toContain("rejected")
  })

  it("reads the quoted results the way the figure shows them", () => {
    expect(VERDICT.before.map(({ text }) => text)).toEqual([
      "Passed",
      "Saw nothing",
      "Failed, on the candidate's file",
    ])
    expect(VERDICT.after.map(({ text }) => text)).toEqual([
      "Rejected: a file changed",
      "Passed: both containers are gone by then",
    ])
  })

  it("is not presented as a recording", () => {
    expect(VERDICT.source).toContain("not a new run")
    expect(post).toContain(record.file)
  })
})

describe("the post", () => {
  it("draws each figure once, inside a Figure", async () => {
    const framed: string[] = []
    let drawn = 0
    const visit = (node: MdxNode, inside: boolean) => {
      if (node.name === "FactoryTests" || node.name === "VerdictSwap") {
        drawn += 1
        if (inside) framed.push(node.name)
      }
      for (const child of node.children ?? []) visit(child, inside || node.name === "Figure")
    }
    await compile(post, { remarkPlugins: [() => (tree: MdxNode) => visit(tree, false)] })
    expect(framed).toEqual(["FactoryTests", "VerdictSwap"])
    expect(drawn).toBe(2)
  })

  it("states the idea in 50 to 155 characters", () => {
    const { description } = matter(source).data
    expect(description.length).toBeGreaterThanOrEqual(50)
    expect(description.length).toBeLessThanOrEqual(155)
  })
})
