// @vitest-environment jsdom
import { act } from "react"
import { hydrateRoot, type Root } from "react-dom/client"
import { renderToStaticMarkup, renderToString } from "react-dom/server"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { REDUCE } from "../homepage/motion/media"
import { type MediaStub, stubMatchMedia } from "../homepage/motion/media-stub"
import { chapterAt, cueAt, HomeFilm, SUBTITLES_KEY, TALL } from "./HomeFilm"

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

class FakeIntersectionObserver {
  static latest: FakeIntersectionObserver | undefined
  constructor(readonly callback: IntersectionObserverCallback) {
    FakeIntersectionObserver.latest = this
  }
  observe() {}
  disconnect() {}
}

const CUES = [
  { start: 0.3, end: 4.9, text: "A folder." },
  { start: 5.3, end: 9, text: "A change." },
]
const CHAPTERS = [
  { label: "Folder", start: 0, end: 5 },
  { label: "Change", start: 5, end: 10 },
]
const VOICE = "/media/home/save-to-running-wide-voice.mp4"

let root: Root | undefined
let media: MediaStub
let hidden = false
let playing = false
let time = 0
/** Whether the file on the page has loaded far enough to seek. */
let loaded = true
let frames: FrameRequestCallback[] = []
const play = vi.fn<() => Promise<void>>()

