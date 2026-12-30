// @vitest-environment jsdom

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import GithubSlugger from "github-slugger"
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { track } from "../../lib/analytics/client"
import { CTA_IDS } from "../../lib/analytics/events"
import { getAllPosts } from "../blog/post-index"
import { currentArticles } from "../framework/current-articles"
import { filmSource } from "../home/film-source"
import { FILM_LABEL } from "../home/HomeFilm"
import { stubMatchMedia } from "../homepage/motion/media-stub"
import { phoneShots } from "../phone/phone-shots"
import { AppCapabilityCard } from "./AppCapabilityCard"
import { AppHero } from "./AppHero"
import { AppLanding } from "./AppLanding"
import { AppQuickStart } from "./AppQuickStart"
import {
  type CapabilityId,
  capabilities,
  FIRST_REQUEST,
  HERO_FILM,
  HOMEBREW,
  questions,
  WORKS_WITH,
} from "./copy"
import { clipReady, shotFor } from "./media"

vi.mock("../../lib/analytics/client", () => ({ track: vi.fn() }))
vi.mock("next/navigation", () => ({ usePathname: () => "/" }))
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const web = resolve(__dirname, "../../..")
const doc = (path: string) =>
  readFileSync(resolve(web, `content${path === "/docs/app" ? `${path}/index` : path}.mdx`), "utf8")

