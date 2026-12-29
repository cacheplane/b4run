// @vitest-environment jsdom
import { act } from "react"
import { createRoot, hydrateRoot, type Root } from "react-dom/client"
import { renderToString } from "react-dom/server"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { type AnimateStub, stubAnimate } from "../motion/animate-stub"
import { REDUCE } from "../motion/media"
import { type MediaStub, stubMatchMedia } from "../motion/media-stub"
import { checklist, describeToggle } from "./checklist"
import { LastMile } from "./LastMile"
import { ProductionChecklist } from "./ProductionChecklist"

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root | undefined
let media: MediaStub | undefined
let animate: AnimateStub
beforeEach(() => {
  animate = stubAnimate()
})
afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  vi.restoreAllMocks()
  media?.restore()
  media = undefined
  animate.restore()
})

const [first, second] = checklist
if (!first || !second) throw new Error("The checklist has items")

function query(container: Element) {
  const q = <T extends Element>(selector: string) => {
    const match = container.querySelector<T>(selector)
    if (!match) throw new Error(`No ${selector}`)
    return match
  }
  return {
    q,
    pressed: () =>
      [...container.querySelectorAll("[data-toggle]")].map((node) =>
        node.getAttribute("aria-pressed"),
      ),
    live: () => container.querySelector('[aria-live="polite"]')?.textContent,
    face: (id: string, face: "chore" | "handled") =>
      q<HTMLElement>(`[data-item="${id}"] [data-face="${face}"]`),
  }
}

async function mount(reduce: boolean) {
  media = stubMatchMedia({ [REDUCE]: reduce })
  const container = document.createElement("div")
  document.body.replaceChildren(container)
  root = createRoot(container)
  await act(async () => root?.render(<ProductionChecklist />))
  const view = query(container)
  return {
    ...view,
    container,
    toggle: (id: string) =>
      act(async () => view.q<HTMLButtonElement>(`[data-toggle="${id}"]`).click()),
  }
}

it("renders every tile turned over on the server, so each answer is in the page", () => {
  const container = document.createElement("div")
  container.innerHTML = renderToString(<LastMile />)
  const view = query(container)
  expect(container.querySelector("section#last-mile")?.getAttribute("aria-labelledby")).toBe(
    "last-mile-title",
  )
  expect(view.pressed()).toEqual(checklist.map(() => "true"))
  for (const item of checklist) {
    const answer = view.face(item.id, "handled")
    expect(answer.getAttribute("data-active"), item.id).toBe("true")
    expect(answer.hasAttribute("inert"), item.id).toBe(false)
    expect(answer.textContent, item.id).toContain(item.handledBy)
    expect(answer.textContent, item.id).toContain(item.code)
    expect(answer.querySelector("a")?.getAttribute("href"), item.id).toBe(item.docsHref)
    const chore = view.face(item.id, "chore")
    expect(chore.getAttribute("aria-hidden"), item.id).toBe("true")
    expect(chore.hasAttribute("inert"), item.id).toBe(true)
  }
  expect(container.querySelector("[style]")).toBeNull()
  expect(container.textContent).not.toMatch(/of 12|Handled\./)
  expect(view.live()).toBe("")
})

it("turns every tile face down once it runs, without announcing anything", async () => {
  const view = await mount(true)
  expect(view.pressed()).toEqual(checklist.map(() => "false"))
  expect(view.face(first.id, "handled").hasAttribute("inert")).toBe(true)
  expect(view.live()).toBe("")
})

it("turns a tile at once and announces each turn once", async () => {
  const view = await mount(true)
  await view.toggle(first.id)
  expect(view.q(`[data-toggle="${first.id}"]`).getAttribute("aria-pressed")).toBe("true")
  expect(view.face(first.id, "handled").getAttribute("data-active")).toBe("true")
  expect(view.face(first.id, "chore").hasAttribute("inert")).toBe(true)
  expect(view.live()).toBe(describeToggle(first, true))
  await view.toggle(first.id)
  expect(view.live()).toBe("Tool schemas closed.")
  // Reduced motion: nothing moves.
  expect(view.container.querySelectorAll("[data-face]").length).toBe(24)
  expect(animate.started).toEqual([])
})

it("swings in the face now showing when motion is on, and the next turn stops the flip", async () => {
  const view = await mount(false)
  const flipping = () => animate.live().map((run) => run.target)
  await view.toggle(first.id)
  expect(flipping()).toEqual([view.face(first.id, "handled")])
  // .faces sets the perspective; the flip must not apply it a second time.
  expect(animate.live()[0]).toMatchObject({
    from: { transform: "rotateY(-90deg)" },
    to: { transform: "rotateY(0deg)" },
    options: { duration: 300 },
  })
  await view.toggle(second.id)
  expect(flipping()).toEqual([view.face(second.id, "handled")])
  // Closing swings the front face in.
  await view.toggle(second.id)
  expect(flipping()).toEqual([view.face(second.id, "chore")])
})

it("stops a flip when reduced motion turns on, or when it unmounts", async () => {
  const view = await mount(false)
  await view.toggle(first.id)
  await act(async () => media?.change({ [REDUCE]: true }))
  expect(animate.live()).toEqual([])
  await view.toggle(second.id)
  expect(animate.live()).toEqual([])
  await act(async () => media?.change({ [REDUCE]: false }))
  await view.toggle(second.id)
  expect(animate.live()).toHaveLength(1)
  await act(async () => root?.unmount())
  root = undefined
  expect(animate.live()).toEqual([])
})

it("keeps focus on the tile's button when a turn would strand it", async () => {
  const view = await mount(true)
  await view.toggle(first.id)
  // Focus on the docs link the next turn hides.
  view.face(first.id, "handled").querySelector("a")?.focus()
  await view.toggle(first.id)
  expect(document.activeElement).toBe(view.q(`[data-toggle="${first.id}"]`))
  // WebKit leaves focus on an ancestor after a click on a button.
  const main = document.createElement("main")
  main.tabIndex = -1
  document.body.replaceChildren(main)
  main.append(view.container)
  main.focus()
  await view.toggle(second.id)
  expect(document.activeElement).toBe(view.q(`[data-toggle="${second.id}"]`))
})

it("moves focus off an answer the first render hides", async () => {
  media = stubMatchMedia({ [REDUCE]: true })
  const container = document.createElement("div")
  container.innerHTML = renderToString(<ProductionChecklist />)
  document.body.replaceChildren(container)
  container.querySelector<HTMLAnchorElement>(`[data-item="${second.id}"] a`)?.focus()
  const onRecoverableError = vi.fn()
  const consoleError = vi.spyOn(console, "error")
  await act(async () => {
    root = hydrateRoot(container, <ProductionChecklist />, { onRecoverableError })
  })
  expect(onRecoverableError).not.toHaveBeenCalled()
  expect(consoleError).not.toHaveBeenCalled()
  expect(document.activeElement).toBe(container.querySelector(`[data-toggle="${second.id}"]`))
})
