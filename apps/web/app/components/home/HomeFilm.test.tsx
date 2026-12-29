// @vitest-environment jsdom
import { act } from "react"
import { hydrateRoot, type Root } from "react-dom/client"
import { renderToStaticMarkup, renderToString } from "react-dom/server"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { REDUCE } from "../homepage/motion/media"
import { type MediaStub, stubMatchMedia } from "../homepage/motion/media-stub"
import { HomeFilm, TALL } from "./HomeFilm"

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

class FakeIntersectionObserver {
  static latest: FakeIntersectionObserver | undefined
  constructor(readonly callback: IntersectionObserverCallback) {
    FakeIntersectionObserver.latest = this
  }
  observe() {}
  disconnect() {}
}

let root: Root | undefined
let media: MediaStub
let hidden = false
let playing = false
const play = vi.fn<() => Promise<void>>()

beforeEach(() => {
  hidden = false
  playing = false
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

async function mount() {
  const container = document.createElement("div")
  container.innerHTML = renderToString(<HomeFilm />)
  document.body.replaceChildren(container)
  await act(async () => {
    root = hydrateRoot(container, <HomeFilm />)
  })
  const video = () => container.querySelector("video")
  const button = () => container.querySelector("button")
  return {
    container,
    video,
    button,
    press: () => act(async () => button()?.click()),
    fire: (type: string) => act(async () => video()?.dispatchEvent(new Event(type))),
    see: (ratio: number) =>
      act(async () => {
        const observer = FakeIntersectionObserver.latest
        observer?.callback(
          [
            {
              intersectionRatio: ratio,
              intersectionRect: { height: ratio * 600 },
              rootBounds: { height: 900 },
            } as IntersectionObserverEntry,
          ],
          observer as unknown as IntersectionObserver,
        )
      }),
  }
}

it("is its poster on the server, sized for both cuts, with no film to fetch", () => {
  const page = document.createElement("div")
  page.innerHTML = renderToStaticMarkup(<HomeFilm />)
  const size = (selector: string) => {
    const node = page.querySelector(selector)
    return [node?.getAttribute("width"), node?.getAttribute("height")]
  }
  expect(size("img")).toEqual(["1920", "1080"])
  expect(size("source")).toEqual(["1080", "1350"])
  const video = page.querySelector("video")
  expect(video?.hasAttribute("src")).toBe(false)
  expect(video?.getAttribute("preload")).toBe("none")
  expect(video?.hasAttribute("data-ready")).toBe(false)
})

it("plays, muted, while a third of it shows in a visible tab", async () => {
  const film = await mount()
  await film.see(0.3)
  expect(play).not.toHaveBeenCalled()
  expect(film.video()?.hasAttribute("src")).toBe(false)
  await film.see(0.4)
  expect(playing).toBe(true)
  expect(film.video()?.getAttribute("src")).toBe("/media/home/save-to-running-wide.mp4")
  expect(film.video()?.muted).toBe(true)
  await film.see(0.1)
  expect(playing).toBe(false)
  await film.see(1)
  expect(playing).toBe(true)
  hidden = true
  await act(async () => document.dispatchEvent(new Event("visibilitychange")))
  expect(playing).toBe(false)
})

it("covers the poster only once it is playing", async () => {
  const film = await mount()
  await film.see(1)
  expect(film.video()?.hasAttribute("data-ready")).toBe(false)
  await film.fire("playing")
  expect(film.video()?.hasAttribute("data-ready")).toBe(true)
})

it("plays the tall cut on an upright phone, and changes when it turns", async () => {
  await media.change({ [TALL]: true })
  const film = await mount()
  await film.see(1)
  expect(film.video()?.getAttribute("src")).toBe("/media/home/save-to-running-tall.mp4")
  await act(async () => media.change({ [TALL]: false }))
  expect(film.video()?.getAttribute("src")).toBe("/media/home/save-to-running-wide.mp4")
  expect(playing).toBe(true)
})

it("stays paused until it is played again", async () => {
  const film = await mount()
  await film.see(1)
  expect(film.button()?.getAttribute("aria-label")).toBe("Pause the film")
  await film.press()
  expect(playing).toBe(false)
  expect(film.button()?.getAttribute("aria-label")).toBe("Play the film")
  await film.see(0)
  await film.see(1)
  expect(playing).toBe(false)
  await film.press()
  expect(playing).toBe(true)
})

it("is the poster alone under reduced motion, also when that is turned on later", async () => {
  await media.change({ [REDUCE]: true })
  const film = await mount()
  await film.see(1)
  expect(film.video()?.hasAttribute("src")).toBe(false)
  await act(async () => media.change({ [REDUCE]: false }))
  await film.fire("playing")
  expect(playing).toBe(true)
  await act(async () => media.change({ [REDUCE]: true }))
  expect(playing).toBe(false)
  expect(film.video()?.hasAttribute("data-ready")).toBe(false)
})

it("keeps the poster, and offers no control, when the film cannot load", async () => {
  const film = await mount()
  await film.see(1)
  await film.fire("error")
  expect(film.video()).toBeNull()
  expect(film.button()).toBeNull()
  expect(film.container.querySelector("img")).not.toBeNull()
})

it("offers Play when the browser will not start it by itself", async () => {
  play.mockRejectedValueOnce(new DOMException("no", "NotAllowedError"))
  const film = await mount()
  await film.see(1)
  expect(film.button()?.getAttribute("aria-label")).toBe("Play the film")
  await film.press()
  expect(playing).toBe(true)
})
