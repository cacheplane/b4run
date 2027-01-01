import { readFileSync, realpathSync } from "node:fs"
import { mkdtemp, rm, symlink } from "node:fs/promises"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import type { ApproveEntry } from "@b4run/sdk"
import { compile } from "@mdx-js/mdx"
import matter from "gray-matter"
import { describe, expect, it } from "vitest"
import { webContentRoot } from "../../../../../lib/content-root"
import capture from "./capture.json"
import { observe } from "./observe"
import { FIXES, OPENING_FIX, OPENING_REVIEW, REVIEW_CASES, REVIEW_COPY, REVIEWED } from "./scenario"

interface MdxNode {
  readonly name?: string | null
  readonly children?: readonly MdxNode[]
}

const webRoot = resolve(webContentRoot(), "..")
const repoRoot = resolve(webRoot, "../..")
const server = join(repoRoot, "examples/code-fixer/server")
const inExample = (path: string) => readFileSync(join(server, path), "utf8")

describe("the example in this workspace", () => {
  it("still gives the recorded results", async () => {
    // The sample's two dependencies, from the copies this workspace already has.
    const fromWeb = createRequire(join(webRoot, "package.json"))
    const fromCli = createRequire(
      realpathSync(join(webRoot, "node_modules/@b4run/cli/package.json")),
    )
    const commander = dirname(fromCli.resolve("commander"))
    const wanted = JSON.parse(inExample("sample/project/package.json")).dependencies.commander
    expect(JSON.parse(readFileSync(join(commander, "package.json"), "utf8")).version).toBe(wanted)

    const modules = await mkdtemp(join(tmpdir(), "b4-blog-fixer-modules-"))
    try {
      await symlink(commander, join(modules, "commander"), "dir")
      await symlink(dirname(fromWeb.resolve("tsx/package.json")), join(modules, "tsx"), "dir")
      const { version: _version, ...recorded } = capture
      expect(await observe(server, modules)).toEqual(recorded)
    } finally {
      await rm(modules, { recursive: true, force: true })
    }
  }, 240_000)
})

describe("the four fixes", () => {
  it("open on the one that only looks right", () => {
    expect(OPENING_FIX).toBe("declared")
    const outcomes = FIXES.map(({ id, visible, independent }) => [
      id,
      ...[...visible, ...independent].map(({ passed }) => passed),
    ])
    expect(outcomes).toEqual([
      ["unchanged", false, false, true, false],
      ["declared", true, false, true, true],
      ["allowed", true, true, true, true],
      ["reference", true, true, true, true],
    ])
    expect(FIXES[1].independent[0]?.error).toBe("error: unknown option '--cap'")
  })

  it("show only the lines that changed", () => {
    expect(FIXES.map(({ lines }) => lines.length)).toEqual([0, 5, 1, 3])
    expect(FIXES[2].lines).toEqual(["+  .allowUnknownOption(true)"])
    for (const { id, lines } of FIXES) {
      for (const line of lines) expect(capture.fixes[id].diff).toContain(`\n${line}\n`)
    }
  })
})

describe("the four reviews", () => {
  it("open on the edited workspace, and refuse every change", () => {
    expect(OPENING_REVIEW).toBe("workspace")
    expect(REVIEW_CASES.map(({ id, error }) => [id, error])).toEqual([
      ["nothing", undefined],
      [
        "workspace",
        "Workspace changed after bundle c566b9bb7264 was verified: src/cli.ts differs. Run prepareReview again and request a new approval.",
      ],
      [
        "candidate",
        "Approved bundle c566b9bb7264 is not the latest verified for this workspace; c001d759219e is. Run prepareReview again and request a new approval.",
      ],
      ["test", "Immutable file changed: test/cli.test.ts"],
    ])
    expect(capture.review.nothing).toEqual({
      found: capture.review.reviewed,
    })
    expect(REVIEW_CASES.map(({ digest }) => digest === REVIEWED.digest)).toEqual([
      true,
      false,
      false,
      false,
    ])
  })

  it("say that no container ran", () => {
    expect(REVIEW_COPY.note).toContain("Every case stops before the container")
  })
})