let page: HTMLElement
beforeAll(() => {
  page = document.createElement("div")
  page.innerHTML = renderToStaticMarkup(<AppLanding />)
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
const LATEST_ZIP =
  "https://github.com/cacheplane/b4app/releases/latest/download/Agent-Workspace.zip"
const HERO = "One Mac app for all your agents."

describe("the page", () => {
  it("runs from the headline to the download", () => {
    expect(all("h1")).toHaveLength(1)
    expect(sections().map((s) => text(s.querySelector("h1, h2")))).toEqual([
      HERO,
      "What Agent Workspace works with",
      "Every agent, one window.",
      "Set up in four steps.",
      "An agent is a folder.",
      "Your Mac does the work.",
      "Know what goes where.",
      "Good to know.",
      "Notes from building it.",
      "Put your agents in one place.",
    ])
  })

  it("never skips a heading level", () => {
    const levels = all("h1, h2, h3, h4").map((h) => Number(h.tagName[1]))
    for (const [index, level] of levels.entries())
      expect(level - (levels[index - 1] ?? 0)).toBeLessThanOrEqual(1)
  })

  it("has at most one lime button in a section, and unique ids", () => {
    const lime = sections().map((s) => all('[data-variant="accent"]', s).map(text))
    expect(lime.filter((labels) => labels.length)).toEqual([
      ["Download for Mac"],
      ["Download for Mac"],
      ["Download for Mac"],
    ])
    for (const button of all('[data-variant="accent"]'))
      expect(button.getAttribute("href")).toBe(LATEST_ZIP)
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
    // Each id is one exit, but for the articles, which share theirs.
    const single = ids.filter((id) => id !== "app_article")
    expect(new Set(single).size).toBe(single.length)
    // And no declared id is left without its exit.
    for (const id of CTA_IDS.filter((name) => name.startsWith("app_"))) expect(ids).toContain(id)
    expect(page.querySelector("main")?.getAttribute("data-signal-surface")).toBe("app")
  })

  it("links to docs pages and sections that exist", () => {
    for (const link of all('main a[href^="/docs/app"]')) {
      const [path = "", hash] = (link.getAttribute("href") ?? "").split("#")
      const source = doc(path)
      if (hash === undefined) continue
      const slugger = new GithubSlugger()
      const headings = [...source.matchAll(/^#{1,6} (.+)$/gm)].map((m) => slugger.slug(m[1] ?? ""))
      expect(headings, link.outerHTML).toContain(hash)
    }
  })

  it("makes no claim the app cannot keep, and has no dashes", () => {
    const copy = text(page) + HERO_FILM + JSON.stringify(capabilities)
    expect(copy).not.toContain("\u2014")
    expect(copy).not.toMatch(
      /Mac App Store|TestFlight|end-to-end|open source|in the cloud|your team|everything stays|every version|every save|telemetry/i,
    )
  })

  it("writes about the iPhone app as it is: on the App Store, and never an agent's home", () => {
    expect(text(page)).not.toMatch(/coming soon/i)
    const phone = all("li").find((n) => /Your phone shows and answers/.test(text(n)))
    expect(text(phone)).toContain(
      "The iPhone app shows your threads and sends your answers to the Mac. It is on the App Store.",
    )
    expect(doc("/docs/app/iphone")).toContain("The agents still run on the Mac or their B4 server")
  })
})

describe("the hero", () => {
  const hero = (filmReady: boolean) => {
    const element = document.createElement("div")
    element.innerHTML = renderToStaticMarkup(<AppHero filmReady={filmReady} />)
    return element
  }

  it("says what the app is, where to get it and what it needs", () => {
    const element = hero(false)
    expect(text(element)).toContain(
      "Dropbox for agents. Follow Codex, Claude Code and your B4 agents in one window, and answer the ones waiting on you.",
    )
    expect(all("a", element).map((a) => a.getAttribute("href"))).toEqual([
      LATEST_ZIP,
      "/docs/app",
      "https://github.com/cacheplane/b4app",
    ])
    expect(text(element)).toContain("Free to download")
    expect(text(element)).toContain("Apple silicon, macOS 26 or later")
    expect(doc("/docs/app/install")).toContain("a Mac with Apple Silicon running macOS 26 or later")
  })

  it("has its film once there is one, and no gap for it before", () => {
    expect(hero(false).querySelector("video, img")).toBeNull()
    const film = hero(true)
    expect(film.querySelector("video")?.getAttribute("aria-label")).toBe(HERO_FILM)
    expect(film.querySelector("img")?.getAttribute("src")).toBe("/media/app/app-hero-wide.png")
    // The page shows whichever is true of the files.
    expect(sectionNamed(HERO).querySelector("video") !== null).toBe(clipReady("hero"))
  })
})

describe("the marks", () => {
  it("name the products, and draw only marks that have a file", () => {
    const band = sectionNamed("What Agent Workspace works with")
    expect(all("ul", band).map((list) => all("a", list).map(text))).toEqual([
      ["Codex", "Claude Code", "B4"],
      ["Passkey", "Apple"],
      ["Direct download", "Homebrew", "iPhone app"],
      ["LangSmith"],
    ])
    for (const { slug, nameOnly } of WORKS_WITH.flatMap(({ items }) => items))
      if (!nameOnly)
        expect(readFileSync(resolve(web, `public/logos/${slug}.svg`), "utf8")).toContain("<svg")
  })
})

describe("the capabilities", () => {
  const size = { width: 1480, height: 1200, natural: 740 }
  const card = (id: CapabilityId, filmReady: boolean, shot: boolean) => {
    const capability = capabilities.find((c) => c.id === id)
    if (!capability) throw new Error(id)
    const element = document.createElement("div")
    element.innerHTML = renderToStaticMarkup(
      <AppCapabilityCard
        capability={capability}
        filmReady={filmReady}
        shotSize={shot ? size : null}
      />,
    )
    const inputs = all("input", element) as HTMLInputElement[]
    return {
      element,
      choices: inputs.map((input) => text(input.closest("label"))),
      chosen: inputs.filter((i) => i.hasAttribute("checked")).map((i) => i.value),
    }
  }

  it("each have a title, at most two sentences and their docs", () => {
    expect(all("article h3").map(text)).toEqual([
      "Together.",
      "Attended.",
      "Readable.",
      "Organized.",
      "Saved.",
      "Previewed.",
      "Everywhere.",
    ])
    for (const { copy, link, film, shot, phone } of capabilities) {
      expect(copy.match(/\.(?= [A-Z]|$)/g)?.length).toBeLessThanOrEqual(2)
      expect(link.href).toMatch(/^\/docs\/app/)
      if (phone) continue
      expect(film?.length).toBeGreaterThan(80)
      expect(shot?.alt.length).toBeGreaterThan(40)
    }
  })

  it("offer the film, the app and a demo, in that order, and open on the first", () => {
    const full = card("attended", true, true)
    expect(full.choices).toEqual(["Film", "In the app", "Try it"])
    expect(full.chosen).toEqual(["film"])
    expect(full.element.querySelector("video")?.getAttribute("aria-label")).toBe(
      capabilities.find(({ id }) => id === "attended")?.film,
    )
    expect(full.element.querySelector("picture img")?.getAttribute("src")).toBe(
      "/media/app/app-attended-wide.png",
    )
    const figure = full.element.querySelector("figure")
    // The figure fills the film's box, and the picture stops at the window's size.
    expect(figure?.hasAttribute("style")).toBe(false)
    expect(figure?.querySelector("img")?.style.maxWidth).toBe("740px")
    expect(figure?.querySelector("img")?.getAttribute("sizes")).toBe(
      "(max-width: 767px) 600px, 740px",
    )
    expect(figure?.querySelector("img")?.getAttribute("src")).toContain("shot-attended.png")
    expect(card("together", true, true).choices).toEqual(["Film", "In the app"])
  })

  it("fall back to the next view that exists", () => {
    const shot = card("saved", false, true)
    expect(shot.choices).toEqual(["In the app", "Try it"])
    expect(shot.chosen).toEqual(["shot"])
    expect(shot.element.querySelector("video")).toBeNull()
    // One view needs no switch, and no view leaves no empty box.
    const demo = card("saved", false, false)
    expect(demo.choices).toEqual([])
    expect(text(demo.element)).toContain("Project sync")
    expect(demo.element.querySelector('[data-action="replay"]')).not.toBeNull()
    expect(card("together", false, false).element.querySelector("article")?.children).toHaveLength(
      1,
    )
    expect(card("together", true, false).element.querySelector("fieldset")).toBeNull()
  })

  it("show on the page what is published, and nothing that is not", () => {
    for (const { id } of capabilities.filter(({ phone }) => !phone)) {
      const article = page.querySelector(`[aria-labelledby="capability-${id}"]`)
      expect(article?.querySelector("video") !== null, `${id} film`).toBe(clipReady(id))
      const shot = shotFor(id)
      expect(article?.querySelector("figure") !== null, `${id} capture`).toBe(shot !== null)
      if (!shot) continue
      const png = readFileSync(resolve(web, `public/media/app/shot-${id}.png`))
      expect([png.readUInt32BE(16), png.readUInt32BE(20)], id).toEqual([shot.width, shot.height])
    }
  })

  it("show the iPhone screenshots that are published, and only the words before", () => {
    const ids = ["threads", "thread", "approval"] as const
    expect(capabilities.find(({ id }) => id === "everywhere")?.phone).toEqual(ids)
    const article = page.querySelector('[aria-labelledby="capability-everywhere"]')
    expect(all("figure img", article as Element).map((i) => i.getAttribute("alt"))).toEqual(
      phoneShots(ids).map(({ alt }) => alt),
    )
    expect(article?.querySelector("fieldset")).toBeNull()
  })

  it("find a film only with all its files, and a capture only with its size", () => {
    const directory = mkdtempSync(join(tmpdir(), "app-media-"))
    try {
      expect(shotFor("saved", directory)).toBeNull()
      for (const file of ["wide.mp4", "tall.mp4", "wide.png"])
        writeFileSync(join(directory, `app-saved-${file}`), "")
      expect(clipReady("saved", directory)).toBe(false)
      writeFileSync(join(directory, "app-saved-tall.png"), "")
      expect(clipReady("saved", directory)).toBe(true)
      writeFileSync(join(directory, "shot-saved.png"), "")
      expect(shotFor("saved", directory)).toBeNull()
      writeFileSync(
        join(directory, "shots.json"),
        JSON.stringify({ shots: { "shot-saved.png": { width: 1480, height: 1200, scale: 2 } } }),
      )
      expect(shotFor("saved", directory)).toEqual(size)
      expect(shotFor("together", directory)).toBeNull()
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it("hide every view but the chosen one, the demo included", () => {
    const css = readFileSync(resolve(__dirname, "../framework/framework.module.css"), "utf8")
    expect(css).toContain(
      '.views:has([value="demo"]:checked) > [data-view]:not([data-view="demo"])',
    )
  })

  it("keep the request that can be answered as a group with real buttons and a status", () => {
    const { element } = card("attended", false, false)
    const group = element.querySelector("[role='group']")
    expect(group?.getAttribute("aria-label")).toContain("sample request")
    const buttons = all("button", group as Element) as HTMLButtonElement[]
    expect(buttons.map(text)).toEqual(["Allow once", "Deny", "Hide"])
    // Nothing answers before JavaScript runs, so nothing offers to.
    expect(buttons.every(({ disabled }) => disabled)).toBe(true)
    expect(all("[role='status']", element)).toHaveLength(1)
  })

  it("say what the docs say", () => {
    const work = doc("/docs/app/manage-work")
    expect(work).toContain("a title based on its first message")
    expect(work).toContain("Use the command palette to search conversation titles")
    const b4 = doc("/docs/app/b4-agents")
    expect(b4).toContain("**Restore…** to copy one into a new folder")
    expect(b4).toContain("If your hub's operator has granted previews for a project")
    expect(b4).toContain("Publishing stays manual")
  })
})

describe("the quick start", () => {
  it("has four steps, in the words of the docs", () => {
    const start = sectionNamed("Set up in four steps.")
    expect(all("ol > li > h3", start).map((h) => text(h).replace(/^\d/, ""))).toEqual([
      "Download the app",
      "Sign in",
      "Connect an agent",
      "Send a first request",
    ])
    expect(text(start.querySelector("pre"))).toBe(HOMEBREW)
    expect(doc("/docs/app/install")).toContain(`\`\`\`sh\n${HOMEBREW}\n\`\`\``)
    expect(text(start.querySelector("blockquote"))).toBe(FIRST_REQUEST)
    expect(doc("/docs/app/first-conversation")).toContain(`> ${FIRST_REQUEST}\n`)
  })

  it("copies the commands as an install signal from this page, and the request as it is", async () => {
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } })
    const container = document.createElement("div")
    document.body.replaceChildren(container)
    root = createRoot(container)
    await act(async () => root?.render(<AppQuickStart />))
    await act(async () => container.querySelector<HTMLElement>("[data-code-copy]")?.click())
    expect(writeText).toHaveBeenLastCalledWith(HOMEBREW)
    expect(vi.mocked(track).mock.calls).toEqual([
      ["site:install_command_copy_click", { surface: "app" }],
      ["site:install_command_copied", { surface: "app" }],
    ])
    await act(async () =>
      container.querySelector<HTMLElement>('[data-cta-id="app_copy_request"]')?.click(),
    )
    expect(writeText).toHaveBeenLastCalledWith(FIRST_REQUEST)
  })
})

describe("the commands on a phone", () => {
  it("wrap from the start, and the button still turns that off and on", async () => {
    const media = stubMatchMedia({ "(max-width: 47.999rem)": true })
    try {
      const container = document.createElement("div")
      document.body.replaceChildren(container)
      root = createRoot(container)
      await act(async () => root?.render(<AppQuickStart />))
      const wrapped = () =>
        container.querySelector("[data-code-body]")?.hasAttribute("data-wrapped")
      const button = () => container.querySelector<HTMLElement>("[data-code-wrap]")
      expect(wrapped()).toBe(true)
      expect(button()?.getAttribute("aria-pressed")).toBe("true")
      await act(async () => button()?.click())
      expect(wrapped()).toBe(false)
    } finally {
      media.restore()
    }
  })
})

describe("the rest", () => {
  it("plays the narrated film under Build your own, with its chapters and sound", () => {
    const section = sectionNamed("An agent is a folder.")
    const film = section.querySelector("[role='group'][aria-label='Film']")
    expect(film?.querySelector("h1, h2, h3")).toBeNull()
    expect(film?.querySelector("[role='img']")?.getAttribute("aria-label")).toBe(FILM_LABEL)
    const { chapters, cues, narrated } = filmSource()
    const names = all("button", film as Element).map((b) => b.getAttribute("aria-label") ?? text(b))
    expect(names).toEqual([
      ...(narrated ? ["Sound off · Turn on", "Play with sound"] : []),
      ...chapters.map(({ label }) => label),
      "Pause the film",
      "Subtitles",
      ...(narrated ? ["Sound"] : []),
    ])
    const lines = all("ol:last-child li", film as Element).map(text)
    expect(lines).toEqual(cues.map((cue) => cue.text))
    expect(lines.join(" ")).toContain("once the operator approves it")
    expect(section.querySelector('a[href="/framework"]')).not.toBeNull()
  })

  it("says where the work runs", () => {
    expect(all("ol > li h3", sectionNamed("Your Mac does the work.")).map(text)).toEqual([
      "Your Mac runs the agents",
      "The hub stores and relays",
      "Your phone shows and answers",
    ])
  })

  it("says what stays, what syncs and which account is which", () => {
    const yours = sectionNamed("Know what goes where.")
    expect(all("li h3", yours).map(text)).toEqual([
      "On your Mac.",
      "On the hub.",
      "In separate accounts.",
    ])
    expect(text(yours)).toContain("they can include file contents or command output")
    expect(doc("/docs/app/accounts-and-data")).toContain(
      "Conversation sync does not copy your project files",
    )
  })

  it("answers the five questions someone with Codex or Claude Code asks first", () => {
    expect(all("summary").map(text)).toEqual(questions.map(({ question }) => question))
    expect(questions[0]?.question).toBe("Which agents work with it?")
    expect(questions).toHaveLength(5)
    expect(doc("/docs/app/codex")).toContain(
      "do not expect your existing terminal conversations to be imported automatically",
    )
  })

  it("links the three newest current posts", () => {
    expect(
      all("h3 a", sectionNamed("Notes from building it.")).map((a) => a.getAttribute("href")),
    ).toEqual(currentArticles(getAllPosts(), 3).map(({ slug }) => `/blog/${slug}`))
  })
})
