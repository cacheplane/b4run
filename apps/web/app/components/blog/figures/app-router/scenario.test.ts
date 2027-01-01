import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { join, resolve } from "node:path"
import * as testing from "@b4run/testing"
import { compile } from "@mdx-js/mdx"
import matter from "gray-matter"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { webContentRoot } from "../../../../../lib/content-root"
import capture from "./capture.json"
import { shownIn } from "./derive"
import { CHILD_ALLOWS, observe, STAGES } from "./observe"
import { DELEGATION, FOLDER_STAGES } from "./scenario"
import shown from "./shown.json"

interface MdxNode {
  readonly name?: string | null
  readonly children?: readonly MdxNode[]
}

const webRoot = resolve(webContentRoot(), "..")
const { version, files, ...observed } = capture

const promptOf = (
  request: { messages: readonly { role: string; content: string }[] } | undefined,
) => request?.messages.find(({ role }) => role === "developer")?.content ?? ""
const toolsOf = (request: { tools: readonly { name: string }[] } | undefined) =>
  request?.tools.map(({ name }) => name)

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

  it("still sends the model what was recorded", async () => {
    const replay = await observe(testing, () => {
      // Inside the web app's node_modules, so the route finds the workspace packages.
      const app = mkdtempSync(join(webRoot, "node_modules/.b4-blog-app-router-"))
      apps.push(app)
      return app
    })
    expect(replay).toEqual(observed)
  }, 120_000)
})

describe("the recording", () => {
  it("was made from the files the post shows", () => {
    expect(files).toEqual(STAGES)
  })

  it("is what the figures read", () => {
    expect(shown).toEqual(shownIn(capture))
  })

  it("only ever adds to the request", () => {
    // `shownIn` keeps what each stage added, and throws when one took something away.
    const dropped = [capture.stages[2], capture.stages[0]]
    expect(() => shownIn({ ...capture, stages: dropped } as typeof capture)).toThrow(
      "index changed what came before it",
    )
  })
})

