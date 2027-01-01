// @vitest-environment jsdom
import { act, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { LongResult } from "./LongResult"
import { ModelSwitch } from "./ModelSwitch"
import { ProviderOutage } from "./ProviderOutage"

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
const pane = (name: string) => container.querySelector(`[role="group"][aria-label="${name}"]`)
const live = () => container.querySelectorAll('[role="status"]')
const checked = () => container.querySelector('[aria-checked="true"]')?.textContent
const rowsIn = (name: string) =>
  [...(pane(name)?.querySelectorAll("[data-row]") ?? [])].map((row) => [
    row.textContent,
    row.getAttribute("data-tone"),
  ])
const questionName = () =>
  document.getElementById(
    container.querySelector('[role="radiogroup"]')?.getAttribute("aria-labelledby") ?? "",
  )?.textContent

describe("ModelSwitch", () => {
  const sent = "What the model was sent first"
  const marked = () =>
    [...container.querySelectorAll("[data-changed]")].map((field) => field.textContent)

  it("opens on the bigger model with one changed field, without JavaScript", () => {
    container.innerHTML = renderToStaticMarkup(<ModelSwitch />)
    expect(checked()).toBe("Switch to gpt-5.4")
    expect(marked()).toEqual(["model Changedgpt-5.4"])
    expect(rowsIn("What the app did with its calls")).toEqual([
      ["lookupOrder ran", "ok"],
      ["refundOrder waits for a person", null],
    ])
  })

  it("shows the app as written with nothing marked, and announces it once", async () => {
    await mount(<ModelSwitch />)
    const region = live()[0]
    await press("Stay on gpt-5.4-mini")
    expect(pane(sent)?.textContent).toContain("gpt-5.4-mini")
    expect(pane(sent)?.textContent).not.toMatch(/Changed|Same/)
    expect(live()).toHaveLength(1)
    expect(live()[0]).toBe(region)
    expect(region?.textContent).toMatch(/^This is the app as written/)
  })

  it("names the choice by its question", async () => {
    await mount(<ModelSwitch />)
    expect(questionName()).toBe("Which model does the app use?")
  })
})

describe("ProviderOutage", () => {
  const asked = "What the provider was asked"
  const chat = "What the chat received"

  it("opens on one attempt and a failed run, without JavaScript", () => {
    container.innerHTML = renderToStaticMarkup(<ProviderOutage />)
    expect(checked()).toBe("1 attempt, one 500")
    expect(rowsIn(asked)).toEqual([
      ["Request 1 200", "ok"],
      ["Request 2 500", "danger"],
    ])
    expect(rowsIn(chat)).toEqual([
      ["lookupOrder ran once", "ok"],
      ["Run execution failed RUN_ERROR", "danger"],
    ])
  })

  it("shows a different run in both panes for three attempts, and announces it once", async () => {
    await mount(<ProviderOutage />)
    await press("3 attempts (default), one 500")
    expect(rowsIn(asked)).toHaveLength(3)
    expect(rowsIn(chat).at(-1)).toEqual(["Order 1042 was delivered. RUN_FINISHED", "ok"])
    await press("3 attempts, only 500s")
    expect(rowsIn(asked)).toHaveLength(4)
    expect(rowsIn(chat).at(-1)?.[1]).toBe("danger")
    expect(live()).toHaveLength(1)
    expect(live()[0]?.textContent).toMatch(/^All three attempts failed/)
  })

  it("names the choice by its question", async () => {
    await mount(<ProviderOutage />)
    expect(questionName()).toBe("What happens when the provider returns a 500?")
  })
})

describe("LongResult", () => {
  it("shows both results and every size as text, without JavaScript", () => {
    container.innerHTML = renderToStaticMarkup(<LongResult />)
    for (const name of ["Kept whole", "Offloaded, the default"])
      expect(pane(name)?.textContent).toContain("Size of each request")
    expect(pane("Kept whole")?.textContent).toContain("55,860 characters")
    expect(pane("Offloaded, the default")?.textContent).toContain("5,275 characters")
    const results = [...container.querySelectorAll("[data-result]")].map((r) => r.textContent)
    expect(results[0]).toMatch(/^\[\{"orderId":"1001"/)
    expect(results[1]).toContain("Full output saved to: tool-outputs/listOrders-list.txt")
  })
})
