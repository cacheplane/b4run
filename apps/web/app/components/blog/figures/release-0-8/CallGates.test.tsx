// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, describe, expect, it } from "vitest"
import { CallGates } from "./CallGates"

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | undefined
let container: HTMLElement
afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
})

async function mount() {
  container = document.createElement("div")
  document.body.replaceChildren(container)
  root = createRoot(container)
  await act(async () => root?.render(<CallGates />))
}
const radio = (name: string) => {
  const found = [...container.querySelectorAll<HTMLElement>('[role="radio"]')].find(
    (button) => button.textContent === name,
  )
  if (!found) throw new Error(`no ${name} option`)
  return found
}
const answers = () =>
  [...container.querySelectorAll("[data-answer]")].map((row) => [
    row.textContent,
    row.getAttribute("data-tone"),
  ])
const fields = () => [...container.querySelectorAll("dd")].map((field) => field.textContent)

describe("CallGates", () => {
  it("renders the refund that waits, without JavaScript", () => {
    container = document.createElement("div")
    container.innerHTML = renderToStaticMarkup(<CallGates />)
    expect(container.querySelector('[aria-checked="true"]')?.textContent).toBe("issueRefund, $40")
    expect(answers()).toEqual([
      ["Yes", "ok"],
      ["Waiting for approval", "highlight"],
      ["Nowhere yet", null],
    ])
    expect(fields()).toEqual(["Nothing yet", "Refunded $40 for order 1042"])
  })

  it("names the choice by its question, and each pane by its own", async () => {
    await mount()
    const group = container.querySelector('[role="radiogroup"]')
    const name = document.getElementById(group?.getAttribute("aria-labelledby") ?? "")
    expect(name?.textContent).toBe("What happens to this call?")
    const panes = [...container.querySelectorAll('[role="group"]')]
    expect(panes.map((pane) => pane.getAttribute("aria-label"))).toEqual([
      "1. Is it offered?",
      "2. May it run?",
      "3. Where does it run?",
    ])
  })

  it.each([
    [
      "lookupOrder",
      [
        ["Yes", "ok"],
        ["Yes", "ok"],
        ["In the app's process", "ok"],
      ],
      ["Order 1042: delivered, $40"],
    ],
    [
      "deleteAccount",
      [
        ["No", null],
        ["Never reached", null],
        ["Never reached", null],
      ],
      ['Error: Tool "deleteAccount" not found. Please fix your mistakes.'],
    ],
    [
      "issueRefund, $900",
      [
        ["Yes", "ok"],
        ["No", null],
        ["Never reached", null],
      ],
      ["Refunds over $200 go to a supervisor. Not issued."],
    ],
  ])("%s shows its three answers and its result", async (name, expected, result) => {
    await mount()
    await act(async () => radio(name).click())
    expect(answers()).toEqual(expected)
    expect(fields()).toEqual(result)
  })

  it("moves with the arrow keys and announces the call in one live region", async () => {
    await mount()
    const live = container.querySelectorAll('[role="status"]')
    expect(live).toHaveLength(1)
    expect(live[0]?.textContent).toBe("issueRefund waits for a person, and its code hasn't run.")
    await act(async () => {
      radio("issueRefund, $40").focus()
      radio("issueRefund, $40").dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
      )
    })
    expect(document.activeElement).toBe(radio("issueRefund, $900"))
    expect(live[0]?.textContent).toBe("issueRefund is refused, and nobody is asked.")
  })
})
