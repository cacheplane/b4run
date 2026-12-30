// @vitest-environment jsdom
import { renderToString } from "react-dom/server"
import { beforeAll, describe, expect, it, vi } from "vitest"
import { CTA_IDS, SIGNAL_SURFACES } from "../../lib/analytics/events"
import tourSources from "../homepage/tour/tour-sources.json"
import { type PhoneClipId, phoneMedia } from "../phone/phone-clips"
import { PHONE_SHOTS } from "../phone/phone-shots"
import { AppDisplay } from "./AppDisplay"
import { capabilities, iphoneSections, questions } from "./copy"
import { filmSource } from "./film-source"
import { Home } from "./Home"
import { FILM_LABEL } from "./HomeFilm"
import { IphoneChapter } from "./IphoneChapter"
import { APP_WINDOW_LABEL } from "./WindowPicture"

vi.mock("../../lib/analytics/client", () => ({ track: vi.fn() }))

const page = document.createElement("div")
beforeAll(async () => {
  page.innerHTML = renderToString(await Home())
})
const texts = (selector: string) =>
  [...page.querySelectorAll(selector)].map((node) => node.textContent)

describe("home page", () => {
  it("opens with one h1, the tagline", () => {
    expect(texts("h1")).toEqual(["Dropbox for agents."])
  })

  it("orders its sections, each a sibling so the section gap is applied once", () => {
    expect(texts("main > section h2")).toEqual([
      "Save the folder. Follow the work.",
      "Follow your agents from your iPhone.",
      "Bring the agents you use.",
      "An agent is a folder.",
      "Your Mac does the work.",
      "Good to know.",
      "Notes from building it.",
      "Put your agents in one place.",
    ])
    const sections = [...page.querySelectorAll("section[data-ui='section']")]
    expect(sections).toHaveLength(10)
    for (const section of sections) {
      expect(section.parentElement?.tagName).toBe("MAIN")
      const label = section.getAttribute("aria-labelledby")
      const name = label
        ? page.querySelector(`[id="${label}"]`)?.textContent
        : section.getAttribute("aria-label")
      expect(name).toBeTruthy()
    }
  })

  it("offers the download, the app docs and the framework, with declared signals", () => {
    const cta = (id: string) => page.querySelector(`[data-cta-id="${id}"]`)
    expect(cta("home_download")?.getAttribute("href")).toBe("/app")
    expect(cta("home_download")?.getAttribute("data-variant")).toBe("accent")
    expect(cta("home_app_docs")?.getAttribute("href")).toBe("/docs/app")
    expect(cta("home_download_closing")?.getAttribute("href")).toBe("/app")
    expect(cta("home_app_docs_closing")?.getAttribute("href")).toBe("/docs/app")
    expect(cta("home_framework")?.getAttribute("href")).toBe("/framework")
    for (const node of page.querySelectorAll("[data-cta-id]"))
      expect(CTA_IDS as readonly (string | null)[]).toContain(node.getAttribute("data-cta-id"))
    for (const node of page.querySelectorAll("[data-signal-surface]"))
      expect(SIGNAL_SURFACES as readonly (string | null)[]).toContain(
        node.getAttribute("data-signal-surface"),
      )
  })

  it("draws the app as named images with nothing focusable inside", () => {
    const images = [...page.querySelectorAll("[role='img']")]
    // The window, the film, and every capability but Attended, whose request can be
    // answered.
    expect(images).toHaveLength(2 + capabilities.length - 1)
    expect(images[0]?.getAttribute("aria-label")).toBe(APP_WINDOW_LABEL)
    for (const phrase of ["Need", "need you", "Allow once", "support-bot", "step three of four"])
      expect(APP_WINDOW_LABEL.toLowerCase()).toContain(phrase.toLowerCase())
    for (const image of images) {
      expect(image.getAttribute("aria-label")?.length).toBeGreaterThan(80)
      expect(image.querySelector("a, button, input, [tabindex]")).toBeNull()
      expect([...image.children].every((c) => c.getAttribute("aria-hidden") === "true")).toBe(true)
    }
  })

  it("has the iPhone app ready for phones, and the window alone when there is nothing to show", () => {
    const draw = (phone: Parameters<typeof AppDisplay>[0]["phone"]) => {
      const element = document.createElement("div")
      element.innerHTML = renderToString(<AppDisplay {...(phone === undefined ? {} : { phone })} />)
      return element
    }
    const film = draw({ kind: "film", id: "follow", file: "/media/app/iphone-clip-follow" })
    const [mac, phone] = [...film.children]
    expect(mac?.querySelector("[role='img']")?.getAttribute("aria-label")).toBe(APP_WINDOW_LABEL)
    expect(phone?.querySelector("video")?.hasAttribute("src")).toBe(false)
    expect(phone?.querySelector("img")?.getAttribute("loading")).toBe("lazy")
    expect(phone?.querySelector("button")?.getAttribute("aria-label")).toBe(
      "Pause the iPhone app film",
    )
    expect(draw(null).querySelector("[data-display]")).toBeNull()
    expect(draw(null).querySelectorAll("[role='img']")).toHaveLength(1)
    // The page shows whatever is published.
    const section = page.querySelector("section[aria-label='The Agent Workspace app']")
    expect(section?.querySelector("[data-display='phone']") !== null).toBe(
      phoneMedia("follow") !== null,
    )
  })

  it("offers one pause for the window, outside the picture and untracked", () => {
    const app = page.querySelector("section[aria-label='The Agent Workspace app']")
    const section = app?.querySelector("[data-display='mac']") ?? app
    const buttons = [...(section?.querySelectorAll("button") ?? [])]
    expect(buttons.map((button) => button.getAttribute("aria-label"))).toEqual([
      "Pause the animation",
    ])
    expect(buttons[0]?.closest("[role='img']")).toBeNull()
    expect(buttons[0]?.hasAttribute("data-cta-id")).toBe(false)
    // The run repeats, so it is never read out.
    expect(section?.querySelector("[role='status'], [aria-live]")).toBeNull()
  })

  it("plays the film between the heading and Synced, with no heading of its own", () => {
    const section = page.querySelector("section[aria-labelledby='capabilities-title']")
    const film = section?.querySelector("[role='group'][aria-label='Film']")
    expect(film?.previousElementSibling?.querySelector("h2")?.id).toBe("capabilities-title")
    expect(film?.nextElementSibling?.querySelector("article h3")?.textContent).toBe("Synced.")
    expect(film?.querySelector("h1, h2, h3")).toBeNull()
    expect(section?.querySelectorAll("h2")).toHaveLength(1)
    expect(film?.querySelector("[role='img']")?.getAttribute("aria-label")).toBe(FILM_LABEL)
    // Sound is offered once the narrated film is published (filmSource).
    const { chapters, cues, narrated } = filmSource()
    const names = [...(film?.querySelectorAll("button") ?? [])].map(
      (b) => b.getAttribute("aria-label") ?? b.textContent,
    )
    expect(names).toEqual([
      ...(narrated ? ["Sound off · Turn on", "Play with sound"] : []),
      ...chapters.map(({ label }) => label),
      "Pause the film",
      "Subtitles",
      ...(narrated ? ["Sound"] : []),
    ])
    const lines = [...(film?.querySelectorAll("ol:last-child li") ?? [])].map(
      (li) => li.textContent,
    )
    expect(lines).toEqual(cues.map(({ text }) => text))
    // What a preview needs, in the film's own words.
    expect(lines.join(" ")).toContain("once the operator approves it")
    expect(film?.querySelector("[data-current]")).toBeNull()
  })

  it("does not narrate its own demos", () => {
    expect(page.textContent).not.toMatch(/Try it|sample request\.|sped up|as generation 12\./)
  })

  it("names the request that can be answered as a group, with real buttons and a status", () => {
    const group = page.querySelector("article [role='group']")
    expect(group?.getAttribute("aria-label")).toContain("sample request")
    const buttons = [...(group?.querySelectorAll("button") ?? [])]
    expect(buttons.map((button) => button.textContent)).toEqual(["Allow once", "Deny", "Hide"])
    // Nothing answers before JavaScript runs, so nothing offers to.
    expect(buttons.every((button) => button.disabled)).toBe(true)
    expect(page.querySelectorAll("article [role='status']")).toHaveLength(1)
  })

  it("links every capability to its own section of the app docs", () => {
    for (const { id, link } of capabilities) expect(link?.href, id).toMatch(/^\/docs\/app\//)
    expect(capabilities.find(({ id }) => id === "versioned")?.link?.href).toBe(
      "/docs/app/b4-agents#history-and-restore",
    )
  })

  it("shows only what the app shows", () => {
    const window = page.querySelector("[role='img']")?.textContent ?? ""
    // b4app D-391 and D-399: no thread header or menu, no sync status, one plain field.
    expect(window).not.toMatch(/Generation|Saved|···|Message Codex/)
    expect(window).toContain("Message")
    const visuals = [...page.querySelectorAll("article [role='img']")].map((v) => v.textContent)
    // The restore form and the snapshot list are different screens.
    expect(visuals[1]).toContain("Snapshot history")
    expect(visuals[1]).not.toContain("Restore copy")
    expect(visuals[2]).toContain("a grant from the Hub operator")
  })

  it("gives the iPhone a chapter: its heading, the App Store and a card for each thing it does", () => {
    const chapter = page.querySelector("[aria-labelledby='iphone-title']")
    expect(chapter?.textContent).toContain("On the App Store, for iOS 26 or later.")
    const cards = [...(chapter?.querySelectorAll("article") ?? [])]
    expect(cards.map((card) => card.querySelector("h3")?.textContent)).toEqual(
      iphoneSections.map(({ title }) => title),
    )
    for (const [index, { link }] of iphoneSections.entries()) {
      const exits = [...(cards[index]?.querySelectorAll("a") ?? [])]
      expect(exits.map((a) => [a.getAttribute("href"), a.getAttribute("data-cta-id")])).toEqual([
        [link.href, link.ctaId],
      ])
    }
    // Whatever is published, and no drawn phone.
    for (const [index, { id }] of iphoneSections.entries()) {
      const media = phoneMedia(id)
      expect(cards[index]?.querySelector("video") !== null, id).toBe(media?.kind === "film")
      expect(cards[index]?.querySelector("img") !== null, id).toBe(media !== null)
    }
    expect(chapter?.querySelector("[role='img']")).toBeNull()
  })

  it("shows a recording, else a screenshot, else the words of each iPhone card", () => {
    const chapter = (mediaFor: typeof phoneMedia) => {
      const element = document.createElement("div")
      element.innerHTML = renderToString(<IphoneChapter mediaFor={mediaFor} />)
      const cards = [...element.querySelectorAll("article")]
      expect(cards).toHaveLength(iphoneSections.length)
      return cards
    }
    const film = (id: PhoneClipId) => ({ kind: "film", id, file: `/media/app/${id}` }) as const
    const shot = { id: "thread", src: "/media/app/x.png", width: 1206, height: 2622 } as const
    for (const card of chapter(film)) {
      expect(card.querySelectorAll("video, button")).toHaveLength(2)
      expect(card.firstElementChild?.querySelector("h3")).not.toBeNull()
    }
    for (const card of chapter(() => ({
      kind: "shot",
      shot: { ...PHONE_SHOTS.thread, ...shot },
    }))) {
      expect(card.querySelector("video")).toBeNull()
      expect(card.querySelector("img")?.getAttribute("alt")).toBe(PHONE_SHOTS.thread.alt)
    }
    for (const card of chapter(() => null)) expect(card.children).toHaveLength(1)
  })

  it("states the limits of Project sync", () => {
    const text = page.querySelector("[aria-labelledby='questions-title']")?.textContent ?? ""
    for (const limit of [
      "@langchain/langgraph-sdk",
      "npm workspaces",
      "middleware",
      "package-lock.json",
      "8 folders",
    ])
      expect(text).toContain(limit)
    expect(page.textContent).not.toMatch(/every version|every save/i)
  })

  it("shows tested source files, not retyped ones", () => {
    expect(page.querySelector("[role='img'] pre")?.textContent).toBe(tourSources.greet.trimEnd())
    const panel = page.querySelector("[data-code-frame]")
    expect(panel?.textContent).toContain("src/app/hello/index.ts")
    expect(panel?.textContent).toContain("export default agent({")
  })

  it("names what a B4 agent is made of, and the command that scaffolds one", () => {
    const build = page.querySelector("[aria-labelledby='build-title']")?.textContent?.toLowerCase()
    for (const word of [
      "typescript",
      "tools",
      "planning",
      "memory",
      "skills",
      "subagents",
      "evals",
    ])
      expect(build).toContain(word)
    expect(build).toContain("npm create b4-app@latest my-agent")
  })

  it("lists four capabilities, then the iPhone's, and says the iPhone app is on the App Store", () => {
    expect(texts("article h3")).toEqual([
      "Synced.",
      "Versioned.",
      "Previewed.",
      "Attended.",
      ...iphoneSections.map(({ title }) => title),
    ])
    expect(page.textContent).not.toContain("Everywhere.")
    expect(page.textContent).not.toMatch(/coming soon|iPhone soon/i)
    expect(page.textContent).toContain("An iPhone app, on the App Store, to read threads")
    expect(page.textContent).toContain("Yes. It is on the App Store, for iOS 26 or later.")
    expect(texts("summary")).toEqual(questions.map(({ question }) => question))
  })

  it("makes no claim the app cannot keep, and uses no em dash", () => {
    const text = page.textContent ?? ""
    expect(text).not.toContain("—")
    expect(text).not.toMatch(
      /Mac App Store|TestFlight|end-to-end|open source|in the cloud|your team|everything stays/i,
    )
  })

  it("links the three latest posts", () => {
    expect(
      page.querySelectorAll("[aria-labelledby='articles-title'] li a[href^='/blog/']"),
    ).toHaveLength(3)
  })
})
