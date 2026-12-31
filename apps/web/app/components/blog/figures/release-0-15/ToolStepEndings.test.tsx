// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { type MediaStub, stubMatchMedia } from "../../../homepage/motion/media-stub"
import { ToolStepEndings } from "./ToolStepEndings"

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | undefined
let media: MediaStub
let container: HTMLElement
beforeEach(() => {
  media = stubMatchMedia({})
})
afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  media.restore()
})

async function mount() {
  container = document.createElement("div")
  document.body.replaceChildren(container)
  root = createRoot(container)
  await act(async () => root?.render(<ToolStepEndings />))
}

const press = (name: string) =>
  act(async () => {
    const button = [...container.querySelectorAll("button")].find((b) => b.textContent === name)
    if (!button) throw new Error(`no ${name} button`)
    button.click()
  })
const pane = (name: string) => container.querySelector(`[role="group"][aria-label="${name}"]`)
const events = () =>
  [...(pane("Events")?.querySelectorAll("li:not([data-ahead])") ?? [])].map(
    (item) => item.querySelector("b")?.textContent,
  )
const status = () => pane("The step")?.querySelector('[data-field="status"]')?.textContent
const row = () => pane("The step")?.querySelector("[data-row]")

const CANCELLED_RUN = [
  "RUN_STARTED",
  "TOOL_CALL_START",
  "TOOL_CALL_END",
  "TOOL_CALL_START",
  "TOOL_CALL_END",
  "TOOL_CALL_RESULT",
  "RUN_FINISHED",
]

describe("ToolStepEndings", () => {
  it("renders the cancelled ending, at its last event, without JavaScript", () => {
    container = document.createElement("div")
    container.innerHTML = renderToStaticMarkup(<ToolStepEndings />)
    expect(container.querySelector('[role="radio"][aria-checked="true"]')?.textContent).toBe(
      "Cancelled",
    )
    expect(events()).toEqual(CANCELLED_RUN)
    expect(status()).toBe("cancelled")
    expect(row()?.textContent).toContain("Cancelled lookup")
    expect(row()?.getAttribute("data-tone")).toBe("highlight")
  })

  it.each([
    ["Completed", "ok"],
    ["Failed", "danger"],
    ["Waiting for approval", undefined],
    ["Cancelled", "highlight"],
  ])("%s shows its row in the tone %s", async (name, tone) => {
    await mount()
    await press(name)
    expect(row()?.getAttribute("data-tone") ?? undefined).toBe(tone)
  })

  it("names the call it follows, and dims the events of other calls without hiding them", async () => {
    await mount()
    const following = () => container.querySelector('[role="radiogroup"] + p')?.textContent
    const dimmed = () =>
      [...(pane("Events")?.querySelectorAll("li[data-other-call]:not([data-ahead])") ?? [])].map(
        (item) => item.textContent,
      )
    expect(following()).toBe("Following call c1")
    expect(dimmed()).toEqual([
      "TOOL_CALL_START c2 · completed · Counted rows",
      "TOOL_CALL_END c2",
      "TOOL_CALL_RESULT c2",
    ])
    await press("Failed")
    expect(following()).toBe("Following call c2")
    expect(dimmed()).toHaveLength(4)
    expect(dimmed().join()).not.toContain("c2")
    await press("Completed")
    expect(following()).toBe("Following call c1")
    expect(dimmed()).toEqual([])
  })

  it("names the choice by its question", async () => {
    await mount()
    const group = container.querySelector('[role="radiogroup"]')
    const name = document.getElementById(group?.getAttribute("aria-labelledby") ?? "")
    expect(name?.textContent).toBe("What happened to the call?")
  })

  it("shows another ending, from its own last event, when one is chosen", async () => {
    await mount()
    await press("Back")
    await press("Completed")
    expect(status()).toBe("completed")
    expect(events()).toEqual(["TOOL_CALL_START", "TOOL_CALL_END", "TOOL_CALL_RESULT"])
    await press("Failed")
    expect(status()).toBe("failed")
  })

  it("announces another ending in the same live region", async () => {
    await mount()
    const live = container.querySelector('[role="status"]')
    expect(live?.textContent).toBe("Step 7 of 7: RUN_FINISHED, status cancelled")
    await press("Back")
    await press("Failed")
    expect(container.querySelector('[role="status"]')).toBe(live)
    expect(live?.textContent).toBe("Step 8 of 8: RUN_ERROR, status failed")
  })

  it("keeps the call that waits for approval open, and does not mark it settled", async () => {
    await mount()
    await press("Waiting for approval")
    expect(status()).toBe("running")
    expect(row()?.textContent).toContain("Waiting for approval")
    expect(row()?.hasAttribute("data-tone")).toBe(false)
  })

  it("Back and Next move through the events and the step with them", async () => {
    await mount()
    await press("Back")
    expect(events()).toEqual(CANCELLED_RUN.slice(0, -1))
    expect(status()).toBe("running")
    expect(row()?.textContent).toContain("Exporting data")
    await press("Next")
    expect(events()).toEqual(CANCELLED_RUN)
    expect(status()).toBe("cancelled")
    await press("Start over")
    expect(events()).toEqual(["RUN_STARTED"])
    expect(row()?.textContent).toContain("Not called yet")
  })
})
