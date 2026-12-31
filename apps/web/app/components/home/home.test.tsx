// @vitest-environment jsdom
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { renderToString } from "react-dom/server"
import { beforeAll, describe, expect, it, vi } from "vitest"
import { CTA_IDS, SIGNAL_SURFACES } from "../../lib/analytics/events"
import tourSources from "../homepage/tour/tour-sources.json"
import { type PhoneClipId, phoneMedia } from "../phone/phone-clips"
import { PHONE_SHOTS } from "../phone/phone-shots"
import { AppDisplay } from "./AppDisplay"
import { capabilities, hubSections, iphoneSections, macSections, questions } from "./copy"
import { filmSource } from "./film-source"
import { Home } from "./Home"
import { FILM_LABEL } from "./HomeFilm"
import { HUB_ARCHITECTURE_LABEL } from "./HubArchitecture"
import { HUB_DIAGRAM_LABEL } from "./HubDiagram"
import { HUB_SETUPS } from "./hub-setup"
import { IphoneChapter } from "./IphoneChapter"
import { MacChapter } from "./MacChapter"
import { MAC_CLIPS, macMedia } from "./mac-clips"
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

  it("groups the five integrations by role above the running app", () => {
    const hero = page.querySelector('section[aria-labelledby="home-title"]')
    expect(texts("#home-title + dl dt")).toEqual(["Run in parallel", "Build with", "Deploy to"])
    expect(
      [...page.querySelectorAll("#home-title + dl > div")].map((group) =>
        [...group.querySelectorAll("dd")].map((item) => item.textContent),
      ),
    ).toEqual([["Claude Code", "Codex", "Custom agents"], ["LangChain"], ["LangSmith"]])
    expect(hero?.querySelectorAll('dd img[alt=""]')).toHaveLength(5)
    expect(hero?.nextElementSibling?.getAttribute("aria-label")).toBe("The Agent Workspace app")
  })

  it("orders its sections, each a sibling so the section gap is applied once", () => {
    expect(texts("main > section h2")).toEqual([
      "Built for people who run more than one agent.",
      "Your agents in one Mac app.",
      "Follow your agents from your iPhone.",
      "One hub between your Mac and iPhone.",
      "From your agent’s folder to LangSmith.",
      "Bring the agents you use.",
      "An agent is a folder.",
      "Good to know.",
      "Notes from building it.",
      "Put your agents in one place.",
    ])
    const sections = [...page.querySelectorAll("section[data-ui='section']")]
    expect(sections).toHaveLength(12)
    for (const section of sections) {
      expect(section.parentElement?.tagName).toBe("MAIN")
      const label = section.getAttribute("aria-labelledby")
      const name = label
        ? page.querySelector(`[id="${label}"]`)?.textContent
        : section.getAttribute("aria-label")
      expect(name).toBeTruthy()
    }
  })

  it("says why in five tiles, each leading to the section that shows it", () => {
    const why = page.querySelector("[aria-labelledby='why-title']")
    expect(texts("[aria-labelledby='why-title'] h3")).toEqual([
      "Three agents. One window.",
      "Answer from anywhere.",
      "Runs on your Mac.",
      "Self-host your hub.",
      "Dropbox for agents.",
    ])
    const targets = [...(why?.querySelectorAll("li > a") ?? [])].map((a) => a.getAttribute("href"))
    expect(targets).toEqual([
      "#mac-title",
      "#iphone-title",
      "#agents-title",
      "#hub-title",
      "#capabilities-title",
    ])
    for (const target of targets)
      expect(page.querySelector(`[id="${target?.slice(1)}"]`)).not.toBeNull()
    // The hub tile shows the first command of each guide, and how the hub is licensed.
    const hub = why?.querySelector("[data-tile='hub']")?.textContent ?? ""
    expect(hub).toContain("docker compose --profile tls up -d")
    expect(hub).toContain("helm install b4hub oci://ghcr.io/cacheplane/charts/b4hub")
    expect(hub).toContain("MIT licensed")
    expect(why?.querySelector("[data-tile='local']")?.textContent).toContain("Claude Code")
    // The folder tile lists paths Project sync copies, one of them still on its way.
    const files = [...(why?.querySelectorAll("[data-tile='folders'] code") ?? [])]
    expect(files.map((file) => file.textContent)).toEqual(["src/", "AGENTS.md", "b4.config.ts"])
    expect(files.map((file) => file.querySelector("i")?.getAttribute("data-state"))).toEqual([
      "synced",
      "synced",
      "syncing",
    ])
    // The pictures repeat what the chapters describe, so they are not announced twice.
    expect(why?.querySelectorAll("img:not([alt=''])")).toHaveLength(0)
  })

  it("offers the download, the app docs and the framework, with declared signals", () => {
    const cta = (id: string) => page.querySelector(`[data-cta-id="${id}"]`)
    expect(cta("home_download")?.getAttribute("href")).toBe("/app")
    expect(cta("home_download")?.getAttribute("data-variant")).toBe("accent")
    const hero = page.querySelector('section[aria-labelledby="home-title"]')
    expect(hero?.querySelector('button[aria-expanded="false"]')?.textContent).toBe(
      "Install with Homebrew",
    )
    expect(hero?.querySelector('a[href="/docs/app"]')).toBeNull()
    expect(hero?.textContent).not.toContain("MIT-licensed framework")
    expect(
      page.querySelector('section[aria-label="The Agent Workspace app"]')?.textContent,
    ).toContain("Self-host your hub · MIT-licensed framework")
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
    // The window, the film, the folder chapter's three and the hub's two diagrams.
    expect(images).toHaveLength(2 + capabilities.length + 2)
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
    // At once on a phone, and nothing at all from 768px up, where it is hidden.
    const poster = phone?.querySelector("picture")
    expect(poster?.querySelector("img")?.getAttribute("loading")).toBe("eager")
    expect(poster?.querySelector("source")?.getAttribute("media")).toBe("(min-width: 48rem)")
    expect(poster?.querySelector("source")?.getAttribute("srcset")).toMatch(/^data:image/)
    const still = { ...PHONE_SHOTS.threads, id: "threads", src: "/media/app/x.png" } as const
    const shot = draw({ kind: "shot", shot: { ...still, width: 1206, height: 2622 } })
    expect(shot.querySelector("[data-display='phone'] source")).not.toBeNull()
    expect(shot.querySelector("[data-display='phone'] img")?.getAttribute("loading")).toBe("eager")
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
    const page = document.createElement("div")
    page.innerHTML = renderToString(<MacChapter mediaFor={() => null} />)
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
    const visuals = [
      ...page.querySelectorAll("[aria-labelledby='capabilities-title'] article [role='img']"),
    ].map((v) => v.textContent)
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
    // Whatever is published.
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

  it("gives the Mac app a chapter: a card for each thing it does, and the rest on /app", () => {
    const chapter = page.querySelector("[aria-labelledby='mac-title']")
    const exits = [...(chapter?.querySelectorAll("a") ?? [])]
    expect(exits.map((a) => [a.getAttribute("href"), a.getAttribute("data-cta-id")])).toEqual([
      ...macSections.map(({ link }) => [link.href, link.ctaId]),
      ["/app", "home_mac_app"],
    ])
    const cards = [...(chapter?.querySelectorAll("article") ?? [])]
    for (const [index, { id }] of macSections.entries()) {
      const film = macMedia(id)?.kind === "film"
      expect(cards[index]?.querySelector("video") !== null, id).toBe(film)
    }
  })

  it("shows a recording, else a screenshot, else the words of each Mac card", () => {
    const chapter = (mediaFor: typeof macMedia) => {
      const element = document.createElement("div")
      element.innerHTML = renderToString(<MacChapter mediaFor={mediaFor} />)
      return Object.fromEntries(
        [...element.querySelectorAll("article")].map((card) => [
          card.getAttribute("aria-labelledby")?.replace("mac-", ""),
          card,
        ]),
      )
    }
    const film = (id: keyof typeof MAC_CLIPS) =>
      ({ kind: "film", id, file: `/media/app/mac-clip-${id}` }) as const
    const size = { width: 1712, height: 1070, natural: 856 }
    const shot = { kind: "shot", src: "/media/app/x.png", alt: "The window", size } as const
    const all = chapter(film)
    for (const { id } of macSections) {
      expect(all[id]?.querySelector("video")?.getAttribute("aria-label")).toBe(MAC_CLIPS[id].alt)
      expect(all[id]?.querySelector("[role='group']")).toBeNull()
    }
    // Some: only Together is published.
    const some = chapter((id) => (id === "together" ? film(id) : shot))
    expect(some.together?.querySelector("video")).not.toBeNull()
    expect(some.attended?.querySelector("[role='group'] button")).not.toBeNull()
    expect(some.attended?.querySelector("img")).toBeNull()
    expect(some.readable?.querySelector("img")?.getAttribute("alt")).toBe("The window")
    const none = chapter(() => null)
    expect(none.together?.children).toHaveLength(1)
    expect(none.attended?.querySelector("[role='group'] button")).not.toBeNull()
    expect(none.readable?.children).toHaveLength(1)
  })

  it("finds a Mac recording once both its files are published, and its screenshot until then", () => {
    const directory = mkdtempSync(join(tmpdir(), "mac-clips-"))
    try {
      expect(macMedia("together", directory)).toBeNull()
      writeFileSync(join(directory, "shot-together.png"), "")
      const shots = { "shot-together.png": { width: 1712, height: 1070, scale: 2 } }
      writeFileSync(join(directory, "shots.json"), JSON.stringify({ shots }))
      writeFileSync(join(directory, "mac-clip-together.mp4"), "")
      expect(macMedia("together", directory)).toMatchObject({
        kind: "shot",
        src: "/media/app/shot-together.png",
      })
      writeFileSync(join(directory, "mac-clip-together.png"), "")
      expect(macMedia("together", directory)).toEqual({
        kind: "film",
        id: "together",
        file: "/media/app/mac-clip-together",
      })
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it("says what the hub does, how to run one and what B4 hosts", () => {
    const chapter = page.querySelector("[aria-labelledby='hub-title']")
    const text = chapter?.textContent ?? ""
    expect(text).toContain("It never runs your agents.")
    const [what, built, run, cloud] = [...(chapter?.querySelectorAll("article") ?? [])]
    expect(what?.querySelector("[role='img']")?.getAttribute("aria-label")).toBe(HUB_DIAGRAM_LABEL)
    for (const word of ["Agents run here", "Conversations", "Answers and edits", "Notifications"])
      expect(what?.querySelector("[role='img']")?.textContent).toContain(word)
    const exits = [...(chapter?.querySelectorAll("a") ?? [])]
    expect(exits.map((a) => [a.getAttribute("href"), a.getAttribute("data-cta-id")])).toEqual([
      ["/docs/app/accounts-and-data#what-leaves-the-mac", "home_hub_data"],
      ["https://github.com/cacheplane/b4app/blob/main/Hub/API.md", "home_hub_api"],
      [
        "https://github.com/cacheplane/b4app/blob/main/Hub/deploy/compose/README.md",
        "home_hub_compose",
      ],
      ["https://github.com/cacheplane/b4app/blob/main/Hub/chart/b4hub/README.md", "home_hub_helm"],
    ])
    expect(built?.querySelector("[role='img']")?.getAttribute("aria-label")).toBe(
      HUB_ARCHITECTURE_LABEL,
    )
    for (const word of ["Rust", "b4hub-db", "b4hub-core", "PostgreSQL"])
      expect(built?.querySelector("[role='img']")?.textContent).toContain(word)
    expect(built?.textContent).toContain("written in Rust")
    // Neither the image nor its guides include these (hubSections).
    expect(run?.textContent).toContain("Neither turns on notifications or Project sync.")
    expect(run?.textContent).toContain("Sign-up is closed by default")
    expect(run?.textContent).toContain("agent-workspace hub join <url>")
    // All that is decided about the cloud, and nothing to fill in or follow.
    expect(cloud?.textContent).toBe(
      "Cloud.The app signs in to the hub B4 hosts by default, free. A managed cloud plan for teams is coming.",
    )
    expect(cloud?.querySelector("a, button, form, input")).toBeNull()
  })

  it("shows the hub's commands as its guides have them", () => {
    const panels = [...page.querySelectorAll("[aria-labelledby='hub-title'] [role='tabpanel']")]
    expect(panels.map((panel) => panel.querySelector("pre")?.textContent)).toEqual(
      HUB_SETUPS.map(({ commands }) => commands.join("\n")),
    )
    expect(HUB_SETUPS.flatMap(({ commands }) => commands)).toEqual([
      "docker compose --profile tls up -d",
      'docker compose run --rm migrate seed --org acme --org-name Acme --user you --name "Your Name" --email you@example.com',
      "docker compose run --rm migrate enroll --user you",
      "helm install b4hub oci://ghcr.io/cacheplane/charts/b4hub --version <v> -f values.yaml",
    ])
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
    const panel = page.querySelector("[aria-labelledby='build-title'] [data-code-frame]")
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

  it("lists what each chapter shows, in order, and says the iPhone app is on the App Store", () => {
    expect(texts("article h3")).toEqual([
      "Together.",
      "Attended.",
      "Readable.",
      ...iphoneSections.map(({ title }) => title),
      ...hubSections.map(({ title }) => title),
      "Synced.",
      "Versioned.",
      "Previewed.",
    ])
    expect(page.textContent).not.toContain("Everywhere.")
    expect(page.textContent).not.toMatch(/coming soon|iPhone soon/i)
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

  it("leads with the newest post, with its description, and the two before it beside it", () => {
    const tiles = [...page.querySelectorAll("[aria-labelledby='articles-title'] li")]
    expect(tiles).toHaveLength(3)
    // Only the lead has room for its description; each has its date.
    expect(tiles.map((tile) => tile.querySelectorAll("p").length)).toEqual([2, 1, 1])
    for (const tile of tiles)
      expect(tile.querySelector("time")?.getAttribute("dateTime")).toBeTruthy()
    // A version drawn large repeats the title, so it is not read out.
    for (const art of tiles[0]?.querySelectorAll("[aria-hidden='true']") ?? [])
      expect(tiles[0]?.querySelector("h3")?.textContent).toContain(art.textContent)
  })

  it("links the three latest posts", () => {
    expect(
      page.querySelectorAll("[aria-labelledby='articles-title'] li a[href^='/blog/']"),
    ).toHaveLength(3)
  })
})
