// @vitest-environment jsdom
import { act } from "react"
import { hydrateRoot, type Root } from "react-dom/client"
import { renderToStaticMarkup, renderToString } from "react-dom/server"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { type AnimateStub, stubAnimate } from "../homepage/motion/animate-stub"
import { REDUCE } from "../homepage/motion/media"
import { type MediaStub, stubMatchMedia } from "../homepage/motion/media-stub"
import { AppWindow } from "./AppWindow"
import { LEAD, RUN } from "./LiveWindow"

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
let motion: AnimateStub
let hidden = false
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
  hidden = false
  FakeIntersectionObserver.latest = undefined
  vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver)
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden)
  media = stubMatchMedia({ [REDUCE]: false })
  motion = stubAnimate()
})
afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  motion.restore()
  media.restore()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const HOLDS = RUN.slice(0, -1).map(({ hold }) => hold)
const REST = RUN.at(-1)?.hold ?? 0

async function mount() {
  const container = document.createElement("div")
  container.innerHTML = renderToString(<AppWindow live />)
  document.body.replaceChildren(container)
  await act(async () => {
    root = hydrateRoot(container, <AppWindow live />)
  })
  const button = container.querySelector("button")
  const wait = (ms: number) => act(async () => vi.advanceTimersByTime(ms))
  return {
    button,
    picture: () => container.querySelector("[role='img']")?.outerHTML,
    shown: () => ({
      plan: [...container.querySelectorAll("[data-state]")]
        .map((node) => node.getAttribute("data-state"))
        .join(" "),
      doing: container.querySelector("[data-part^='doing ']")?.textContent,
      missing: ["replied", "tested", "asked"].filter((name) =>
        container.querySelector(`[data-un${name}]`),
      ),
    }),
    wait,
    /** From the finished picture to the finished picture. */
    run: async () => {
      for (const hold of HOLDS) await wait(hold)
    },
    /** As Chromium reports an element that is `display: none`. */
    hide: () =>
      act(async () => {
        const observer = FakeIntersectionObserver.latest
        const entry = { intersectionRatio: 0, intersectionRect: { height: 0 } }
        observer?.callback(
          [{ ...entry, rootBounds: { height: 0 } } as IntersectionObserverEntry],
          observer as unknown as IntersectionObserver,
        )
      }),
    see: (ratio: number) =>
      act(async () => {
        const observer = FakeIntersectionObserver.latest
        if (!observer?.connected) return
        const entry = {
          intersectionRatio: ratio,
          intersectionRect: { height: ratio * 720 },
          rootBounds: { height: 900 },
        }
        observer.callback(
          [entry as IntersectionObserverEntry],
          observer as unknown as IntersectionObserver,
        )
      }),
    showTab: (front: boolean) =>
      act(async () => {
        hidden = !front
        document.dispatchEvent(new Event("visibilitychange"))
      }),
    press: () => act(async () => button?.click()),
  }
}

const FIRST = {
  plan: "running todo todo todo",
  doing: "Working",
  missing: ["replied", "tested", "asked"],
}
const SECOND = { ...FIRST, plan: "done running todo todo", doing: "Editing greet.ts0:00" }

it("opens on the picture the download page shows, which has no control", async () => {
  const still = document.createElement("div")
  still.innerHTML = renderToStaticMarkup(<AppWindow />)
  expect(still.querySelector("button, [data-playing]")).toBeNull()
  const view = await mount()
  const clean = document.createElement("div")
  clean.innerHTML = renderToStaticMarkup(<AppWindow live />)
  expect(clean.querySelector("[role='img']")?.outerHTML).toBe(still.innerHTML)
  // Until enough of it is on screen it stays there.
  await view.see(0.3)
  await view.wait(60_000)
  expect(view.shown().missing).toEqual([])
  expect(motion.started).toHaveLength(0)
})

it("does nothing while the page shows something else in its place", async () => {
  const view = await mount()
  await view.hide()
  await view.wait(60_000)
  expect(view.shown().missing).toEqual([])
  expect(document.querySelector("[data-playing]")).toBeNull()
})

it("starts by itself, plays through, rests on the finished picture and starts again", async () => {
  const view = await mount()
  const finished = view.picture()
  await view.see(0.5)
  await view.wait(LEAD - 1)
  expect(view.picture()).toBe(finished)
  await view.wait(1)
  const seen = [view.shown()]
  for (const hold of HOLDS) {
    await view.wait(hold)
    const now = view.shown()
    if (now.plan !== seen.at(-1)?.plan || now.missing.length !== seen.at(-1)?.missing.length)
      seen.push(now)
  }
  expect(seen).toEqual([
    FIRST,
    SECOND,
    { ...SECOND, doing: "Working", missing: ["tested", "asked"] },
    { plan: "done done running todo", doing: "npm test0:00", missing: ["asked"] },
    { plan: "done done running todo", doing: "npm test0:41", missing: [] },
  ])
  expect(view.picture()).toBe(finished)
  await view.wait(REST - 1)
  expect(view.picture()).toBe(finished)
  await view.wait(1)
  expect(view.shown()).toEqual(FIRST)
  await view.run()
  expect(view.picture()).toBe(finished)
})

