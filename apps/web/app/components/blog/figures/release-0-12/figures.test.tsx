// @vitest-environment jsdom
import { act, type ComponentType } from "react"
import { createRoot, type Root } from "react-dom/client"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, describe, expect, it } from "vitest"
import { AfterHook, ReturnDirect, SchemaApplied } from "./index"
import { AFTER_CASES, DIRECT_CASES, SCHEMA_CASES, UNWRAPPED_NOTE } from "./scenario"

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | undefined
let container: HTMLElement
afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
})

async function mount(Component: ComponentType) {
  container = document.createElement("div")
  document.body.replaceChildren(container)
  root = createRoot(container)
  await act(async () => root?.render(<Component />))
}
const radio = (name: string) => {
  const found = [...container.querySelectorAll('[role="radio"]')].find(
    (button) => button.textContent === name,
  )
  if (!(found instanceof HTMLElement)) throw new Error(`no ${name} choice`)
  return found
}
const press = (name: string) => act(async () => radio(name).click())
const pane = (name: string) => container.querySelector(`[role="group"][aria-label="${name}"]`)
const panes = () =>
  [...container.querySelectorAll('[role="group"]')].map((group) => group.getAttribute("aria-label"))
const field = (name: string) => container.querySelector(`[data-field="${name}"]`)
const row = (within: Element | null) => within?.querySelector("[data-row]")

describe.each([
  ["SchemaApplied", SchemaApplied, "Where did the client send its schema?", SCHEMA_CASES],
  ["AfterHook", AfterHook, "What did after() return?", AFTER_CASES],
  ["ReturnDirect", ReturnDirect, "What did render() do?", DIRECT_CASES],
] as const)("%s", (_name, Component, question, cases) => {
  it("shows its opening case without JavaScript", () => {
    container = document.createElement("div")
    container.innerHTML = renderToStaticMarkup(<Component />)
    expect(container.querySelector('[aria-checked="true"]')?.textContent).toBe(cases[0].label)
    expect(container.querySelector('[role="status"]')?.textContent).toBe(cases[0].summary)
    expect(panes().length).toBeGreaterThan(0)
  })

  it("names the choice by its question", async () => {
    await mount(Component)
    const group = container.querySelector('[role="radiogroup"]')
    const name = document.getElementById(group?.getAttribute("aria-labelledby") ?? "")
    expect(name?.textContent).toBe(question)
  })

  it("moves by arrow key, and says each case once in the same live region", async () => {
    await mount(Component)
    const live = container.querySelectorAll('[role="status"]')
    expect(live).toHaveLength(1)
    radio(cases[0].label).focus()
    for (const { label, summary } of [...cases.slice(1), cases[0]]) {
      await act(async () => {
        document.activeElement?.dispatchEvent(
          new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
        )
      })
      expect(document.activeElement).toBe(radio(label))
      expect(radio(label).getAttribute("aria-checked")).toBe("true")
      expect(container.querySelector('[role="status"]')).toBe(live[0])
      expect(live[0]?.textContent).toBe(summary)
    }
  })
})

it.each([AfterHook, ReturnDirect])("%o says its tool results are unwrapped", async (Component) => {
  await mount(Component)
  expect(container.textContent).toContain(UNWRAPPED_NOTE)
})

describe("SchemaApplied", () => {
  it("goes from a refusal no model saw to two requests with the schema", async () => {
    await mount(SchemaApplied)
    const answered = () => row(pane("What came back"))
    expect(answered()?.textContent).toBe("422B4_E5402")
    expect(answered()?.getAttribute("data-tone")).toBe("danger")
    expect(field("requests")?.textContent).toBe("None")
    await press("An agent route")
    expect(answered()?.textContent).toBe("200RUN_FINISHED")
    expect(answered()?.getAttribute("data-tone")).toBe("ok")
    expect(field("requests")?.querySelectorAll("li")).toHaveLength(2)
  })
})

describe("AfterHook", () => {
  it.each(AFTER_CASES)("$label shows what was written, returned, shown and kept", async (shown) => {
    await mount(AfterHook)
    await press(shown.label)
    for (const name of ["wrote", "returned", "shown", "kept"] as const) {
      expect(field(name)?.textContent).toBe(shown[name])
    }
    expect(field("shown")?.getAttribute("data-tone")).toBe(shown.shownTone)
    const [before, after] = pane("What the client received")?.querySelectorAll("ol") ?? []
    expect(before?.children).toHaveLength(shown.before.length)
    expect(after?.children).toHaveLength(shown.after.length)
    expect(before?.nextElementSibling?.textContent).toBe("after() runs here")
  })
})

describe("ReturnDirect", () => {
  it("shows one pane per model call, and which one ended the run", async () => {
    await mount(ReturnDirect)
    expect(panes()).toEqual(["Model call 1", "Model call 2"])
    expect(row(pane("Model call 1"))?.textContent).toBe("Back to the model")
    expect(row(pane("Model call 2"))?.textContent).toBe("Ends the run")
    await press("It succeeded")
    expect(panes()).toEqual(["Model call 1"])
    expect(row(pane("Model call 1"))?.textContent).toBe("Ends the run")
  })
})
