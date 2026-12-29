// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { renderToString } from "react-dom/server"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { REDUCE } from "../homepage/motion/media"
import { type MediaStub, stubMatchMedia } from "../homepage/motion/media-stub"
import { SyncDemo } from "./SyncDemo"

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

class FakeIntersectionObserver {
  static latest: FakeIntersectionObserver | undefined
  connected = true
  constructor(readonly callback: IntersectionObserverCallback) {
    FakeIntersectionObserver.latest = this
  }
  observe() {}
  disconnect() {
    this.connected = false
  }
}

let root: Root | undefined
let media: MediaStub
let hidden = false
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
  hidden = false
  FakeIntersectionObserver.latest = undefined
  vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver)
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden)
  media = stubMatchMedia({ [REDUCE]: false })
})
afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  media.restore()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function mount() {
  const container = document.createElement("div")
  document.body.replaceChildren(container)
  root = createRoot(container)
  await act(async () => root?.render(<SyncDemo />))
  return {
    shown: () =>
      container
        .querySelector('[data-step][data-active="true"]')
        ?.textContent?.replaceAll("\u00a0", " "),
    see: (ratio: number) =>
      act(async () => {
        const observer = FakeIntersectionObserver.latest
        if (!observer?.connected) return
        observer.callback(
          [{ isIntersecting: ratio > 0, intersectionRatio: ratio } as IntersectionObserverEntry],
          observer as unknown as IntersectionObserver,
        )
      }),
    wait: (ms: number) => act(async () => vi.advanceTimersByTime(ms)),
    showTab: (front: boolean) =>
      act(async () => {
        hidden = !front
        document.dispatchEvent(new Event("visibilitychange"))
      }),
    replay: () =>
      act(async () => container.querySelector<HTMLButtonElement>("[data-action]")?.click()),
  }
}

const BEFORE = /^Saved · Generation 11/
const WAITING = /^Waiting to sync · Generation 11 .*Waiting for a stable project/
const AFTER = /^Saved · Generation 12/

it("ends where the server drew it: the edit saved as generation 12", () => {
  const container = document.createElement("div")
  container.innerHTML = renderToString(<SyncDemo />)
  expect(container.querySelector('[data-active="true"]')?.textContent).toContain(
    "Generation\u00a012",
  )
})

it("rewinds out of view, plays once when half of it shows, and stays at the end", async () => {
  const view = await mount()
  await view.see(0)
  expect(view.shown()).toMatch(BEFORE)
  await view.see(0.2)
  await view.wait(9000)
  expect(view.shown()).toMatch(BEFORE)
  await view.see(0.6)
  await view.wait(1200)
  expect(view.shown()).toMatch(WAITING)
  await view.wait(2000)
  expect(view.shown()).toMatch(AFTER)
  await view.see(0)
  await view.see(1)
  await view.wait(9000)
  expect(view.shown()).toMatch(AFTER)
  // Only the visitor runs it again.
  await view.replay()
  expect(view.shown()).toMatch(BEFORE)
  await view.wait(1200)
  await view.wait(2000)
  expect(view.shown()).toMatch(AFTER)
})

it("holds its step while the tab is hidden", async () => {
  const view = await mount()
  await view.see(0)
  await view.see(1)
  await view.showTab(false)
  await view.wait(9000)
  expect(view.shown()).toMatch(BEFORE)
  await view.showTab(true)
  await view.wait(1200)
  expect(view.shown()).toMatch(WAITING)
})

it("never rewinds a picture that is already on screen", async () => {
  const view = await mount()
  await view.see(0.7)
  await view.wait(9000)
  expect(view.shown()).toMatch(AFTER)
})

it("stays at the end under reduced motion, and goes there if it is switched on", async () => {
  const view = await mount()
  await view.see(0)
  await view.see(1)
  vi.useRealTimers()
  await act(async () => media.change({ [REDUCE]: true }))
  expect(view.shown()).toMatch(AFTER)
  await act(async () => root?.unmount())
  FakeIntersectionObserver.latest = undefined
  const still = await mount()
  expect(FakeIntersectionObserver.latest).toBeUndefined()
  expect(still.shown()).toMatch(AFTER)
})
