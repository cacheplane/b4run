// @vitest-environment jsdom
import { act } from "react"
import { hydrateRoot, type Root } from "react-dom/client"
import { renderToString } from "react-dom/server"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { type AnimateStub, stubAnimate } from "../homepage/motion/animate-stub"
import { REDUCE } from "../homepage/motion/media"
import { type MediaStub, stubMatchMedia } from "../homepage/motion/media-stub"
import { ApprovalDemo } from "./ApprovalDemo"

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root | undefined
let media: MediaStub
let animate: AnimateStub
beforeEach(() => {
  animate = stubAnimate()
})
afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  media.restore()
  animate.restore()
  vi.restoreAllMocks()
})

async function mount(reduce = false) {
  media = stubMatchMedia({ [REDUCE]: reduce })
  const container = document.createElement("div")
  container.innerHTML = renderToString(<ApprovalDemo />)
  document.body.replaceChildren(container)
  const onRecoverableError = vi.fn()
  await act(async () => {
    root = hydrateRoot(container, <ApprovalDemo />, { onRecoverableError })
  })
  expect(onRecoverableError).not.toHaveBeenCalled()
  const active = () => container.querySelector('[data-layer][data-active="true"]')
  return {
    press: (selector: string) =>
      act(async () => container.querySelector<HTMLButtonElement>(selector)?.click()),
    layer: () => active()?.getAttribute("data-layer"),
    threads: () =>
      [...(active()?.querySelectorAll("[data-thread]") ?? [])].map((row) => row.textContent),
    tiles: () =>
      [...container.querySelectorAll("div")]
        .map((node) => node.textContent ?? "")
        .filter((text) => /^\d(Need you|Working|Finished)$/.test(text)),
    status: () => container.querySelector('[role="status"]')?.textContent,
    again: () => container.querySelector<HTMLElement>('[data-action="again"]'),
    hiddenAreInert: () =>
      [...container.querySelectorAll('[data-layer]:not([data-active="true"])')].every(
        (node) => node.getAttribute("aria-hidden") === "true" && node.hasAttribute("inert"),
      ),
  }
}

it("waits on one request, with buttons that work once it runs", async () => {
  const view = await mount()
  expect(view.layer()).toBe("asking")
  expect(view.tiles()).toEqual(["1Need you", "2Working", "1Finished"])
  expect(document.querySelector<HTMLButtonElement>('[data-answer="allow"]')?.disabled).toBe(false)
  expect(view.hiddenAreInert()).toBe(true)
  // Nothing to ask again yet, so a line stands in the button's row.
  expect(view.again()).toBeNull()
  expect(document.body.textContent).toContain("Choose an answer")
  // Loading the page moves neither focus nor pixels.
  expect(document.activeElement).toBe(document.body)
  expect(view.status()).toBe("")
  expect(animate.started).toEqual([])
})

it.each([
  ["allow", /^Allowed once\./],
  ["deny", /^Denied\./],
])("%s ends the wait: the thread goes back to working", async (answer, status) => {
  const view = await mount()
  await view.press(`[data-answer="${answer}"]`)
  expect(view.tiles()).toEqual(["0Need you", "3Working", "1Finished"])
  expect(view.threads().slice(0, 2)).toEqual([
    "Hub retention question, finished",
    "Run the migration, working",
  ])
  expect(view.status()).toMatch(status)
  expect(document.activeElement).toBe(view.again())
  expect(view.hiddenAreInert()).toBe(true)

  await view.press('[data-action="again"]')
  expect(view.layer()).toBe("asking")
  expect(view.tiles()[0]).toBe("1Need you")
  expect(document.activeElement?.textContent).toBe("Allow once")
})

it("hides the card without answering: the thread still needs you", async () => {
  const view = await mount()
  await view.press('[data-answer="hide"]')
  expect(view.tiles()).toEqual(["1Need you", "2Working", "1Finished"])
  expect(view.threads()[0]).toBe("Run the migration, needs you")
  expect(view.status()).toContain("still needs you")
})

it("moves with opacity and transform for under half a second, and not under reduced motion", async () => {
  const view = await mount()
  await view.press('[data-answer="allow"]')
  expect(animate.live().length).toBeGreaterThan(0)
  for (const { to, options } of animate.live()) {
    expect(["opacity", "transform", "visibility"]).toEqual(expect.arrayContaining(Object.keys(to)))
    expect(Number(options.duration) + Number(options.delay)).toBeLessThan(500)
  }
  await act(async () => media.change({ [REDUCE]: true }))
  expect(animate.live()).toEqual([])
  await view.press('[data-action="again"]')
  expect(animate.live()).toEqual([])
  expect(view.layer()).toBe("asking")
})
