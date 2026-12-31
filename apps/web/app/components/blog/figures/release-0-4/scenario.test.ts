import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import * as testing from "@b4run/testing"
import { compile } from "@mdx-js/mdx"
import matter from "gray-matter"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { webContentRoot } from "../../../../../lib/content-root"
import capture from "./capture.json"
import { observe } from "./observe"
import { CHANGES, OPENING_CHANGE, OPENING_STEP, RUN_STEPS } from "./scenario"

interface MdxNode {
  readonly name?: string | null
  readonly children?: readonly MdxNode[]
}

const webRoot = resolve(webContentRoot(), "..")
const template = resolve(webRoot, "../../packages/devkit/templates/app-basic")

describe("the recording", () => {
  it("is of one published release", () => {
    expect(capture.packages).toEqual({
      "@b4run/cli": "0.15.19",
      "@b4run/langchain": "0.15.19",
      "@b4run/sdk": "0.15.19",
      "@b4run/testing": "0.15.19",
    })
  })

  it("ran both tests, unchanged and after each change", () => {
    const outcomes = Object.entries(capture.runs).map(([id, { tests }]) => [
      id,
      ...tests.map(({ title, status }) => `${title}: ${status}`),
    ])
    expect(outcomes).toEqual([
      ["none", "greets by name: passed", "greets with the tool: passed"],
      ["tool", "greets by name: passed", "greets with the tool: failed"],
      ["prompt", "greets by name: passed", "greets with the tool: passed"],
      ["model", "greets by name: passed", "greets with the tool: passed"],
    ])
  })
})

describe("this workspace", () => {
  let app: string
  beforeEach(() => {
    // Inside the web app's node_modules, so the starter's imports find the workspace packages.
    app = mkdtempSync(join(webRoot, "node_modules/.b4-blog-0-4-"))
    vi.stubEnv("OPENAI_API_KEY", undefined)
    vi.stubEnv("OPENAI_BASE_URL", undefined)
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    rmSync(app, { recursive: true, force: true })
  })

  it("still generates the test the post shows", () => {
    expect(readFileSync(join(template, "test/agent.test.ts.template"), "utf8")).toBe(
      capture.starterTest,
    )
  })

  it.each(Object.entries(capture.runs))(
    "still runs the starter as recorded: %s",
    async (_id, recorded) => {
      cpSync(join(template, "src"), join(app, "src"), { recursive: true })
      cpSync(join(template, "b4.config.ts"), join(app, "b4.config.ts"))
      writeFileSync(join(app, "package.json"), JSON.stringify({ private: true, type: "module" }))
      if ("change" in recorded) {
        const file = join(app, recorded.change.file)
        const source = readFileSync(file, "utf8")
        expect(source).toContain(recorded.change.from)
        writeFileSync(
          file,
          source.replace(recorded.change.from, () => recorded.change.to),
        )
      }
      expect(await observe(testing, app)).toEqual(recorded.observed)
    },
    60_000,
  )
})

describe("one test run", () => {
  it("scripts the model's two answers and nothing the app does", () => {
    expect(RUN_STEPS.map(({ title, kind }) => [title, kind])).toEqual([
      ["The test sends a message", "input"],
      ["The app asks the model", "real"],
      ["The mock answers with a tool call", "scripted"],
      ["The app runs the tool", "real"],
      ["The app asks the model again", "real"],
      ["The mock answers with text", "scripted"],
    ])
    expect(RUN_STEPS[OPENING_STEP]?.title).toBe("The app runs the tool")
  })

  it("shows the recorded values", () => {
    expect(RUN_STEPS.map(({ fields }) => fields.map(({ value }) => value))).toEqual([
      ["Greet Ada"],
      ["gpt-5.4-mini", "You are a friendly assistant. Use greet to greet people by name.", "greet"],
      ["greet", '{"name":"Ada"}'],
      ["greet", '{"message":"Hello, Ada!"}'],
      ["gpt-5.4-mini", '{"message":"Hello, Ada!"}'],
      ["I said hello to Ada.", "I said hello to Ada."],
    ])
  })
})

describe("the three changes", () => {
  it("each show their own recorded edit and outcomes, opening on the broken tool", () => {
    expect(OPENING_CHANGE).toBe("tool")
    expect(CHANGES.map(({ id }) => id)).toEqual(["tool", "prompt", "model"])
    for (const { id, change, tests } of CHANGES) {
      expect({ change, tests }).toEqual({
        change: capture.runs[id].change,
        tests: capture.runs[id].tests,
      })
    }
  })

  it("say what the recording shows", () => {
    const { prompt, model } = capture.runs
    // The starter's test scripts one reply and no tool call.
    expect(capture.starterTest).not.toContain("callsTool")
    // The reworded prompt was sent, does not name the tool, and the tool was still called.
    expect(prompt.observed.exchanges[0]?.request.messages[0]?.content).toBe(
      "You are a friendly assistant. Keep every answer short.",
    )
    expect(prompt.observed.toolCalls).toEqual([{ name: "greet", args: { name: "Ada" } }])
    // The new model was asked for, and the mock gave the scripted answers for it.
    expect(model.observed.exchanges.map(({ answer }) => answer)).toEqual(
      capture.runs.none.observed.exchanges.map(({ answer }) => answer),
    )
    expect(CHANGES[2].verdict).toContain(`The mock answered for ${model.change.to}`)
    expect(model.observed.exchanges.map(({ request }) => request.model)).toEqual([
      "gpt-5.5",
      "gpt-5.5",
    ])
  })
})

describe("the post", () => {
  const post = readFileSync(join(webContentRoot(), "blog/2026-06-02-b4-0-4-release.mdx"), "utf8")

  it.each(["ScriptedRun", "WouldTestNotice"])("uses %s once, inside a Figure", async (name) => {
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
    ["the starter's test", capture.starterTest],
    ["the added test", capture.toolTest],
  ])("shows %s exactly as it ran", (_name, code) => {
    expect(post).toContain(`\`\`\`ts title="test/agent.test.ts"\n${code}\`\`\``)
  })

  it.each(["I said hello to Ada.", "Hello, Ada!", capture.packages["@b4run/testing"]])(
    "says %s",
    (words) => {
      expect(post).toContain(words)
    },
  )
})
