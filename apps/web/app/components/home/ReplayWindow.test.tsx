// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { type AnimateStub, stubAnimate } from "../homepage/motion/animate-stub"
import { REDUCE } from "../homepage/motion/media"
import { type MediaStub, stubMatchMedia } from "../homepage/motion/media-stub"
import { AppWindow } from "./AppWindow"
import { RUN } from "./ReplayWindow"

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | undefined
let media: MediaStub
let motion: AnimateStub
let hidden = false
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
  hidden = false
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
  vi.restoreAllMocks()
})

async function mount() {
  const container = document.createElement("div")
  document.body.replaceChildren(container)
  root = createRoot(container)
  await act(async () => root?.render(<AppWindow replay />))
  const button = container.querySelector("button")
  const texts = (selector: string) =>
    [...container.querySelectorAll(selector)].map((node) => node.textContent)
  return {
    button,
    picture: () => container.querySelector("[role='img']")?.outerHTML,
    /** The plan's states, the line under the step at work, and what else the step changed. */
    shown: () => ({
      plan: [...container.querySelectorAll("[data-state]")].map((node) =>
        node.getAttribute("data-state"),
      ),
      doing: texts("[data-part^='doing ']").join(),
      replied: container.querySelector("[data-part='reply']") !== null,
      tested: texts("[data-part='npm test']").join(),
      asked: container.querySelector("[data-card]") !== null,
    }),
    caption: () => container.querySelector("[data-line]")?.textContent,
    status: () => container.querySelector("[role='status']")?.textContent,
    wait: (ms: number) => act(async () => vi.advanceTimersByTime(ms)),
    showTab: (front: boolean) =>
      act(async () => {
        hidden = !front
        document.dispatchEvent(new Event("visibilitychange"))
      }),
    replay: () => act(async () => button?.click()),
  }
}

const [first, second] = RUN
if (!first || !second) throw new Error("The run has no steps.")
const START = {
  plan: ["running", "todo", "todo", "todo"],
  doing: "Working",
  replied: false,
  tested: "",
  asked: false,
}
const TESTING = { plan: ["done", "done", "running", "todo"], replied: true }

it("opens on the picture the download page shows, and never plays by itself", async () => {
  const still = document.createElement("div")
  still.innerHTML = renderToStaticMarkup(<AppWindow />)
  expect(still.querySelector("button, [role='status']")).toBeNull()
  const view = await mount()
  expect(view.picture()).toBe(still.innerHTML)
  await view.wait(60_000)
  expect(view.picture()).toBe(still.innerHTML)
  expect(view.status()).toBe("")
  expect(motion.started).toHaveLength(0)
})

it("steps through the run and ends in the picture it started from", async () => {
  const view = await mount()
  const finished = view.picture()
  view.button?.focus()
  await view.replay()
  const seen = [view.shown()]
  for (const { hold } of RUN.slice(0, -1)) {
    expect(view.status()).toBe("")
    await view.wait(hold)
    seen.push(view.shown())
  }
  expect(seen).toEqual([
    START,
    {
      ...START,
      plan: ["done", "running", "todo", "todo"],
      doing: "Editing greet.ts0:00",
    },
    { ...START, plan: ["done", "running", "todo", "todo"], replied: true },
    { ...TESTING, doing: "npm test0:00", tested: "0:00npm test", asked: false },
    { ...TESTING, doing: "npm test0:14", tested: "0:14npm test", asked: false },
    { ...TESTING, doing: "npm test0:27", tested: "0:27npm test", asked: false },
    { ...TESTING, doing: "npm test0:41", tested: "0:41npm test", asked: true },
  ])
  expect(view.picture()).toBe(finished)
  expect(view.status()).toBe("The run has finished replaying.")
  expect(document.activeElement).toBe(view.button)
  await view.wait(60_000)
  expect(view.picture()).toBe(finished)
})

it("counts the threads and tasks it shows at every step", async () => {
  const view = await mount()
  await view.replay()
  const counts = () => {
    const picture = document.querySelector("[role='img']")
    const tiles = [...(picture?.textContent ?? "").matchAll(/(\d)(Need you|Working|Finished)/g)]
    return {
      tiles: tiles.map((match) => Number(match[1])),
      tasks: Number(picture?.textContent?.match(/(\d) running/)?.[1]),
      rows: [...(picture?.querySelectorAll("[data-thread]") ?? [])].filter((row) =>
        row.textContent?.endsWith(", working"),
      ).length,
    }
  }
  expect(counts()).toEqual({ tiles: [1, 3, 1], tasks: 3, rows: 3 })
  for (const { hold } of RUN.slice(0, -1)) await view.wait(hold)
  expect(counts()).toEqual({ tiles: [2, 2, 1], tasks: 4, rows: 2 })
})

it("begins again when pressed during a run, with the first step held in full", async () => {
  const view = await mount()
  await view.replay()
  await view.wait(first.hold)
  await view.wait(second.hold)
  expect(view.shown().replied).toBe(true)
  await view.replay()
  expect(view.shown()).toEqual(START)
  await view.wait(first.hold - 1)
  // Pressed on the first step, it holds that step afresh.
  await view.replay()
  await view.wait(first.hold - 1)
  expect(view.shown()).toEqual(START)
  await view.wait(1)
  expect(view.caption()).toBe(second.caption)
})

it("holds its step while the tab is hidden", async () => {
  const view = await mount()
  await view.replay()
  await view.showTab(false)
  await view.wait(60_000)
  expect(view.shown()).toEqual(START)
  await view.showTab(true)
  await view.wait(first.hold)
  expect(view.caption()).toBe(second.caption)
})

it("moves with transform and opacity only, for 150 to 400ms", async () => {
  const view = await mount()
  await view.replay()
  for (const { hold } of RUN.slice(0, -1)) await view.wait(hold)
  expect(motion.started.length).toBeGreaterThan(0)
  for (const { from, to, options } of motion.started) {
    for (const property of [...Object.keys(from), ...Object.keys(to)])
      expect(["opacity", "transform"]).toContain(property)
    const total = Number(options.duration) + (options.delay ?? 0)
    expect(total).toBeGreaterThanOrEqual(150)
    expect(total).toBeLessThanOrEqual(400)
  }
})

it("still replays under reduced motion, without animating", async () => {
  media.restore()
  media = stubMatchMedia({ [REDUCE]: true })
  const view = await mount()
  const finished = view.picture()
  await view.replay()
  expect(view.shown()).toEqual(START)
  for (const { hold } of RUN.slice(0, -1)) await view.wait(hold)
  expect(view.picture()).toBe(finished)
  expect(motion.started).toHaveLength(0)
})

it("stops its timer and its motion when it unmounts", async () => {
  const view = await mount()
  await view.replay()
  await view.wait(first.hold)
  expect(vi.getTimerCount()).toBe(1)
  expect(motion.live().length).toBeGreaterThan(0)
  await act(async () => root?.unmount())
  expect(vi.getTimerCount()).toBe(0)
  expect(motion.live()).toHaveLength(0)
})
