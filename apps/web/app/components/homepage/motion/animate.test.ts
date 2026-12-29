// @vitest-environment jsdom
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { afterEach, expect, it } from "vitest"
import { EASE_OUT, play } from "./animate"
import { type AnimateStub, stubAnimate } from "./animate-stub"
import { REDUCE } from "./media"
import { type MediaStub, stubMatchMedia } from "./media-stub"

let media: MediaStub | undefined
let animate: AnimateStub | undefined
afterEach(() => {
  media?.restore()
  animate?.restore()
})

const box = () => document.createElement("div")
const fade = (targets: Element[]) => ({
  targets,
  from: { opacity: 0 },
  to: { opacity: 1 },
  duration: 200,
})

it("runs each step on each target and stops them all together", () => {
  media = stubMatchMedia({ [REDUCE]: false })
  animate = stubAnimate()
  const [first, second] = [box(), box()]
  const stop = play([fade([first, second]), { ...fade([first]), delay: 80 }])
  expect(animate.started.map((run) => [run.target, run.options.delay])).toEqual([
    [first, 0],
    [second, 0],
    [first, 80],
  ])
  expect(animate.started[0]?.options).toMatchObject({ easing: EASE_OUT, fill: "backwards" })
  stop()
  expect(animate.live()).toEqual([])
  expect(first.getAttribute("style")).toBeNull()
})

it("does nothing under reduced motion, and stops when it is switched on", async () => {
  media = stubMatchMedia({ [REDUCE]: true })
  animate = stubAnimate()
  play([fade([box()])])
  expect(animate.started).toEqual([])
  await media.change({ [REDUCE]: false })
  play([fade([box()])])
  expect(animate.live()).toHaveLength(1)
  await media.change({ [REDUCE]: true })
  expect(animate.live()).toEqual([])
})

it("does nothing where the browser has no Web Animations", () => {
  media = stubMatchMedia({ [REDUCE]: false })
  expect(() => play([fade([box()])])()).not.toThrow()
})

it("eases like the --ease-out token", () => {
  const tokens = readFileSync(resolve(import.meta.dirname, "../../../styles/tokens.css"), "utf8")
  expect(tokens).toContain(`--ease-out: ${EASE_OUT};`)
})
