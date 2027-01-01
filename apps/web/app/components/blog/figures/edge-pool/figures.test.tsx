// @vitest-environment jsdom
import { act, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { type MediaStub, stubMatchMedia } from "../../../homepage/motion/media-stub"
import { PoolLifetime } from "./PoolLifetime"
import { PoolScope } from "./PoolScope"

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | undefined
let media: MediaStub
let container: HTMLElement
beforeEach(() => {
  media = stubMatchMedia({})
  container = document.createElement("div")
  document.body.replaceChildren(container)
})
afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  media.restore()
})

async function mount(element: ReactNode) {
  root = createRoot(container)
  await act(async () => root?.render(element))
}
const press = (name: string) =>
  act(async () => {
    const button = [...container.querySelectorAll("button")].find((b) => b.textContent === name)
    if (!button) throw new Error(`no ${name} button`)
    button.click()
  })
const pane = (name: string) =>
  container.querySelector(`[role="group"][aria-label="${name}"]`)?.textContent
const status = () => container.querySelector('[role="status"]')?.textContent

describe("PoolScope", () => {
  const tones = () =>
    [...container.querySelectorAll("li [data-tone]")].map((row) => row.getAttribute("data-tone"))

  it("opens on module scope and the cancelled second request, without JavaScript", () => {
    container.innerHTML = renderToStaticMarkup(<PoolScope />)
    expect(container.querySelector('[aria-checked="true"]')?.textContent).toBe("At module scope")
    expect(tones()).toEqual(["ok", "danger", "danger", "danger"])
    expect(pane("Four requests, one isolate")).toContain("Request twoCancelled 500")
    expect(pane("Inside request two")).toContain("Opened by request one")
    expect(pane("Inside request two")).toContain("your Worker's code had hung")
  })

  it("shows all four answering with a pool per request", async () => {
    await mount(<PoolScope />)
    await press("In each request")
    expect(tones()).toEqual(["ok", "ok", "ok", "ok"])
    expect(pane("Inside request two")).toContain("Opened by request two")
    expect(pane("Inside request two")).toContain("Hello, request two.")
  })

  it("announces the verdict in one live region that stays in the page", async () => {
    await mount(<PoolScope />)
    const live = container.querySelector('[role="status"]')
    expect(live?.textContent).toMatch(/^Request one answers\./)
    await press("In each request")
    expect(container.querySelectorAll('[role="status"]')).toHaveLength(1)
    expect(container.querySelector('[role="status"]')).toBe(live)
    expect(live?.textContent).toMatch(/all four answer\.$/)
  })

  it("names the choice by its question", async () => {
    await mount(<PoolScope />)
    const group = container.querySelector('[role="radiogroup"]')
    const name = document.getElementById(group?.getAttribute("aria-labelledby") ?? "")
    expect(name?.textContent).toBe("Where is the pool created?")
  })
})

describe("PoolLifetime", () => {
  const row = (label: string) => container.querySelector(`[data-row="${label}"]`)
  const current = () => container.querySelector('[aria-current="step"]')?.textContent

  it("opens as the handler returns with the pool still needed, without JavaScript", () => {
    container.innerHTML = renderToStaticMarkup(<PoolLifetime />)
    expect(current()).toMatch(/^The handler returns a Response \d+ ms$/)
    expect(row("Handler")?.textContent).toBe("Handler Returned")
    expect(row("Response body")?.textContent).toBe("Response body Still streaming")
    expect(row("Pool")?.textContent).toMatch(/^Pool Open, used \d+ more times$/)
    expect(row("Pool")?.getAttribute("data-tone")).toBe("highlight")
  })

  it("closes the pool only on the last step", async () => {
    await mount(<PoolLifetime />)
    await press("Next")
    await press("Next")
    expect(row("Pool")?.textContent).toBe("Pool Open, not used again")
    expect(row("Pool")?.hasAttribute("data-tone")).toBe(false)
    await press("Next")
    expect(row("Run")?.textContent).toBe("Run Settled")
    expect(row("Response body")?.textContent).toBe("Response body Still streaming")
    await press("Next")
    expect(row("Response body")?.textContent).toBe("Response body Finished")
    await press("Next")
    expect(row("Pool")?.textContent).toBe("Pool Closed")
    expect(status()).toBe("Step 7 of 7: The pool closes. Pool: Closed.")
  })

  it("goes straight to the end under reduced motion", async () => {
    media.restore()
    media = stubMatchMedia({ "(prefers-reduced-motion: reduce)": true })
    await mount(<PoolLifetime />)
    await press("Play")
    expect(current()).toMatch(/^The pool closes/)
  })
})