describe("the post", () => {
  const source = readFileSync(
    join(webContentRoot(), "blog/2026-09-15-build-a-code-fixing-agent-you-can-read.mdx"),
    "utf8",
  )
  const post = matter(source)

  it.each(["WhichFix", "ExactBytes"])("uses %s once, inside a Figure", async (name) => {
    const parents: (string | null | undefined)[] = []
    const visit = (node: MdxNode) => {
      for (const child of node.children ?? []) {
        if (child.name === name) parents.push(node.name)
        visit(child)
      }
    }
    await compile(post.content, {
      remarkPlugins: [() => (tree: unknown) => visit(tree as MdxNode)],
    })
    expect(parents).toEqual(["Figure"])
  })

  it("shows the example's own code", () => {
    const fence = (title: string) =>
      post.content.split(`\`\`\`ts title="${title}"\n`)[1]?.split("```")[0] ?? ""
    const prepare = "src/app/fix/tools/prepareReview.ts"
    const exporting = "src/app/fix/tools/exportForReview.ts"
    expect(fence(prepare)).toBe(inExample(prepare))
    const excerpt = fence(exporting).trimEnd()
    expect(excerpt).not.toBe("")
    expect(inExample(exporting)).toContain(excerpt.replace(/^/gm, "  "))
    const approval = `tools: { approve: [{ tool: "exportForReview", allowAlways: false }] },`
    expect(post.content).toContain(`\n${approval}\n`)
    expect(inExample("src/app/fix/index.ts")).toContain(approval)
  })

  it("quotes what was recorded", () => {
    const { allowed, reference, unchanged } = capture.fixes
    expect(post.content).toContain(`\`${unchanged.visible[0]?.error}\``)
    expect(post.content).toContain(`src/cli.ts ${allowed.untested.command}\n`)
    expect(JSON.parse(allowed.untested.output)).toEqual({
      action: "consolidate",
      dryRun: true,
      cwd: "/workspace/app",
    })
    expect(reference.untested.status).toBe(1)
    expect(post.content).toContain(`\`${reference.untested.output.replace("Error: ", "")}\``)
    expect(post.content).toContain(`\`${capture.review.request}\``)
    expect(post.content).toContain("names a digest that was never recorded, the request says so")
    expect(capture.review.workspace.unrecordedRequest).toBe(
      "Export a fix that has no verification record (decline this)",
    )
    expect(capture.review.workspace.unrecordedError).toContain("No verified bundle has digest")
    expect(post.content).toContain(`**B4.run ${capture.version}**`)
  })

  it("counts the live attempts as the log does", () => {
    const log = readFileSync(
      join(repoRoot, "docs/superpowers/runbooks/2026-09-13-code-fixer-live-evaluations.md"),
      "utf8",
    )
    const batch = log.split("## Final configuration results")[1]?.split("\n## ")[0] ?? ""
    expect(batch).toContain("Model: `gpt-5`")
    const second = batch.split("\n").filter((line) => line.startsWith("| nullable-inputs "))
    expect(
      second.map((line) =>
        line
          .split("|")
          .slice(3, 5)
          .map((cell) => cell.trim()),
      ),
    ).toEqual([
      ["Pass", "Fail"],
      ["Pass", "Fail"],
      ["Pass", "Pass"],
    ])
    expect(log.replace(/\s+/g, " ")).toContain(
      "`.allowUnknownOption(true)` to the `memory` command",
    )
  })

  it("describes the prompt's limits as the packages set them", () => {
    const from = (path: string) => readFileSync(join(repoRoot, "packages", path), "utf8")
    expect(from("core/src/capabilities/permission-gate.ts")).toContain(
      // biome-ignore lint/suspicious/noTemplateCurlyInString: source code, as text.
      "value.length > 500 ? `${value.slice(0, 500)}…` : value",
    )
    const call = JSON.stringify({ digest: capture.review.reviewed })
    expect(call.length).toBeLessThan(500)
    const entry = { tool: "exportForReview", allowAlways: false } as const satisfies ApproveEntry
    expect(post.content).toContain(
      `tools: { approve: [{ tool: "${entry.tool}", allowAlways: ${entry.allowAlways} }] },`,
    )
  })

  it("states the idea in 50 to 155 characters", () => {
    expect(post.data.description.length).toBeGreaterThanOrEqual(50)
    expect(post.data.description.length).toBeLessThanOrEqual(155)
  })
})
