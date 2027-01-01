import { readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import * as testing from "@b4run/testing"
import { compile } from "@mdx-js/mdx"
import matter from "gray-matter"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { webContentRoot } from "../../../../../lib/content-root"
import capture from "./capture.json"
import { observe } from "./observe"
import { NOTICES, ONE_TOOL, OPENING_NOTICE, RENAME } from "./scenario"

interface MdxNode {
  readonly name?: string | null
  readonly children?: readonly MdxNode[]
}

const webRoot = resolve(webContentRoot(), "..")
const { packages, ...recorded } = capture
const { asOneFile, byHand, drift, commented, rename } = recorded

describe("this workspace", () => {
  beforeEach(() => {
    vi.stubEnv("OPENAI_API_KEY", undefined)
    vi.stubEnv("OPENAI_BASE_URL", undefined)
  })
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it("still does what was recorded", async () => {
    expect(await observe(testing, webRoot)).toEqual(recorded)
  }, 180_000)
})

describe("one tool", () => {
  it("sent the same definition and returned the same result, both ways", () => {
    expect(byHand.tools).toEqual(asOneFile.tools)
    expect(asOneFile.tools).toHaveLength(1)
    expect(byHand.result).toBe(asOneFile.result)
    expect([byHand.typecheck.exitCode, asOneFile.typecheck.exitCode]).toEqual([0, 0])
    expect(JSON.parse(ONE_TOOL.sent.definition)).toEqual(asOneFile.tools[0]?.function)
  })

  it("shows every file it ran, as many as each label says", () => {
    expect(ONE_TOOL.before.files.map(({ file }) => file)).toEqual([
      "src/tools/greet.ts",
      "src/schemas/greet.ts",
      "src/tools/index.ts",
    ])
    expect(ONE_TOOL.after.files.map(({ file }) => file)).toEqual(["src/app/hello/tools/greet.ts"])
    expect([ONE_TOOL.before.label, ONE_TOOL.after.label]).toEqual([
      "Wired by hand: three files",
      "In B4.run: one file",
    ])
  })
})

describe("the rename", () => {
  const notice = (id: string) => NOTICES.find((entry) => entry.id === id)
  const values = (id: string) => notice(id)?.fields.map(({ value }) => value)

  it("is one edit to the tool file", () => {
    expect(RENAME.fields.map(({ value }) => value)).toEqual([
      "src/app/hello/tools/greet.ts",
      "export default async (input: { readonly name: string }) => {",
      "export default async (input: { readonly fullName: string }) => {",
    ])
  })

  it("opens on the type check's own error", () => {
    expect(OPENING_NOTICE).toBe("types")
    expect(rename.before.typecheck.exitCode).toBe(0)
    expect(rename.staleTest.exitCode).toBe(1)
    expect(values("types")).toEqual([
      'expect(await greet({ name: "Ada" })).toEqual({ message: "Hello, Ada!" })',
      "src/app/hello/greet.test.ts(5,24): error TS2353: Object literal may only specify known properties, and 'name' does not exist in type '{ readonly fullName: string; }'.",
    ])
  })

  it("changes the schema in the next request", () => {
    expect(values("model")).toEqual([
      '{"properties":{"name":{"type":"string"}},"required":["name"]}',
      '{"properties":{"fullName":{"type":"string"}},"required":["fullName"]}',
    ])
  })

  it("leaves the prompt behind, with every check passing", () => {
    expect(rename.after.systemPrompt).toBe(rename.before.systemPrompt)
    expect(rename.after.systemPrompt).toContain("`name`")
    expect(rename.stalePrompt.typecheck).toEqual({ exitCode: 0, output: "" })
    expect(rename.stalePrompt.check.exitCode).toBe(0)
    expect(values("prompt")).toEqual([
      rename.after.systemPrompt,
      "No errors (exit code 0)",
      rename.stalePrompt.check.output,
    ])
  })
})

describe("the post", () => {
  const post = readFileSync(join(webContentRoot(), "blog/2026-05-12-why-we-built-b4.mdx"), "utf8")

  it.each(["OneTool", "RenameInput"])("uses %s once, inside a Figure", async (name) => {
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
    ["src/app/hello/index.ts", rename.entry],
    [rename.testFile, rename.test],
  ])("shows %s exactly as it ran", (file, code) => {
    expect(post).toContain(`\`\`\`ts title="${file}"\n${code}\`\`\``)
  })

  it("names the version that was recorded", () => {
    expect(packages["@b4run/cli"]).toBe(packages["@b4run/sdk"])
    expect(post).toContain(`**B4.run ${packages["@b4run/cli"]}**`)
  })

  it("is right about the hand-wired rename", () => {
    // Renamed in the function only: it compiles, and the tool gets no name.
    expect(drift.typecheck).toEqual({ exitCode: 0, output: "" })
    expect(JSON.parse(drift.result)).toEqual({ message: "Hello, undefined!" })
    expect(post).toContain('"Hello, undefined!"')
    expect(post).toContain(`\`langchain\` ${packages.langchain}`)
    // With the function inline, its input comes from the schema.
    expect(drift.inlineTypecheck.exitCode).toBe(1)
    expect(drift.inlineTypecheck.output).toContain("Property 'fullName' does not exist")
  })

  it("is right that the renamed tool also fails its test", () => {
    expect(rename.before.tests).toEqual([{ title: "greets by name", status: "passed" }])
    expect(rename.staleTest.tests.map(({ status }) => status)).toEqual(["failed"])
    expect(rename.staleTest.tests[0]?.error).toContain("Hello, undefined!")
  })

  it("is right about scenario tests and a model that follows the old prompt", () => {
    expect(rename.staleScenario.exitCode).toBe(1)
    expect(rename.staleScenario.output).toContain("run.test.ts")
    const { followed } = rename.stalePrompt
    expect(followed.isError).toBe(true)
    const message = "Received tool input did not match expected schema"
    expect(followed.result).toContain(message)
    expect(post).toContain(message)
  })

  it("is right about what the schema leaves out", () => {
    // Typegen read the field's comment into tools.json.
    expect(commented.extracted.name.description).toContain("The name to greet.")
    // The field's comment and its rule were not sent, and a one-letter name was accepted.
    expect(commented.tools[0]?.function.parameters.properties).toEqual({ name: { type: "string" } })
    expect(commented.isError).toBe(false)
  })
})
