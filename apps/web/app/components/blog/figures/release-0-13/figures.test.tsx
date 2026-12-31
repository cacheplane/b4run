// @vitest-environment jsdom
import { act, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { type MediaStub, stubMatchMedia } from "../../../homepage/motion/media-stub"
import { AlwaysScope } from "./AlwaysScope"
import { ThreadSandboxes } from "./ThreadSandboxes"
import { WorkspaceHandover } from "./WorkspaceHandover"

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

async function mount(figure: ReactNode) {
  container = document.createElement("div")
  document.body.replaceChildren(container)
  root = createRoot(container)
  await act(async () => root?.render(figure))
}
function renderStatic(figure: ReactNode) {
  container = document.createElement("div")
  container.innerHTML = renderToStaticMarkup(figure)
}

const press = (name: string) =>
  act(async () => {
    const button = [...container.querySelectorAll("button")].find((b) => b.textContent === name)
    if (!button) throw new Error(`no ${name} button`)
    button.click()
  })
const pane = (name: string) => container.querySelector(`[role="group"][aria-label="${name}"]`)
const row = () => container.querySelector("[data-row]")
const facts = (name: string) =>
  [...(pane(name)?.querySelectorAll("dd") ?? [])].map((fact) => fact.textContent)
const status = () => container.querySelectorAll('[role="status"]')

describe("ThreadSandboxes", () => {
  it("renders the thread that kept its sandbox, without JavaScript", () => {
    renderStatic(<ThreadSandboxes />)
    expect(container.querySelector('[aria-checked="true"]')?.textContent).toBe(
      "small, table edited later",
    )
    expect(facts("What the targets table says")).toEqual(["node:22-slim", "2048 MB"])
    expect(facts("What the thread runs in")).toEqual([
      "node:24-slim",
      "1024 MB",
      "none",
      "npm test",
    ])
    expect(row()?.getAttribute("data-tone")).toBe("highlight")
  })

  it("names the choice by its question", async () => {
    await mount(<ThreadSandboxes />)
    const group = container.querySelector('[role="radiogroup"]')
    expect(document.getElementById(group?.getAttribute("aria-labelledby") ?? "")?.textContent).toBe(
      "Which target does the thread name?",
    )
  })

  it("says each case in one live region", async () => {
    await mount(<ThreadSandboxes />)
    const [live] = status()
    expect(status()).toHaveLength(1)
    await press("large")
    expect(status()[0]).toBe(live)
    expect(live?.textContent).toBe("The thread names large, so it runs node:22-slim with 4096 MB.")
    expect(row()?.getAttribute("data-tone")).toBe("ok")
  })

  it("shows an unknown target as a failure with no sandbox", async () => {
    await mount(<ThreadSandboxes />)
    await press("medium")
    expect(row()?.textContent).toBe("First run fails: 500 from runs/wait")
    expect(row()?.getAttribute("data-tone")).toBe("danger")
    expect(facts("What the targets table says")).toEqual(["none", "none"])
  })
})

describe("AlwaysScope", () => {
  it("shows the second thread's call in both versions", () => {
    renderStatic(<AlwaysScope />)
    const sides = [...container.querySelectorAll('[role="group"]')].map((side) => [
      side.getAttribute("aria-label"),
      [...side.querySelectorAll("[data-row]")].map((call) => call.textContent),
      side.lastElementChild?.textContent,
    ])
    expect(sides).toEqual([
      [
        "0.12",
        ["Asks. The reviewer answers Always.", "Runs without asking."],
        "The grant is saved in .b4/permissions.json, for the app.",
      ],
      [
        "0.13, when the resolver returns permissions",
        ["Asks. The reviewer answers Always.", "Asks the reviewer again."],
        "The grant is saved in thread A's record.",
      ],
    ])
  })
})

describe("WorkspaceHandover", () => {
  const current = () => container.querySelector('[aria-current="step"]')

  it("renders every request, on the refused one, without JavaScript", () => {
    renderStatic(<WorkspaceHandover />)
    expect(pane("Requests to the worker")?.querySelectorAll("li")).toHaveLength(5)
    expect(current()?.textContent).toBe("another caller 403 POST /threads")
    expect(row()?.getAttribute("data-tone")).toBe("highlight")
    expect(row()?.textContent).toContain("Refused: it didn't upload those files")
  })

  it("steps to the file the controller reads back", async () => {
    await mount(<WorkspaceHandover />)
    for (let step = 0; step < 3; step++) await press("Next")
    expect(current()?.textContent).toBe("controller 200 POST /threads/…/workspace/inspect")
    expect(facts("What came back").at(-1)).toBe("export const add = (a, b) => a + b")
    expect(status()).toHaveLength(1)
    expect(status()[0]?.textContent).toBe(
      "Step 5 of 5: controller, 200. The controller reads what the agent left",
    )
    await press("Start over")
    expect(current()?.textContent).toContain("PUT /workspace/sources/")
  })
})
