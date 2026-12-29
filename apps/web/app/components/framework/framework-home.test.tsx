// @vitest-environment jsdom
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { track } from "../../lib/analytics/client"
import { CTA_IDS } from "../../lib/analytics/events"
import { getAllPosts } from "../blog/post-index"
import { CapabilitySection } from "./CapabilitySection"
import { CodeFixture } from "./CodeFixture"
import { capabilities } from "./capabilities"
import { clipAvailable } from "./clips"
import { currentArticles, isCurrentArticle } from "./current-articles"
import { FrameworkHome } from "./FrameworkHome"
import { fixture } from "./fixtures"
import { questions } from "./question-list"
import { shotSize } from "./shots"

vi.mock("../../lib/analytics/client", () => ({ track: vi.fn() }))
vi.mock("next/navigation", () => ({ usePathname: () => "/framework" }))
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let page: HTMLElement
beforeAll(async () => {
  page = document.createElement("div")
  page.innerHTML = renderToStaticMarkup(await FrameworkHome())
})
let root: Root | undefined
afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  vi.mocked(track).mockClear()
})

const all = (selector: string, within: Element = page) => [...within.querySelectorAll(selector)]
const text = (element: Element | null | undefined) => element?.textContent?.trim() ?? ""
const sections = () => all("main > section")
const sectionNamed = (heading: string) => {
  const found = sections().find((section) => text(section.querySelector("h1, h2")) === heading)
  if (!found) throw new Error(`No section headed ${heading}`)
  return found
}
const HERO = "The TypeScript framework for production agents."

describe("the page", () => {
  it("runs from the headline to the way in", () => {
    expect(all("h1")).toHaveLength(1)
    expect(
      sections().map((s) => s.getAttribute("aria-label") ?? text(s.querySelector("h1, h2"))),
    ).toEqual([
      HERO,
      "What B4 works with",
      "Everything around the agent, in the folder.",
      "Running in five minutes.",
      "Where it sits.",
      "Read all of it.",
      "Before you adopt it.",
      "Notes from building it.",
      "Start with one folder.",
    ])
  })

  it("has at most one lime button in a section, and names every labelled region once", () => {
    const lime = sections().map((s) => all('[data-variant="accent"]', s).map(text))
    expect(lime.filter((labels) => labels.length)).toEqual([
      ["Get started"],
      ["Open the quickstart"],
      ["Get started"],
    ])
    const labels = all("section[data-code-frame]").map((s) => s.getAttribute("aria-label"))
    expect(new Set(labels).size).toBe(labels.length)
    const ids = all("[id]").map((element) => element.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const element of all("[aria-labelledby]"))
      expect(ids).toContain(element.getAttribute("aria-labelledby"))
  })

  it("reports every exit with a declared id", () => {
    const ids = all("[data-cta-id]").map((e) => e.getAttribute("data-cta-id"))
    for (const id of ids) expect(CTA_IDS as readonly (string | null)[]).toContain(id)
    for (const link of all("main a"))
      expect(link.getAttribute("data-cta-id"), link.outerHTML).toBeTruthy()
    expect(page.querySelector("main")?.getAttribute("data-signal-surface")).toBe("framework")
  })

  it("has no dashes or claims it can't keep", () => {
    const copy = text(page)
    expect(copy).not.toContain("\u2014")
    for (const claim of [
      /no telemetry/i,
      /paid tier/i,
      /survives? a crash/i,
      /any model/i,
      /denied by default/i,
    ])
      expect(copy).not.toMatch(claim)
  })
})

describe("the hero", () => {
  it("has the subtitle, the command, four links and the published version", () => {
    const hero = sectionNamed(HERO)
    const { version } = JSON.parse(
      readFileSync(resolve(__dirname, "../../../../../packages/sdk/package.json"), "utf8"),
    )
    expect(text(hero)).toContain(
      "An agent is a folder. B4 runs it on LangGraph.js and serves it over Agent Protocol and AG-UI.",
    )
    expect(text(hero.querySelector('[data-ui="copy-command"]'))).toContain(
      "npm create b4-app@latest my-agent",
    )
    expect(all("ul a", hero).map(text)).toEqual([
      "LangGraph",
      "Agent Protocol",
      "AG-UI",
      "LangSmith",
    ])
    expect(text(hero)).toContain(`Open source, MITv${version}`)
    expect(hero.querySelector('a[href="https://github.com/cacheplane/b4run"]')).not.toBeNull()
    expect(hero.querySelector('[role="img"], img')).not.toBeNull()
  })
})

