// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { SlotSwitch } from "./SlotSwitch"
import { TurnRows } from "./TurnRows"

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | undefined
let container: HTMLElement
beforeEach(() => {
  container = document.createElement("div")
  document.body.replaceChildren(container)
})
afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
})

const BLOCK = "Worked for <1s · 5 steps"
const rows = (pane: string) =>
  [...container.querySelectorAll(`[role="group"][aria-label="${pane}"] [data-row]`)].map(
    (row) => row.textContent,
  )
const chat = () => rows("What the chat draws")
const steps = () => container.querySelectorAll("ul > li").length
const status = () => container.querySelector('[role="status"]')?.textContent

describe("TurnRows", () => {
  it("shows a row for every message beside the merged block", () => {
    container.innerHTML = renderToStaticMarkup(<TurnRows />)
    expect(rows("A row for each message drawn")).toEqual([
      "Reasoning messageThought for a few seconds",
      "Assistant message, one callfindRoute",
      "Assistant message, one callgetForecast",
      "Assistant message, one callcheckClosures",
      "Assistant message, one callfindTrain",
      expect.stringContaining("Assistant message, the answerYes."),
    ])
    expect(rows("A block for the turn")).toEqual([BLOCK, expect.stringContaining("Yes.")])
    expect(steps()).toBe(5)
  })
})

describe("SlotSwitch", () => {
  it("opens on the missing merge, without JavaScript", () => {
    container.innerHTML = renderToStaticMarkup(<SlotSwitch />)
    expect(container.querySelector('[aria-checked="true"]')?.textContent).toBe("transformMessages")
    expect(chat()).toEqual([BLOCK, BLOCK, BLOCK, BLOCK, expect.stringContaining("Yes.")])
    expect(container.querySelectorAll('[data-tone="highlight"]')).toHaveLength(3)
  })

  it("draws the chat without each entry, by keyboard, and announces it once", async () => {
    root = createRoot(container)
    await act(async () => root?.render(<SlotSwitch />))
    const press = (key: string) =>
      act(async () => {
        container
          .querySelector('[aria-checked="true"]')
          ?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }))
      })
    await press("ArrowRight")
    expect(document.activeElement?.textContent).toBe("assistantMessage")
    expect(chat()).toEqual(["An empty message", expect.stringContaining("Yes.")])
    expect(container.querySelectorAll('[role="status"]')).toHaveLength(1)
    expect(status()).toMatch(/^The block is gone/)
    await press("ArrowRight")
    expect(chat()).toEqual(["Thought for a few seconds", BLOCK, expect.stringContaining("Yes.")])
    expect(steps()).toBe(5)
    await press("Home")
    expect(chat()).toEqual([BLOCK, expect.stringContaining("Yes.")])
    expect(status()).toBe("One block for the turn, then the answer.")
  })
})
