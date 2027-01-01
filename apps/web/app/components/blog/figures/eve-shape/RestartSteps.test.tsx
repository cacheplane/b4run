// @vitest-environment jsdom
import { act, type ReactElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { type MediaStub, stubMatchMedia } from "../../../homepage/motion/media-stub"
import { ApprovalRestart, ConversationRestart } from "./RestartSteps"
import { APPROVAL, CONVERSATION } from "./scenario"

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

async function mount(figure: ReactElement) {
  container = document.createElement("div")
  document.body.replaceChildren(container)
  root = createRoot(container)
  await act(async () => root?.render(figure))
}
const press = (name: string) =>
  act(async () => {
    const button = [...container.querySelectorAll("button")].find((b) => b.textContent === name)
    if (!button) throw new Error(`no ${name} button`)
    button.click()
  })
/** The one moment a reader can see. */
const shown = () => {
  const moments = [...container.querySelectorAll("[data-moment]:not([aria-hidden])")]
  expect(moments).toHaveLength(1)
  return moments[0] as Element
}
const moment = () => shown().getAttribute("data-moment")
const pane = (label: string) => shown().querySelector(`[aria-label="${label}"]`)?.textContent ?? ""

describe("ConversationRestart", () => {
  it("renders the continued conversation without JavaScript", () => {
    container = document.createElement("div")
    container.innerHTML = renderToStaticMarkup(<ConversationRestart />)
    expect(moment()).toBe("continued")
    expect(pane("Server process")).toContain("4 saved messages, then the new one")
    expect(pane("In the SQLite store")).toContain("Where is order 1042?")
  })

  it("keeps the store while no process runs", async () => {
    await mount(<ConversationRestart />)
    await press("Start over")
    const before = pane("In the SQLite store")
    expect(pane("Server process")).toContain(`Process ${CONVERSATION[0]?.pid}running`)
    await press("Next")
    expect(moment()).toBe("stopped")
    expect(pane("Server process")).toContain("No processstopped")
    expect(pane("In the SQLite store")).toBe(before)
  })
})

describe("ApprovalRestart", () => {
  it("renders the resumed run without JavaScript", () => {
    container = document.createElement("div")
    container.innerHTML = renderToStaticMarkup(<ApprovalRestart />)
    expect(moment()).toBe("approved")
    expect(pane("Server process")).toContain("Decisiononce")
    expect(pane("On disk")).toContain(`1042 by process ${APPROVAL[3]?.pid}`)
  })

  it("has the question waiting, and no refund, before the decision", async () => {
    await mount(<ApprovalRestart />)
    for (const id of ["restarted", "killed", "asked"]) {
      await press("Back")
      expect(moment()).toBe(id)
      expect(pane("On disk")).toContain("waiting")
      expect(pane("On disk")).toContain("No lines")
    }
  })

  it("refuses the repeated decision and keeps one line", async () => {
    await mount(<ApprovalRestart />)
    const disk = pane("On disk")
    await press("Next")
    expect(moment()).toBe("repeated")
    expect(shown().querySelector('[data-tone="danger"]')?.textContent).toBe(
      "Errorno_such_interrupt",
    )
    expect(pane("On disk")).toBe(disk)
  })
})

describe.each([
  ["ConversationRestart", <ConversationRestart key="c" />, "Step 4 of 4: "],
  ["ApprovalRestart", <ApprovalRestart key="a" />, "Step 4 of 5: "],
])("%s", (_name, figure, step) => {
  it("has one live region, which names the moment, and only the stepper's buttons", async () => {
    await mount(figure)
    const live = container.querySelectorAll('[role="status"]')
    expect(live).toHaveLength(1)
    expect(live[0]?.textContent).toContain(step)
    expect([...container.querySelectorAll("button")].map((b) => b.textContent)).toEqual([
      "Start over",
      "Back",
      "Next",
      "Play",
    ])
  })
})
