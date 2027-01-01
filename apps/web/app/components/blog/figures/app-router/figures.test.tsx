// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { type MediaStub, stubMatchMedia } from "../../../homepage/motion/media-stub"
import { FolderGrows } from "./FolderGrows"
import { RequestPair } from "./RequestPair"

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

const press = (name: string) =>
  act(async () => {
    const button = [...container.querySelectorAll("button")].find((b) => b.textContent === name)
    if (!button) throw new Error(`no ${name} button`)
    button.click()
  })
const pane = (name: string) =>
  container.querySelector(`[role="group"][aria-label="${name}"]`)?.textContent ?? ""
const files = () => [...container.querySelectorAll("li")].map((row) => row.textContent)
const added = () =>
  [...container.querySelectorAll("dd[data-added]")].map((part) =>
    part.firstChild?.textContent?.trim(),
  )

describe("FolderGrows", () => {
  it("opens on the full folder, without JavaScript", () => {
    container.innerHTML = renderToStaticMarkup(<FolderGrows />)
    expect(files()).toEqual([
      "index.ts Unchanged",
      "tools/lookupOrder.ts Unchanged",
      "plan.md Unchanged",
      "skills/refund-policy/SKILL.md Unchanged",
      "subagents/research/index.ts Added",
      "subagents/research/tools/searchDocs.ts Added",
    ])
    expect(added()).toEqual(["task", "Subagents"])
    expect(pane("What the model was sent")).toContain("**research**")
    // In words too, not only in color.
    expect([...container.querySelectorAll("dd small")].map((tag) => tag.textContent)).toEqual([
      "Added",
      "Added",
    ])
  })

  it("steps through the folder and announces each step once", async () => {
    root = createRoot(container)
    await act(async () => root?.render(<FolderGrows />))
    await press("Start over")
    expect(files()).toEqual(["index.ts Added"])
    expect(pane("What the model was sent")).toContain("ToolsNone")
    await press("Next")
    expect(files()).toEqual(["index.ts Unchanged", "tools/lookupOrder.ts Added"])
    expect(added()).toEqual(["lookupOrder"])
    const live = container.querySelectorAll('[role="status"]')
    expect(live).toHaveLength(1)
    expect(live[0]?.textContent).toBe(
      "Step 2 of 5: tools/lookupOrder.ts. Adds one tool, and the prompt stays the same.",
    )
    await press("Next")
    expect(added()).toEqual(["writeTodos", "Planning"])
    expect(pane("What the model was sent")).toContain("- [pending] Look up the order")
  })
})

describe("RequestPair", () => {
  it("puts the two requests side by side, with the reply that came back", () => {
    container.innerHTML = renderToStaticMarkup(<RequestPair />)
    expect(pane("The parent's request (support)")).toContain(
      "lookupOrder, writeTodos, readSkill, task",
    )
    const child = pane("The child's request (research)")
    expect(child).toContain("Find how long a customer has to return a damaged item.")
    expect(child).toMatch(/ToolssearchDocs$/)
    expect(container.textContent).toMatch(/What came back to the parent.*\(returns\.md\)\.$/)
  })
})
