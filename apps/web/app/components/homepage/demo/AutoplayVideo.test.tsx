// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { REDUCE } from "../motion/media"
import { type MediaStub, stubMatchMedia } from "../motion/media-stub"
import { AutoplayVideo } from "./AutoplayVideo"

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

/** jsdom has no IntersectionObserver; this one lets a test scroll the video in and out. */
class FakeIntersectionObserver {
  static latest: FakeIntersectionObserver | undefined
  readonly callback: IntersectionObserverCallback
  readonly options: IntersectionObserverInit | undefined
  target: Element | undefined
  constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
    this.callback = callback
    this.options = options
    FakeIntersectionObserver.latest = this
  }
  observe(target: Element) {
    this.target = target
  }
  disconnect() {}
}

let root: Root | undefined
let media: MediaStub
let hidden = false

beforeEach(() => {
  FakeIntersectionObserver.latest = undefined
  hidden = false
  media = stubMatchMedia({ [REDUCE]: false })
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden)
  vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver)
  // jsdom implements neither; each flips `paused` and fires its event, as a browser does.
  vi.spyOn(HTMLMediaElement.prototype, "paused", "get").mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    return (this as HTMLMediaElement & { _playing?: boolean })._playing !== true
  })
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    ;(this as HTMLMediaElement & { _playing?: boolean })._playing = true
    this.dispatchEvent(new Event("play"))
    return Promise.resolve()
  })
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    ;(this as HTMLMediaElement & { _playing?: boolean })._playing = false
    this.dispatchEvent(new Event("pause"))
  })
})
afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  media.restore()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const mount = async () => {
  const container = document.createElement("div")
  document.body.append(container)
  root = createRoot(container)
  await act(async () =>
    root?.render(
      <AutoplayVideo
        poster="/poster.webp"
        width={1440}
        height={810}
        ariaLabel="demo"
        file="/demo.mp4"
      >
        <source src="/demo.webm" type="video/webm" />
        <source src="/demo.mp4" type="video/mp4" />
      </AutoplayVideo>,
    ),
  )
  const video = container.querySelector("video") as HTMLVideoElement
  const scroll = (inView: boolean) =>
    act(async () => {
      const observer = FakeIntersectionObserver.latest
      observer?.callback(
        [{ isIntersecting: inView, target: video } as unknown as IntersectionObserverEntry],
        observer as unknown as IntersectionObserver,
      )
    })
  const showTab = (front: boolean) =>
    act(async () => {
      hidden = !front
      document.dispatchEvent(new Event("visibilitychange"))
    })
  return { container, video, scroll, showTab }
}

it("waits off screen, then plays muted once half of it is in view", async () => {
  const { video, scroll } = await mount()
  expect(FakeIntersectionObserver.latest?.options?.threshold).toBe(0.5)
  expect(video.getAttribute("preload")).toBe("none")
  // The poster stays clear of the browser's controls until the video plays.
  expect(video.hasAttribute("controls")).toBe(false)
  expect(video.play).not.toHaveBeenCalled()
  await scroll(true)
  expect(video.hasAttribute("controls")).toBe(true)
  expect(video.parentElement?.querySelector("button")).toBeNull()
  expect(video.play).toHaveBeenCalledTimes(1)
  expect(video.muted).toBe(true)
})

it("pauses when it scrolls away and resumes when it comes back", async () => {
  const { video, scroll } = await mount()
  await scroll(true)
  await scroll(false)
  expect(video.paused).toBe(true)
  await scroll(true)
  expect(video.play).toHaveBeenCalledTimes(2)
  expect(video.paused).toBe(false)
})

it("stays paused after the visitor pauses it, until they play it again", async () => {
  const { video, scroll } = await mount()
  await scroll(true)
  await act(async () => video.pause())
  await scroll(false)
  await scroll(true)
  expect(video.play).toHaveBeenCalledTimes(1)
  // Pressing play hands it back: it pauses and resumes with the scroll again.
  await act(async () => video.play())
  await scroll(false)
  await scroll(true)
  expect(video.play).toHaveBeenCalledTimes(3)
})

it("does not start over after it plays to the end", async () => {
  const { video, scroll } = await mount()
  await scroll(true)
  await act(async () => {
    ;(video as HTMLVideoElement & { _playing?: boolean })._playing = false
    video.dispatchEvent(new Event("pause"))
    video.dispatchEvent(new Event("ended"))
  })
  await scroll(false)
  await scroll(true)
  expect(video.play).toHaveBeenCalledTimes(1)
})

it("pauses in a hidden tab, whoever paused it, and resumes in front", async () => {
  const { video, scroll, showTab } = await mount()
  await scroll(true)
  await showTab(false)
  expect(video.paused).toBe(true)
  await showTab(true)
  expect(video.paused).toBe(false)
  // A browser that pauses background video first has not spoken for the visitor.
  hidden = true
  await act(async () => video.pause())
  await showTab(false)
  await showTab(true)
  expect(video.paused).toBe(false)
  // The visitor's own pause outlasts the trip.
  await act(async () => video.pause())
  await showTab(false)
  await showTab(true)
  expect(video.paused).toBe(true)
})

it("never plays by itself when the visitor prefers reduced motion", async () => {
  await media.change({ [REDUCE]: true })
  const { video, scroll } = await mount()
  await scroll(true)
  expect(video.play).not.toHaveBeenCalled()
})

it("follows the motion preference as it changes, but not over a press of Play", async () => {
  const { video, scroll } = await mount()
  await scroll(true)
  await act(async () => media.change({ [REDUCE]: true }))
  expect(video.paused).toBe(true)
  await act(async () => media.change({ [REDUCE]: false }))
  expect(video.paused).toBe(false)
  await act(async () => media.change({ [REDUCE]: true }))
  // The browser's own play control.
  await act(async () => video.play())
  await scroll(false)
  await scroll(true)
  expect(video.paused).toBe(false)
})

it("keeps the poster and links the file when no source loads", async () => {
  const { container, video, scroll } = await mount()
  await scroll(true)
  const [first, last] = video.querySelectorAll("source")
  await act(async () => first?.dispatchEvent(new Event("error")))
  expect(container.querySelector("a")).toBeNull()
  await act(async () => last?.dispatchEvent(new Event("error")))
  expect(container.querySelector("a")?.getAttribute("href")).toBe("/demo.mp4")
  expect(container.textContent).toContain("The demo video did not load.")
  expect(video.hasAttribute("controls")).toBe(false)
  expect(container.querySelector("button")).toBeNull()
  expect(video.getAttribute("poster")).toBe("/poster.webp")
  await scroll(false)
  await scroll(true)
  expect(video.play).toHaveBeenCalledTimes(1)
})

it("plays from its one button, then hands focus and the controls to the video", async () => {
  await media.change({ [REDUCE]: true })
  const { video } = await mount()
  const button = video.parentElement?.querySelector("button")
  expect(button?.textContent).toContain("Play the demo")
  button?.focus()
  await act(async () => button?.click())
  expect(video.play).toHaveBeenCalledTimes(1)
  expect(video.hasAttribute("controls")).toBe(true)
  expect(video.parentElement?.querySelector("button")).toBeNull()
  expect(document.activeElement).toBe(video)
})