it("animates the approval only after the request arrives and clears it on restart", async () => {
  const view = await mount()
  const approving = () => document.querySelector("[data-approving]")
  expect(approving()).toBeNull()
  await view.see(1)
  await view.wait(LEAD)
  for (const hold of HOLDS) {
    expect(approving()).toBeNull()
    await view.wait(hold)
  }
  expect(approving()?.querySelector('[data-tone="ink"] svg')?.getAttribute("aria-hidden")).toBe(
    "true",
  )
  await view.press()
  await view.wait(REST)
  expect(approving()).not.toBeNull()
  await view.press()
  await view.wait(LEAD)
  expect(approving()).not.toBeNull()
  await view.wait(REST - LEAD)
  expect(approving()).toBeNull()
})

it("counts the threads and tasks it shows", async () => {
  const view = await mount()
  await view.see(1)
  const counts = () => {
    const picture = document.querySelector("[role='img']")
    const text = picture?.textContent ?? ""
    return {
      tiles: [...text.matchAll(/(\d)(?:Need you|Working|Finished)/g)].map((m) => Number(m[1])),
      tasks: Number(text.match(/(\d) running/)?.[1]),
      rows: [...(picture?.querySelectorAll("[data-thread]") ?? [])].filter((row) =>
        row.textContent?.endsWith(", working"),
      ).length,
    }
  }
  await view.wait(LEAD)
  expect(counts()).toEqual({ tiles: [1, 3, 1], tasks: 3, rows: 3 })
  await view.run()
  expect(counts()).toEqual({ tiles: [2, 2, 1], tasks: 4, rows: 2 })
})

it("pauses and plays from the same step, with a name that says which", async () => {
  const view = await mount()
  await view.see(1)
  await view.wait(LEAD)
  view.button?.focus()
  expect(view.button?.getAttribute("aria-label")).toBe("Pause the animation")
  await view.press()
  expect(view.button?.getAttribute("aria-label")).toBe("Play the animation")
  expect(document.querySelector("[data-playing]")).toBeNull()
  // Coming back into view does not undo it.
  await view.see(0)
  await view.see(1)
  await view.wait(60_000)
  expect(view.shown()).toEqual(FIRST)
  await view.press()
  expect(document.querySelector("[data-playing]")).not.toBeNull()
  expect(document.activeElement).toBe(view.button)
  await view.wait(HOLDS[0] ?? 0)
  expect(view.shown()).toEqual(SECOND)
})

it("holds its step off screen and in a hidden tab, then goes on", async () => {
  const view = await mount()
  await view.see(1)
  await view.wait(LEAD)
  await view.see(0.2)
  await view.wait(60_000)
  expect(view.shown()).toEqual(FIRST)
  await view.see(1)
  await view.showTab(false)
  await view.wait(60_000)
  expect(view.shown()).toEqual(FIRST)
  await view.showTab(true)
  await view.wait(HOLDS[0] ?? 0)
  expect(view.shown()).toEqual(SECOND)
})

it("moves with transform and opacity only, for 150 to 400ms", async () => {
  const view = await mount()
  await view.see(1)
  await view.wait(LEAD)
  await view.run()
  expect(motion.started.length).toBeGreaterThan(0)
  for (const { from, to, options } of motion.started) {
    for (const property of [...Object.keys(from), ...Object.keys(to)])
      expect(["opacity", "transform"]).toContain(property)
    const total = Number(options.duration) + (options.delay ?? 0)
    expect(total).toBeGreaterThanOrEqual(150)
    expect(total).toBeLessThanOrEqual(400)
  }
})

it("is still under reduced motion, and goes to the finished picture if it is switched on", async () => {
  const view = await mount()
  const finished = view.picture()
  await view.see(1)
  await view.wait(LEAD)
  expect(view.shown()).toEqual(FIRST)
  // The stub waits on a real timer.
  vi.useRealTimers()
  await act(async () => media.change({ [REDUCE]: true }))
  expect(view.picture()).toBe(finished)
  expect(document.querySelector("[data-playing]")).toBeNull()
  expect(motion.live()).toHaveLength(0)
  expect(document.querySelector("[data-approving]")).toBeNull()
})

it("stops its timer, its motion and its observer when it unmounts", async () => {
  const view = await mount()
  await view.see(1)
  await view.wait(LEAD)
  await view.wait(HOLDS[0] ?? 0)
  expect(vi.getTimerCount()).toBe(1)
  expect(motion.live().length).toBeGreaterThan(0)
  await act(async () => root?.unmount())
  expect(vi.getTimerCount()).toBe(0)
  expect(motion.live()).toHaveLength(0)
  expect(FakeIntersectionObserver.latest?.connected).toBe(false)
})