describe("the folder, one file at a time", () => {
  it("adds one tool a step, and a prompt section from the plan on", () => {
    expect(
      FOLDER_STAGES.map(({ title, summary }, index) => [
        title,
        shown.stages[index]?.tools.map(({ name }) => name).join(),
        shown.stages[index]?.prompt.split("\n")[0],
        summary,
      ]),
    ).toEqual([
      [
        "index.ts",
        "",
        "You help customers with their orders. Keep your answers short.",
        "A model and a prompt, and no tools",
      ],
      ["tools/lookupOrder.ts", "lookupOrder", "", "Adds one tool, and the prompt stays the same"],
      ["plan.md", "writeTodos", "# Planning", "Adds one tool and one prompt section"],
      [
        "skills/refund-policy/SKILL.md",
        "readSkill",
        "# Skills",
        "Adds one tool and one prompt section",
      ],
      ["subagents/research/", "task", "# Subagents", "Adds one tool and one prompt section"],
    ])
    for (const { prompt } of shown.stages.slice(1))
      expect(prompt.match(/^# /gm) ?? []).toHaveLength(prompt ? 1 : 0)
  })

  it("shows every file and part so far, and marks only the new ones", () => {
    const last = FOLDER_STAGES.at(-1)
    expect(last?.files.filter(({ added }) => added).map(({ path }) => path)).toEqual([
      "subagents/research/index.ts",
      "subagents/research/tools/searchDocs.ts",
    ])
    expect(last?.files[0]).toEqual({ path: "index.ts", added: false })
    expect(last?.tools.map(({ name }) => name)).toEqual(toolsOf(capture.stages.at(-1)?.request))
    expect(last?.prompt.map(({ name, text }) => [name, text !== undefined])).toEqual([
      ["From index.ts", false],
      ["Planning", false],
      ["Skills", false],
      ["Subagents", true],
    ])
  })
})

describe("one delegation", () => {
  const [parent, child, childAgain, parentAgain] = capture.delegated.requests

  it("shows each agent's first request", () => {
    expect(DELEGATION.parent).toEqual([
      {
        label: "System prompt",
        value: "You help customers with their orders. Keep your answers short.",
        note: "Then the sections Planning, Skills, Subagents",
      },
      { label: "Message", value: capture.question, note: "Written by the customer" },
      { label: "Tools", value: toolsOf(parent)?.join(", ") },
    ])
    expect(DELEGATION.child).toEqual([
      { label: "System prompt", value: promptOf(child), note: "No other sections" },
      { label: "Message", value: capture.task, note: "Written by the parent's model" },
      { label: "Tools", value: "searchDocs" },
    ])
  })

  it("gives the child nothing of the parent's, and the parent only the child's reply", () => {
    expect(child?.messages.map(({ role }) => role)).toEqual(["developer", "user"])
    expect(JSON.stringify([child, childAgain])).not.toContain(capture.question)
    expect(toolsOf(child)?.filter((name) => toolsOf(parent)?.includes(name))).toEqual([])
    expect(parentAgain?.messages.at(-1)).toEqual({ role: "tool", content: DELEGATION.returned })
    expect(JSON.stringify(parentAgain)).not.toContain("searchDocs")
  })
})

describe("the post", () => {
  const post = readFileSync(
    join(webContentRoot(), "blog/2026-05-19-app-router-for-ai-agents.mdx"),
    "utf8",
  )
  const contentOf = (path: string) =>
    STAGES.flatMap(({ adds }) => adds).find((file) => file.path === path)?.content ?? ""

  it.each(["FolderGrows", "RequestPair"])("uses %s once, inside a Figure", async (name) => {
    const parents: (string | null | undefined)[] = []
    const visit = (node: MdxNode) => {
      for (const next of node.children ?? []) {
        if (next.name === name) parents.push(node.name)
        visit(next)
      }
    }
    await compile(matter(post).content, {
      remarkPlugins: [() => (tree: unknown) => visit(tree as MdxNode)],
    })
    expect(parents).toEqual(["Figure"])
  })

  it.each([
    ["ts", "index.ts"],
    ["ts", "tools/lookupOrder.ts"],
    ["md", "plan.md"],
    ["md", "skills/refund-policy/SKILL.md"],
    ["ts", "subagents/research/index.ts"],
  ])("shows the %s file %s exactly as it ran", (language, path) => {
    expect(post).toContain(
      `\`\`\`${language} title="src/app/support/${path}"\n${contentOf(path)}\`\`\``,
    )
  })

  it("names the recorded version and the prompt's real size", () => {
    expect(post).toContain(`**B4.run ${version}**`)
    const sizes = capture.stages.map(({ request }) => promptOf(request).length)
    expect(post).toContain(`from ${sizes[0]} characters to ${sizes.at(-1)}`)
  })

  it("is right about the plan and the skill in use", () => {
    const [before, planned, loaded] = capture.used.requests
    expect(promptOf(before)).toContain("- [pending] Look up the order")
    expect(promptOf(planned)).toContain("- [completed] Look up the order")
    expect(promptOf(planned)).not.toContain("Check which policy applies")
    // The skill's steps arrive only as the tool's result.
    expect(JSON.stringify(planned)).not.toContain("Ask for a photo")
    expect(loaded?.messages.at(-1)?.content).toContain("Ask for a photo")
  })

  it("is right that the tool's input type became its schema", () => {
    const sent = capture.stages[1]?.request.tools[0]
    expect(sent?.name).toBe("lookupOrder")
    expect(sent?.input).toEqual({ orderId: { type: "string" } })
  })

  it("is right that a second skill adds only its line", () => {
    const full = capture.stages.at(-1)?.request
    expect(toolsOf(capture.secondSkill)).toEqual(toolsOf(full))
    const before = promptOf(full).split("\n")
    const after = promptOf(capture.secondSkill).split("\n")
    expect(after.filter((line) => !before.includes(line))).toEqual([
      "- **shipping** — Use for late and lost parcels.",
    ])
    expect(after).toHaveLength(before.length + 1)
  })

  it("is right that a prompt is sent as written", () => {
    const [first, second] = capture.tenant
    expect(promptOf(first)).toBe("You help customers of {tenant} with their orders.")
    // The runtime did have the tenant: the constraint read it in the same run.
    expect(second?.messages.at(-1)?.content).toContain("The tenant is acme.")
  })

  it("is right about what a subagent's folder adds", () => {
    const { planAndSkill, planAndSkillAllowed, sharedTool } = capture.child
    expect(toolsOf(planAndSkill)).toEqual(["searchDocs"])
    // It sees the plan, read-only, and nothing about the skill.
    expect(promptOf(planAndSkill)).toContain("- [pending] Look up the order")
    expect(promptOf(planAndSkill)).not.toContain("writeTodos")
    expect(promptOf(planAndSkill)).not.toContain("refund-policy")
    expect(post).toContain(CHILD_ALLOWS)
    expect(toolsOf(planAndSkillAllowed)).toEqual(["searchDocs", "writeTodos", "readSkill"])
    expect(promptOf(planAndSkillAllowed)).toContain("# Planning")
    expect(promptOf(planAndSkillAllowed)).toContain("# Skills")
    expect(toolsOf(sharedTool)).toContain("today")
  })
})
