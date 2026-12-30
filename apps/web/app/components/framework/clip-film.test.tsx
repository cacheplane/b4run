// @vitest-environment jsdom
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { act } from "react"
import { hydrateRoot, type Root } from "react-dom/client"
import { renderToStaticMarkup, renderToString } from "react-dom/server"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { webContentRoot } from "../../../lib/content-root"
import { REDUCE } from "../homepage/motion/media"
import { type MediaStub, stubMatchMedia } from "../homepage/motion/media-stub"

const track = vi.hoisted(() => vi.fn())
vi.mock("../../lib/analytics/client", () => ({ track }))

import { ClipFilm, NEAR, TALL } from "./ClipFilm"
import { clipAvailable } from "./clips"

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const ALT = "A refund waits for approval."
const WIDE = "/media/framework/guarded-wide.mp4"

class FakeIntersectionObserver {
  static all: FakeIntersectionObserver[] = []
  constructor(
    readonly callback: IntersectionObserverCallback,
    readonly options: IntersectionObserverInit = {},
  ) {
    FakeIntersectionObserver.all.push(this)
  }
  observe() {}
  disconnect() {}
  send(entry: Partial<IntersectionObserverEntry>) {
    this.callback([entry as IntersectionObserverEntry], this as unknown as IntersectionObserver)
  }
}

let root: Root | undefined
let media: MediaStub
let hidden = false
let playing = false
const play = vi.fn<() => Promise<void>>()

beforeEach(() => {
  hidden = false
  playing = false
  track.mockReset()
  FakeIntersectionObserver.all = []
  play.mockReset().mockImplementation(async () => {
    playing = true
  })
  vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver)
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden)
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(play)
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {
    playing = false
  })
  media = stubMatchMedia({ [REDUCE]: false, [TALL]: false })
})
afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  media.restore()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function mount(film = <ClipFilm name="guarded" alt={ALT} />) {
  const container = document.createElement("div")
  container.innerHTML = renderToString(film)
  document.body.replaceChildren(container)
  await act(async () => {
    root = hydrateRoot(container, film)
  })
  const video = () => container.querySelector("video")
  const button = () => container.querySelector("button")
  const observer = (rootMargin?: string) =>
    FakeIntersectionObserver.all.find(({ options }) => options.rootMargin === rootMargin)
  const approach = (isIntersecting = true) =>
    act(async () => observer(NEAR)?.send({ isIntersecting }))
  const see = (ratio: number) =>
    act(async () =>
      observer()?.send({
        isIntersecting: ratio > 0,
        intersectionRatio: ratio,
        intersectionRect: { height: ratio * 600 } as DOMRectReadOnly,
        rootBounds: { height: 900 } as DOMRectReadOnly,
      }),
    )
  /** What Chromium sends when the film becomes `display: none`: everything is zero. */
  const hide = () =>
    act(async () =>
      observer()?.send({
        isIntersecting: false,
        intersectionRatio: 0,
        intersectionRect: { height: 0 } as DOMRectReadOnly,
        rootBounds: { height: 0 } as DOMRectReadOnly,
      }),
    )
  return {
    container,
    video,
    approach,
    see,
    hide,
    label: () => button()?.getAttribute("aria-label"),
    press: () => act(async () => button()?.click()),
    fire: (type: string) => act(async () => video()?.dispatchEvent(new Event(type))),
  }
}

async function mountInView() {
  const film = await mount()
  await film.approach()
  await film.see(1)
  return film
}

const setHidden = (next: boolean) =>
  act(async () => {
    hidden = next
    document.dispatchEvent(new Event("visibilitychange"))
  })

it("is available only when both cuts and both posters exist", () => {
  const directory = mkdtempSync(join(tmpdir(), "b4-clip-"))
  try {
    for (const file of ["wide.mp4", "tall.mp4", "wide.png", "tall.png"]) {
      expect(clipAvailable("guarded", directory)).toBe(false)
      writeFileSync(join(directory, `guarded-${file}`), "")
    }
    expect(clipAvailable("guarded", directory)).toBe(true)
    expect(clipAvailable("hero", directory)).toBe(false)
  } finally {
    rmSync(directory, { recursive: true })
  }
})

it("is its poster on the server, sized for both cuts, with no film to fetch", () => {
  const page = document.createElement("div")
  page.innerHTML = renderToStaticMarkup(<ClipFilm name="guarded" alt={ALT} />)
  const read = (selector: string, ...names: string[]) =>
    names.map((name) => page.querySelector(selector)?.getAttribute(name))
  expect(read("img", "src", "width", "height")).toEqual([
    "/media/framework/guarded-wide.png",
    "1600",
    "1000",
  ])
  expect(read("source", "srcset", "media", "width", "height")).toEqual([
    "/media/framework/guarded-tall.png",
    TALL,
    "1000",
    "1250",
  ])
  expect(read("video", "src", "preload", "aria-label", "data-ready")).toEqual([
    null,
    "none",
    ALT,
    null,
  ])
  expect(page.querySelector("video")?.hasAttribute("loop")).toBe(true)
  expect(page.querySelector("video")?.hasAttribute("playsinline")).toBe(true)
})

