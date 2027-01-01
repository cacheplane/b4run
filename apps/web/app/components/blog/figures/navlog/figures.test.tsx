// @vitest-environment jsdom
import { act, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { type MediaStub, stubMatchMedia } from "../../../homepage/motion/media-stub"
import { VerdictFloor } from "./VerdictFloor"
import { WhoDecided } from "./WhoDecided"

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
const button = (name: string) => {
  const found = [...container.querySelectorAll("button")].find((b) => b.textContent === name)
  if (!found) throw new Error(`no ${name} button`)
  return found
}
const press = (name: string) => act(async () => button(name).click())
const pane = (name: string) =>
  container.querySelector(`[role="group"][aria-label="${name}"]`)?.textContent
const status = () => container.querySelector('[role="status"]')?.textContent

describe("WhoDecided", () => {
  const current = () => container.querySelector('[aria-current="step"]')?.textContent
  const row = () => container.querySelector("[data-row]")

  it("opens on the navlog that code computed, without JavaScript", () => {
    container.innerHTML = renderToStaticMarkup(<WhoDecided />)
    expect(current()).toBe("Compute the navlog Code")
    expect(row()?.textContent).toBe("Code computed the navlog's numbers")
    expect(row()?.getAttribute("data-tone")).toBe("highlight")
    expect(pane("What was recorded")).toContain("5.5 gal")
  })

  it("says in words who decided each step", async () => {
    await mount(<WhoDecided />)
    const tags = [...container.querySelectorAll("li small")].map((tag) => tag.textContent)
    expect(tags).toEqual(["Model", "Model", "Code", "Model", "Person", "Person"])
  })

  it("moves the marked step and what was recorded together", async () => {
    await mount(<WhoDecided />)
    await press("Next")
    await press("Next")
    expect(current()).toBe("Ask to file the plan Person")
    expect(pane("What was recorded")).toContain("Files in flight-plans/None")
    expect(row()?.hasAttribute("data-tone")).toBe(false)
    await press("Next")
    expect(pane("What was recorded")).toContain("261010-KSTP-KRST.txt")
    expect(row()?.getAttribute("data-tone")).toBe("ok")
    expect(status()).toBe("Step 6 of 6: File the plan. A person approved it once.")
  })
})

describe("VerdictFloor", () => {
  const levels = () =>
    [...container.querySelectorAll("[data-level]")].map((level) => level.textContent)

  it("opens on the GO that becomes a NO-GO, without JavaScript", () => {
    container.innerHTML = renderToStaticMarkup(<VerdictFloor />)
    expect(container.querySelector('[aria-checked="true"]')?.textContent).toBe("IFR at arrival")
    expect(levels()).toEqual(["GO", "NO-GO", "NO-GO"])
    expect(pane("What the pilot sees")).toContain(
      "Raised from GO: KRST IFR at ETA.The agent said GO: KSTP and KRST are both VFR right now.",
    )
    expect(container.querySelectorAll('[data-tone="highlight"]')).toHaveLength(1)
  })

  it.each([
    ["Gusts at arrival", ["GO", "CAUTION", "CAUTION"], "Raised from GO: gusts 25 kt at KRST."],
    ["Clear", ["GO", "GO", "GO"], "both VFR right now."],
    ["Clear, model says NO-GO", ["NO-GO", "GO", "NO-GO"], "next KRST report"],
  ])("%s shows the three calls", async (name, calls, words) => {
    await mount(<VerdictFloor />)
    await press(name)
    expect(levels()).toEqual(calls)
    expect(pane("What the pilot sees")).toContain(words)
  })

  it("moves with the arrow keys and announces the result in one live region", async () => {
    await mount(<VerdictFloor />)
    const live = container.querySelectorAll('[role="status"]')
    expect(live).toHaveLength(1)
    expect(status()).toMatch(/Code raises the GO to NO-GO\.$/)
    await act(async () => {
      button("IFR at arrival").focus()
      button("IFR at arrival").dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }),
      )
    })
    expect(document.activeElement).toBe(button("Clear, model says NO-GO"))
    expect(live[0]?.textContent).toMatch(/Code never lowers a call\.$/)
  })

  it("names the choice by its question, and shows a different result for each option", async () => {
    await mount(<VerdictFloor />)
    const group = container.querySelector('[role="radiogroup"]')
    const name = document.getElementById(group?.getAttribute("aria-labelledby") ?? "")
    expect(name?.textContent).toBe("Which case? The weather is made up.")
    const seen = new Set<string | undefined>()
    for (const option of container.querySelectorAll('[role="radio"]')) {
      await press(option.textContent)
      seen.add(pane("What the pilot sees"))
    }
    expect(seen.size).toBe(4)
  })
})