beforeEach(() => {
  hidden = false
  playing = false
  time = 0
  loaded = true
  frames = []
  sessionStorage.clear()
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => frames.push(callback))
  vi.stubGlobal("cancelAnimationFrame", () => {
    frames = []
  })
  vi.spyOn(HTMLMediaElement.prototype, "currentTime", "get").mockImplementation(() => time)
  vi.spyOn(HTMLMediaElement.prototype, "currentTime", "set").mockImplementation((next) => {
    time = next
  })
  vi.spyOn(HTMLMediaElement.prototype, "readyState", "get").mockImplementation(() => +loaded)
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

async function mount(narrated = false) {
  const film = <HomeFilm cues={CUES} chapters={CHAPTERS} narrated={narrated} />
  const container = document.createElement("div")
  container.innerHTML = renderToString(film)
  document.body.replaceChildren(container)
  await act(async () => {
    root = hydrateRoot(container, film)
  })
  const video = () => container.querySelector("video")
  const named = (name: string) =>
    [...container.querySelectorAll("button")].find(
      (b) => (b.getAttribute("aria-label") ?? b.textContent) === name,
    )
  const button = () => named("Pause the film") ?? named("Play the film") ?? null
  return {
    container,
    video,
    button,
    named,
    click: (name: string) => act(async () => named(name)?.click()),
    chapter: () => container.querySelector("[aria-current]")?.textContent,
    played: () =>
      container.querySelector<HTMLElement>("ol[aria-label]")?.style.getPropertyValue("--played"),
    line: () => container.querySelector("[data-current]")?.textContent,
    /** Moves the film to a moment and draws one frame of the page. */
    at: (next: number) =>
      act(async () => {
        time = next
        const due = frames
        frames = []
        for (const callback of due) callback(0)
      }),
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
  page.innerHTML = renderToStaticMarkup(
    <HomeFilm cues={CUES} chapters={CHAPTERS} narrated={false} />,
  )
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

it("finds the line for a moment, and none between lines", () => {
  expect([0, 0.3, 4.8, 4.9, 5.3, 9].map((t) => cueAt(CUES, t))).toEqual([-1, 0, 0, -1, 1, -1])
})

it("shows the line being spoken, with every line laid out so nothing moves", async () => {
  const film = await mount()
  expect(film.container.querySelectorAll("p span")).toHaveLength(CUES.length)
  await film.see(1)
  expect(film.line()).toBeUndefined()
  await film.at(1)
  expect(film.line()).toBe("A folder.")
  await film.at(5)
  expect(film.line()).toBeUndefined()
  await film.at(6)
  expect(film.line()).toBe("A change.")
  expect(film.container.querySelectorAll("p span")).toHaveLength(CUES.length)
})

it("hides the subtitles on request and remembers it for the visit", async () => {
  const film = await mount()
  await film.see(1)
  await film.at(1)
  expect(film.named("Subtitles")?.getAttribute("aria-pressed")).toBe("true")
  await film.click("Subtitles")
  expect(film.line()).toBeUndefined()
  expect(sessionStorage.getItem(SUBTITLES_KEY)).toBe("off")
  await act(async () => root?.unmount())

  const again = await mount()
  expect(again.named("Subtitles")?.getAttribute("aria-pressed")).toBe("false")
  await again.see(1)
  await again.at(1)
  expect(again.line()).toBeUndefined()
  await again.click("Subtitles")
  expect(again.line()).toBe("A folder.")
})

it("carries the narration as a list and a caption track", async () => {
  const film = await mount()
  const lines = [...film.container.querySelectorAll("ol:last-child li")].map((li) => li.textContent)
  expect(lines).toEqual(CUES.map(({ text }) => text))
  expect(film.container.querySelector("ol:last-child")?.hasAttribute("data-shown")).toBe(false)
  const track = film.container.querySelector("track")
  expect(track?.getAttribute("kind")).toBe("captions")
  // Off until a player asks for it, so it is not fetched and never drawn twice.
  expect(track?.hasAttribute("default")).toBe(false)
  await film.see(1)
  await film.fire("error")
  expect(film.container.querySelector("ol:last-child")?.hasAttribute("data-shown")).toBe(true)
})

it("knows the chapter for a moment", () => {
  expect([0, 4.9, 5, 9, 99].map((t) => chapterAt(CHAPTERS, t))).toEqual([0, 0, 1, 1, 1])
})

it("shows which chapter is playing and how far it is", async () => {
  const film = await mount()
  expect(film.chapter()).toBe("Folder")
  await film.see(1)
  await film.at(2.5)
  expect([film.chapter(), film.played()]).toEqual(["Folder", "0.5"])
  await film.at(9)
  expect([film.chapter(), film.played()]).toEqual(["Change", "0.8"])
  expect(film.named("Folder")?.hasAttribute("data-played")).toBe(true)
})

it("goes to a chapter and plays on, with its subtitle at once", async () => {
  const film = await mount()
  await film.see(1)
  await film.at(9.5)
  await film.click("Folder")
  expect(time).toBe(0)
  await film.at(6)
  expect(film.line()).toBe("A change.")
  await film.click("Folder")
  expect(film.line()).toBeUndefined()
  expect(film.chapter()).toBe("Folder")
  await film.click("Change")
  expect(time).toBeCloseTo(5, 1)
  expect(film.chapter()).toBe("Change")
  expect(playing).toBe(true)
})

it("shows a chapter's frame, still, when the film is paused", async () => {
  const film = await mount()
  await film.see(1)
  await film.press()
  await film.click("Change")
  expect(time).toBeCloseTo(5, 1)
  expect(playing).toBe(false)
  time = 6
  await film.fire("seeked")
  expect(film.line()).toBe("A change.")
  expect(film.video()?.hasAttribute("data-ready")).toBe(true)
})

it("loads the film for a chapter picked before it has played, then goes there", async () => {
  loaded = false
  const film = await mount()
  await film.press()
  expect(film.video()?.getAttribute("preload")).toBe("none")
  await film.click("Change")
  expect(film.video()?.hasAttribute("src")).toBe(true)
  expect(film.video()?.getAttribute("preload")).toBe("auto")
  expect(film.chapter()).toBe("Change")
  expect(time).toBe(0)
  loaded = true
  await film.fire("loadedmetadata")
  expect(time).toBeCloseTo(5, 1)
  expect(playing).toBe(false)
})

it("keeps its place when the phone turns to the other cut", async () => {
  const film = await mount()
  await film.see(1)
  await film.at(7)
  loaded = false
  await act(async () => media.change({ [TALL]: true }))
  time = 0
  loaded = true
  await film.fire("loadedmetadata")
  expect(time).toBe(7)
})

const OFF = "Sound off · Turn on"
const ON = "Sound on, turn off"
const ASK = "Play with sound"

it("offers no sound until there is a narrated film, then on the picture too", async () => {
  const silent = await mount()
  for (const name of ["Sound", OFF, ASK]) expect(silent.named(name), name).toBeUndefined()
  await act(async () => root?.unmount())
  const film = await mount(true)
  expect(film.named("Sound")?.getAttribute("aria-pressed")).toBe("false")
  expect(film.named(OFF)).toBeDefined()
  // A picture's contents are not announced, so the control stands beside it.
  expect(film.named(OFF)?.closest("[role='img']")).toBeNull()
})

it("speaks from the start of the chapter when asked, then goes on in silence", async () => {
  const film = await mount(true)
  await film.see(1)
  await film.at(8)
  expect(film.video()?.muted).toBe(true)
  expect(film.video()?.getAttribute("src")).not.toBe(VOICE)

  await film.click(OFF)
  expect(film.video()?.getAttribute("src")).toBe(VOICE)
  expect(film.video()?.muted).toBe(false)
  expect(film.video()?.loop).toBe(false)
  expect(time).toBeCloseTo(5, 1)
  expect(playing).toBe(true)
  expect(film.named(ON)).toBeDefined()
  expect(film.named("Sound")?.getAttribute("aria-pressed")).toBe("true")

  play.mockClear()
  await film.fire("ended")
  expect(film.named("Sound")?.getAttribute("aria-pressed")).toBe("false")
  expect(film.named(OFF)).toBeDefined()
  expect(film.video()?.muted).toBe(true)
  expect(film.video()?.loop).toBe(true)
  expect(play).toHaveBeenCalled()
})

it("speaks from the beginning when it has not played yet", async () => {
  loaded = false
  const film = await mount(true)
  await film.click(OFF)
  loaded = true
  await film.fire("loadedmetadata")
  expect(time).toBe(0)
})

it("turns off where it is, from either control", async () => {
  const film = await mount(true)
  await film.see(1)
  await film.click("Sound")
  await film.at(8)
  await film.click(ON)
  expect(time).toBe(8)
  expect(film.video()?.muted).toBe(true)
  expect(playing).toBe(true)
  expect(film.named("Sound")?.getAttribute("aria-pressed")).toBe("false")
})

it("keeps the sound as it is when a chapter is picked", async () => {
  const film = await mount(true)
  await film.see(1)
  await film.click("Change")
  expect(film.video()?.muted).toBe(true)
  await film.click(OFF)
  await film.click("Folder")
  expect(film.video()?.muted).toBe(false)
  expect(film.named(ON)).toBeDefined()
})

it("plays a paused film when sound is asked for", async () => {
  const film = await mount(true)
  await film.see(1)
  await film.press()
  expect(playing).toBe(false)
  await film.click("Sound")
  expect(playing).toBe(true)
  expect(film.button()?.getAttribute("aria-label")).toBe("Pause the film")
})

it("waits off screen, and goes on as the visitor left it", async () => {
  const film = await mount(true)
  await film.see(1)
  await film.click("Sound")
  await film.at(8)
  await film.see(0)
  expect(playing).toBe(false)
  await film.see(1)
  expect(playing).toBe(true)
  expect(time).toBe(8)
  expect(film.video()?.muted).toBe(false)
  // The choice goes with the page, so the next one opens silent.
  await act(async () => root?.unmount())
  const next = await mount(true)
  await next.see(1)
  expect(next.video()?.muted).toBe(true)
})

it("goes back to the silent film, at the same place, when the narrated one cannot load", async () => {
  const film = await mount(true)
  await film.see(1)
  await film.at(8)
  loaded = false
  await film.click("Sound")
  await film.fire("error")
  expect(film.named("Sound")).toBeUndefined()
  expect(film.named(OFF)).toBeUndefined()
  expect(film.video()?.getAttribute("src")).toBe("/media/home/save-to-running-wide.mp4")
  expect(playing).toBe(true)
  loaded = true
  await film.fire("loadedmetadata")
  expect(time).toBeCloseTo(5, 1)
})

it("plays once with sound, on request, under reduced motion", async () => {
  await media.change({ [REDUCE]: true })
  const film = await mount(true)
  await film.see(1)
  expect(play).not.toHaveBeenCalled()
  await film.click(ASK)
  await film.fire("playing")
  expect(playing).toBe(true)
  expect(film.video()?.muted).toBe(false)
  expect(film.video()?.hasAttribute("data-ready")).toBe(true)
  await film.at(9.5)
  await film.fire("ended")
  expect(playing).toBe(false)
  expect(film.video()?.hasAttribute("data-ready")).toBe(false)
  // Asked again, it starts over rather than in its last chapter.
  await film.click(ASK)
  expect(time).toBe(0)
  expect(film.chapter()).toBe("Folder")
})