it("reserves each cut's ratio, and keeps its control under the picture", () => {
  const css = readFileSync(
    join(webContentRoot(), "../app/components/framework/clip-film.module.css"),
    "utf8",
  )
  expect(css).toMatch(/\.film \{[^}]*aspect-ratio: 4 \/ 5;/)
  expect(css).toMatch(/min-width: 48rem\) \{\s*\.film \{\s*aspect-ratio: 16 \/ 10;/)
  expect(css).toMatch(/\.controls \{[^}]*min-height: var\(--control-lg\)/)
  expect(css).toMatch(/scripting: none\) \{\s*\.controls \{\s*display: none;/)
  const page = document.createElement("div")
  page.innerHTML = renderToStaticMarkup(<ClipFilm name="guarded" alt={ALT} />)
  const frame = page.querySelector('[data-ui="frame"]')
  expect(frame?.querySelector("video")).not.toBeNull()
  expect(frame?.querySelector("button")).toBeNull()
  expect(frame?.nextElementSibling?.querySelector("button")).not.toBeNull()
})

it("gets its source only near the viewport, before it plays", async () => {
  expect(NEAR).toBe("800px 0px")
  const film = await mount()
  await film.approach(false)
  expect(film.video()?.hasAttribute("src")).toBe(false)
  await film.approach()
  expect(film.video()?.getAttribute("src")).toBe(WIDE)
  expect(film.video()?.getAttribute("preload")).toBe("none")
  expect(play).not.toHaveBeenCalled()
})

it("plays, muted, while a third of it shows in a visible tab", async () => {
  const film = await mount()
  await film.approach()
  await film.see(0.3)
  expect(playing).toBe(false)
  await film.see(0.4)
  expect(playing).toBe(true)
  expect(film.video()?.muted).toBe(true)
  await film.see(0.1)
  expect(playing).toBe(false)
  await film.see(1)
  expect(playing).toBe(true)
  await setHidden(true)
  expect(playing).toBe(false)
  await setHidden(false)
  expect(playing).toBe(true)
})

it("pauses while another view of its card is chosen", async () => {
  const film = await mountInView()
  expect(playing).toBe(true)
  await film.hide()
  expect(playing).toBe(false)
  await film.see(1)
  expect(playing).toBe(true)
})

it("covers the poster only once it is playing", async () => {
  const film = await mountInView()
  expect(film.video()?.hasAttribute("data-ready")).toBe(false)
  await film.fire("playing")
  expect(film.video()?.hasAttribute("data-ready")).toBe(true)
})

it("plays the tall cut below 768px, and changes with the width", async () => {
  await media.change({ [TALL]: true })
  const film = await mountInView()
  expect(film.video()?.getAttribute("src")).toBe("/media/framework/guarded-tall.mp4")
  await act(async () => media.change({ [TALL]: false }))
  expect(film.video()?.getAttribute("src")).toBe(WIDE)
  expect(playing).toBe(true)
})

it("has one cut at every width when it is given a size", async () => {
  await media.change({ [TALL]: true })
  const film = await mount(
    <ClipFilm
      name="iphone-read"
      label="thread"
      alt={ALT}
      file="/media/app/iphone-clip-read"
      size={{ width: 600, height: 1304 }}
      surface="home"
    />,
  )
  await film.approach()
  await film.see(1)
  expect(film.container.querySelector("source")).toBeNull()
  expect(film.video()?.getAttribute("src")).toBe("/media/app/iphone-clip-read.mp4")
  expect(film.label()).toBe("Pause the thread film")
  await film.fire("playing")
  expect(track.mock.calls).toEqual([["site:film_play", { film: "iphone-read", surface: "home" }]])
})

it("stays paused until it is played again", async () => {
  const film = await mountInView()
  expect(film.label()).toBe("Pause the guarded film")
  await film.press()
  expect(playing).toBe(false)
  expect(film.label()).toBe("Play the guarded film")
  await film.see(0)
  await film.see(1)
  await setHidden(true)
  await setHidden(false)
  expect(playing).toBe(false)
  await film.press()
  expect(playing).toBe(true)
  expect(film.label()).toBe("Pause the guarded film")
})

it("offers to play when the browser will not start it", async () => {
  play.mockRejectedValueOnce(new DOMException("", "NotAllowedError"))
  const film = await mountInView()
  expect(film.label()).toBe("Play the guarded film")
  await film.press()
  expect(playing).toBe(true)
})

it("is the poster under reduced motion until Play is pressed", async () => {
  await media.change({ [REDUCE]: true })
  const film = await mountInView()
  expect(play).not.toHaveBeenCalled()
  expect(film.label()).toBe("Play the guarded film")
  await film.press()
  await film.fire("playing")
  expect(playing).toBe(true)
  expect(film.video()?.hasAttribute("data-ready")).toBe(true)
  expect(film.label()).toBe("Pause the guarded film")
})

it("goes back to the poster when reduced motion is turned on", async () => {
  const film = await mountInView()
  await film.fire("playing")
  await act(async () => media.change({ [REDUCE]: true }))
  expect(playing).toBe(false)
  expect(film.video()?.hasAttribute("data-ready")).toBe(false)
})

it("is the described poster alone when the film cannot load", async () => {
  const film = await mountInView()
  await film.fire("error")
  expect(film.video()).toBeNull()
  expect(film.label()).toBeUndefined()
  expect(film.container.querySelector("img")?.getAttribute("alt")).toBe(ALT)
})

it("counts one play per page visit, when it first plays", async () => {
  const film = await mountInView()
  expect(track).not.toHaveBeenCalled()
  await film.fire("playing")
  await film.see(0)
  await film.see(1)
  await film.fire("playing")
  expect(track.mock.calls).toEqual([["site:film_play", { film: "guarded", surface: "framework" }]])
})
