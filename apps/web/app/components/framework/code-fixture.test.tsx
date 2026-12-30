// @vitest-environment jsdom
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { act } from "react"
import { createRoot } from "react-dom/client"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, describe, expect, it, vi } from "vitest"
import { webContentRoot } from "../../../lib/content-root"
import { track } from "../../lib/analytics/client"
import { CodeFixture } from "./CodeFixture"
import { BUILD_FILES, ROUTE_FILES } from "./file-lists"
import { FIXTURE_IDS, type FixtureId, fixture } from "./fixtures"

vi.mock("../../lib/analytics/client", async (original) => ({
  ...(await original<typeof import("../../lib/analytics/client")>()),
  track: vi.fn(),
}))

const docs = (page: string) => readFileSync(join(webContentRoot(), "docs", page), "utf8")

const roots: ReturnType<typeof createRoot>[] = []
afterEach(async () => {
  for (const root of roots) await act(async () => root.unmount())
  roots.length = 0
  document.body.innerHTML = ""
  window.history.replaceState(null, "", "/")
  vi.mocked(track).mockClear()
})

async function render(id: FixtureId, writeText: (text: string) => Promise<void>) {
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } })
  const container = document.createElement("div")
  document.body.append(container)
  const root = createRoot(container)
  roots.push(root)
  const panel = await CodeFixture({ id })
  await act(async () => root.render(panel))
  return {
    copy: () => act(async () => container.querySelector<HTMLElement>("[data-code-copy]")?.click()),
    status: () => container.querySelector('[role="status"]')?.textContent,
  }
}

describe("fixtures", () => {
  it.each(FIXTURE_IDS)("%s has a title and clean source", (id) => {
    const { title, source } = fixture(id)
    expect(title).not.toBe("")
    expect(source.trim()).not.toBe("")
    expect(source).not.toContain("\u2014")
    for (const model of source.match(/\b(?:gpt|claude|gemini)-[\w.-]+/g) ?? []) {
      expect(model).toBe("gpt-5.4-mini")
    }
  })

  it("approves every call in the long form, on the plain agent", () => {
    const line = '  tools: {\n    approve: [{ tool: "refundOrder", allowAlways: false }],\n  },\n'
    expect(fixture("approval").source).toContain(line)
    expect(fixture("approval").source.replace(line, "")).toBe(fixture("agent").source)
  })

  it("copies the quick start from Getting Started", () => {
    const page = docs("getting-started.mdx")
    expect(page).toContain(fixture("qs-create").source)
    expect(page).toContain(fixture("qs-tool").source)
    for (const line of fixture("qs-run").source.split("\n")) expect(page).toContain(line)
  })

  it("fit a 1024px page, but for the quick start's tool, which wraps", () => {
    // 66 characters of 13px mono in the capability cards' code column.
    for (const id of FIXTURE_IDS.filter((id) => id !== "qs-tool"))
      for (const line of fixture(id).source.split("\n"))
        expect(line.length, `${id}: ${line}`).toBeLessThanOrEqual(65)
  })

  it("lists every file of the support-bot route", () => {
    const root = join(
      webContentRoot(),
      "../app/components/framework/fixtures/support-bot",
      ROUTE_FILES.root,
    )
    const files = readdirSync(root, { recursive: true, encoding: "utf8" })
      .map((file) => join(root, file))
      .filter((file) => statSync(file).isFile())
      .map((file) => relative(root, file))
    expect(ROUTE_FILES.files.map(({ path }) => path)).toEqual(files.sort())
  })

  it("lists build files that the build writes and the guides name", () => {
    const target = (name: string) =>
      readFileSync(
        join(webContentRoot(), `../../../packages/cli/src/lib/build/targets/${name}.ts`),
        "utf8",
      )
    const node = target("node")
    const langsmith = target("langsmith")
    const paths = (note: string) =>
      BUILD_FILES.files.filter((file) => file.note === note).map(({ path }) => path)
    expect(paths("Node")).toEqual([
      "Dockerfile",
      ".b4/build/server.mjs",
      ".b4/build/modules.mjs",
      ".b4/build/workspace.json",
    ])
    for (const path of paths("Node")) {
      expect(node).toContain(`"${path.replace(".b4/build/", "")}"`)
      // The guide leaves out workspace.json, which the server reads for its workspace.
      if (!path.endsWith("workspace.json"))
        expect(docs("deployment/node.mdx")).toContain(`\`${path}\``)
    }
    // One entry per route, named for it.
    expect(paths("LangSmith")).toEqual([".b4/build/langgraph.json", ".b4/build/support-bot.ts"])
    expect(docs("deployment/langsmith.mdx")).toContain(
      "`.b4/build/langgraph.json` and one `.b4/build/<route-slug>.ts` entry per discovered route",
    )
    expect(langsmith).toContain('"langgraph.json"')
    expect(BUILD_FILES.files).toHaveLength(6)
  })

  it("lists only documented endpoints", () => {
    const protocol = docs("dev-server/agent-protocol.mdx")
    const requests = fixture("protocol").source.match(/^[A-Z]+ \/.*$/gm)
    expect(requests).toEqual([
      "POST /threads",
      "POST /runs/stream",
      `POST /agui/${encodeURIComponent("/support-bot#agent")}`,
    ])
    expect(protocol).toContain("`POST /threads`")
    expect(protocol).toContain("`POST /runs/stream`")
    expect(docs("ag-ui.mdx")).toContain("POST /agui/{routeId}")
  })
})