describe("the capabilities", () => {
  it("each have a title, at most two sentences, their code and their docs", () => {
    const cards = all("article")
    expect(cards.map((card) => text(card.querySelector("h3")))).toEqual([
      "Files.",
      "Guarded.",
      "Durable.",
      "Open protocols.",
      "Visible.",
      "Tested.",
      "Shipped.",
    ])
    for (const [index, capability] of capabilities.entries()) {
      const card = cards[index]
      if (!card) throw new Error(capability.id)
      expect(capability.copy.match(/\.(?= [A-Z]|$)/g)?.length).toBeLessThanOrEqual(2)
      expect(text(card.querySelector("pre code"))).toContain(
        fixture(capability.code).source.split("\n")[0],
      )
      expect(
        all("a", card)
          .map((link) => link.getAttribute("href"))
          .filter((href) => href?.startsWith("/docs")),
      ).toEqual(capability.links.map(({ href }) => href))
    }
  })

  it("show a film only where one exists, and nothing in its place where none does", async () => {
    expect(
      capabilities.filter(({ id, film }) => clipAvailable(id) && !film).map(({ id }) => id),
      "a published film needs a description in capabilities.ts",
    ).toEqual([])
    const guarded = capabilities.find(({ id }) => id === "guarded")
    if (!guarded) throw new Error("no guarded capability")
    const code = await CodeFixture({ id: "approval" })
    const media = (filmReady: boolean) => {
      const card = document.createElement("div")
      card.innerHTML = renderToStaticMarkup(
        <CapabilitySection capability={guarded} code={code} filmReady={filmReady} />,
      )
      return card
    }
    expect(media(true).querySelector("video")).not.toBeNull()
    const without = media(false)
    expect(without.querySelector("video")).toBeNull()
    expect(without.querySelector("pre")).not.toBeNull()
  })

  it("show the app only in captures of what it does", () => {
    const captures = all("article figure")
    expect(captures.map((figure) => text(figure.querySelector("figcaption")))).toEqual([
      "Agent Workspace asking before refundOrder runs.",
      "Agent Workspace on a thread, over Agent Protocol.",
      "Agent Workspace listing the tools a run called.",
    ])
    for (const image of all("article figure img")) expect(image.getAttribute("alt")).toBeTruthy()
  })

  it("size each capture from its file, and never past the window it shows", () => {
    const shots = capabilities.flatMap(({ shot }) => shot ?? [])
    expect(shots).toHaveLength(3)
    for (const [index, { file }] of shots.entries()) {
      const { width, height, natural } = shotSize(file)
      const png = readFileSync(resolve(__dirname, "../../../public/media/framework", file))
      expect([png.readUInt32BE(16), png.readUInt32BE(20)], file).toEqual([width, height])
      const figure = all("article figure")[index]
      const image = figure?.querySelector("img")
      expect([image?.getAttribute("width"), image?.getAttribute("height")]).toEqual([
        String(width),
        String(height),
      ])
      expect(figure?.getAttribute("style")).toBe(`max-width:${natural}px`)
    }
  })

  it("open on the app, or on the code where a film already shows the app", () => {
    const first = Object.fromEntries(
      capabilities
        .filter(({ shot }) => shot)
        .map(({ id }) => [
          id,
          page.querySelector(`input[name="${id}-view"][checked]`)?.getAttribute("value"),
        ]),
    )
    expect(first).toEqual({ guarded: "code", protocols: "shot", visible: "shot" })
  })
})

describe("the rest", () => {
  it("starts in three steps and leaves by three doors", () => {
    const start = sectionNamed("Running in five minutes.")
    expect(all("ol > li", start)).toHaveLength(3)
    expect(all("ol > li pre", start)).toHaveLength(3)
    const doors = start.querySelector("ol")?.nextElementSibling
    expect(all("a, button", doors as Element).map(text)).toEqual([
      "Open the quickstart",
      "Copy a prompt for your coding agent",
      "Bring your LangGraph graph",
    ])
  })

  it("says where B4 sits", () => {
    expect(all("ol > li h3", sectionNamed("Where it sits.")).map(text)).toEqual([
      "Your clients",
      "Agent Protocol and AG-UI",
      "B4",
      "LangGraph.js and the model",
    ])
  })

  it("answers four questions in three sentences each, and owns up to pre-1.0", () => {
    expect(all("details")).toHaveLength(4)
    for (const { answer } of questions)
      expect(answer.match(/\.(?= [A-Z]|$)/g)?.length).toBeLessThanOrEqual(3)
    expect(questions.find(({ question }) => /production/.test(question))?.answer).toContain(
      "pre-1.0",
    )
  })
})

describe("the articles", () => {
  it("skip a post that mentions what B4 no longer has", () => {
    for (const stale of [
      "the weather subagent reads the METAR",
      "a `weather` subagent",
      'dispatches task({ subagent: "weather" })',
      "subagents/weather/index.ts",
      "the weather and performance subagents",
      "model: gpt-5-mini",
      "send hashbrown.responseSchema",
    ])
      expect(isCurrentArticle(stale), stale).toBe(false)
    for (const fine of [
      "a weather tool",
      "a performance subagent",
      "gpt-5.4-mini",
      "gpt-5-mini is retired",
    ])
      expect(isCurrentArticle(fine), fine).toBe(true)
  })

  it("are the three newest current posts", () => {
    const expected = currentArticles(getAllPosts(), 3)
    expect(expected).toHaveLength(3)
    expect(
      all("h3 a", sectionNamed("Notes from building it.")).map((a) => a.getAttribute("href")),
    ).toEqual(expected.map(({ slug }) => `/blog/${slug}`))
    const [first, second, third, fourth] = getAllPosts()
    if (!first || !second || !third || !fourth) throw new Error("needs four posts")
    const read = (post: { slug: string }) => (post.slug === first.slug ? "gpt-5-mini" : "fine")
    expect(currentArticles([first, second, third, fourth], 2, read)).toEqual([second, third])
  })
})

describe("copying the install command from the quick start", () => {
  const press = async (writeText: () => Promise<void>) => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } })
    const container = document.createElement("div")
    document.body.replaceChildren(container)
    root = createRoot(container)
    const panel = await CodeFixture({ id: "qs-create" })
    await act(async () => root?.render(panel))
    await act(async () => container.querySelector<HTMLElement>("[data-code-copy]")?.click())
    return container
  }

  it("is reported as an install signal from this page", async () => {
    await press(async () => {})
    expect(vi.mocked(track).mock.calls).toEqual([
      ["site:install_command_copy_click", { surface: "framework" }],
      ["site:install_command_copied", { surface: "framework" }],
    ])
  })

  it("says so when the browser refuses, and reports no copy", async () => {
    const container = await press(async () => {
      throw new Error("denied")
    })
    expect(container.querySelector('[data-copy-status="error"]')).not.toBeNull()
    expect(vi.mocked(track).mock.calls).toEqual([
      ["site:install_command_copy_click", { surface: "framework" }],
    ])
  })
})
