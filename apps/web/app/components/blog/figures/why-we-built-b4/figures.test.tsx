// @vitest-environment jsdom
import { act, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { OneTool } from "./OneTool"
import { RenameInput } from "./RenameInput"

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
const pane = (name: string) => container.querySelector(`[role="group"][aria-label="${name}"]`)

describe("OneTool", () => {
  it("shows three files, one file, and the one definition both sent", () => {
    container.innerHTML = renderToStaticMarkup(<OneTool />)
    const files = (name: string) => pane(name)?.querySelectorAll("[data-file]").length
    expect(files("Wired by hand: three files")).toBe(3)
    expect(files("In B4.run: one file")).toBe(1)
    const sent = pane("What each one sent the model")
    expect(sent?.textContent).toContain("The same tool definition, from both")
    expect(sent?.textContent).toContain('"description": "Greet someone by name."')
  })
})

describe("RenameInput", () => {
  const checked = () => container.querySelector('[aria-checked="true"]')
  const row = () => container.querySelector("[data-row]")
  const press = (key: string) =>
    act(async () => {
      checked()?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }))
    })

  it("opens on the compile error, without JavaScript", () => {
    container.innerHTML = renderToStaticMarkup(<RenameInput />)
    expect(checked()?.textContent).toBe("Your test")
    expect(row()?.getAttribute("data-tone")).toBe("danger")
    expect(pane("What happened")?.textContent).toContain("error TS2353")
  })

  it("moves through the three places with the arrow keys, keeping the change in view", async () => {
    await mount(<RenameInput />)
    await press("ArrowRight")
    expect(checked()?.textContent).toBe("The model's schema")
    expect(document.activeElement).toBe(checked())
    expect(row()?.getAttribute("data-tone")).toBe("ok")
    await press("ArrowRight")
    expect(checked()?.textContent).toBe("Your prompt")
    expect(row()?.textContent).toBe("No check reports it")
    expect(row()?.getAttribute("data-tone")).toBe("highlight")
    expect(pane("The change")?.textContent).toContain("readonly fullName: string")
  })

  it("announces each answer in one live region that stays in the page", async () => {
    await mount(<RenameInput />)
    const live = container.querySelector('[role="status"]')
    expect(live?.textContent).toMatch(/^TypeScript notices\./)
    await press("End")
    expect(container.querySelectorAll('[role="status"]')).toHaveLength(1)
    expect(container.querySelector('[role="status"]')).toBe(live)
    expect(live?.textContent).toMatch(/^No check notices\./)
  })

  it("names the choice by its question", async () => {
    await mount(<RenameInput />)
    const group = container.querySelector('[role="radiogroup"]')
    const name = document.getElementById(group?.getAttribute("aria-labelledby") ?? "")
    expect(name?.textContent).toBe("You renamed the tool's input. What notices?")
  })
})
