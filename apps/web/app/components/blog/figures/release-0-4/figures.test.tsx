// @vitest-environment jsdom
import { act, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { type MediaStub, stubMatchMedia } from "../../../homepage/motion/media-stub"
import { ScriptedRun } from "./ScriptedRun"
import { WouldTestNotice } from "./WouldTestNotice"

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
const pane = (name: string) => container.querySelector(`[role="group"][aria-label="${name}"]`)
const status = () => container.querySelector('[role="status"]')?.textContent

describe("ScriptedRun", () => {
  const current = () => container.querySelector('[aria-current="step"]')?.textContent
  const row = () => container.querySelector("[data-row]")

  it("opens on the tool running for real, without JavaScript", () => {
    container.innerHTML = renderToStaticMarkup(<ScriptedRun />)
    expect(current()).toBe("The app runs the tool Real")
    expect(row()?.textContent).toBe("Your app did this")
    expect(pane("What was recorded")?.textContent).toContain('{"message":"Hello, Ada!"}')
  })

  it("says in words who produced each step", async () => {
    await mount(<ScriptedRun />)
    const tags = [...container.querySelectorAll("li small")].map((tag) => tag.textContent)
    expect(tags).toEqual(["Input", "Real", "Scripted", "Real", "Real", "Scripted"])
  })

  it("moves the marked step and what was recorded together", async () => {
    await mount(<ScriptedRun />)
    await press("Back")
    expect(current()).toBe("The mock answers with a tool call Scripted")
    expect(row()?.getAttribute("data-tone")).toBe("highlight")
    expect(status()).toBe(
      "Step 3 of 6: The mock answers with a tool call. The script supplied this.",
    )
    await press("Start over")
    expect(row()?.textContent).toBe("The test's own input")
    expect(row()?.hasAttribute("data-tone")).toBe(false)
  })
})

describe("WouldTestNotice", () => {
  const tests = () =>
    [...container.querySelectorAll("[data-test]")].map((row) => [
      row.textContent,
      row.getAttribute("data-tone"),
    ])

  it("opens on the broken tool that the starter's test misses, without JavaScript", () => {
    container.innerHTML = renderToStaticMarkup(<WouldTestNotice />)
    expect(container.querySelector('[aria-checked="true"]')?.textContent).toBe("Break the tool")
    expect(tests()).toEqual([
      ["greets by name passed", "highlight"],
      ["greets with the tool failed", "danger"],
    ])
    expect(pane("The tests")?.textContent).toContain("AssertionError")
  })

  it.each([
    ["Reword the prompt", "Keep every answer short."],
    ["Switch the model", "gpt-5.5"],
  ])("%s shows the edit and two passing tests", async (name, edit) => {
    await mount(<WouldTestNotice />)
    await press(name)
    expect(pane("The change")?.textContent).toContain(edit)
    expect(tests()).toEqual([
      ["greets by name passed", "ok"],
      ["greets with the tool passed", "ok"],
    ])
    expect(pane("The tests")?.textContent).not.toContain("AssertionError")
  })

  it("announces the verdict in one live region that stays in the page", async () => {
    await mount(<WouldTestNotice />)
    const live = container.querySelector('[role="status"]')
    expect(live?.textContent).toMatch(/^One test notices\./)
    await press("Switch the model")
    expect(container.querySelectorAll('[role="status"]')).toHaveLength(1)
    expect(container.querySelector('[role="status"]')).toBe(live)
    expect(live?.textContent).toMatch(/^These tests can't tell\./)
  })

  it("names the choice by its question", async () => {
    await mount(<WouldTestNotice />)
    const group = container.querySelector('[role="radiogroup"]')
    const name = document.getElementById(group?.getAttribute("aria-labelledby") ?? "")
    expect(name?.textContent).toBe("What did you change?")
  })
})