describe("CodeFixture", () => {
  it.each(FIXTURE_IDS)("%s is complete in the server's HTML", async (id) => {
    const { title, source } = fixture(id)
    const page = document.createElement("div")
    page.innerHTML = renderToStaticMarkup(await CodeFixture({ id }))
    expect(page.querySelector("[data-code-header]")?.textContent).toContain(title)
    expect(page.querySelector('button[aria-label="Copy code"]')).not.toBeNull()
    const text = page.querySelector("pre")?.textContent ?? ""
    expect(text.replace(/^ $/gm, "")).toBe(source)
    expect(page.querySelector("section")?.getAttribute("aria-label")).toBe(title)
  })

  it("highlights the lines asked for and takes a label", async () => {
    const page = document.createElement("div")
    page.innerHTML = renderToStaticMarkup(
      await CodeFixture({ id: "approval", lines: [7], label: "The approval line" }),
    )
    const marked = [...page.querySelectorAll("[data-highlighted-line]")]
    expect(marked.map((line) => line.textContent)).toEqual([
      expect.stringContaining("allowAlways: false"),
    ])
    expect(page.querySelector("section")?.getAttribute("aria-label")).toBe("The approval line")
    await expect(CodeFixture({ id: "approval", lines: [99] })).rejects.toThrow("no line 99")
  })

  it("colours every request in the HTTP listing alike", async () => {
    const page = document.createElement("div")
    page.innerHTML = renderToStaticMarkup(await CodeFixture({ id: "protocol" }))
    const verbs = [...page.querySelectorAll("[data-line] > span")].filter(
      (token) => token.textContent === "POST",
    )
    expect(verbs).toHaveLength(3)
    expect(new Set(verbs.map((verb) => verb.className)).size).toBe(1)
  })

  it("copies the file, and the commands of a terminal block", async () => {
    const writeText = vi.fn(async (_text: string) => {})
    const tool = await render("tool", writeText)
    await tool.copy()
    expect(writeText).toHaveBeenLastCalledWith(fixture("tool").source)
    expect(tool.status()).toBe("Copied")
    const build = await render("build", writeText)
    await build.copy()
    expect(writeText).toHaveBeenLastCalledWith("npx b4 build")
    const create = await render("qs-create", writeText)
    await create.copy()
    expect(writeText).toHaveBeenLastCalledWith(fixture("qs-create").source)
  })

  it("says so when the clipboard is denied, and sends no event", async () => {
    window.history.replaceState(null, "", "/framework")
    const { copy, status } = await render("tool", async () => {
      throw new Error("denied")
    })
    await copy()
    expect(status()).toBe("Copy failed")
    expect(track).not.toHaveBeenCalled()
  })
})
