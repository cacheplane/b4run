// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, describe, expect, it } from "vitest"
import { useRadioGroup } from "./use-radio-group"

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const ENDINGS = ["completed", "failed", "cancelled"] as const

function Endings() {
  const { value, groupProps, optionProps } = useRadioGroup(ENDINGS, "failed")
  return (
    <div>
      <div {...groupProps} role="radiogroup" aria-label="Ending">
        {ENDINGS.map((ending) => (
          <button key={ending} {...optionProps(ending)}>
            {ending}
          </button>
        ))}
      </div>
      <output>{value}</output>
    </div>
  )
}

let root: Root | undefined
afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
})

async function mount() {
  const container = document.createElement("div")
  document.body.replaceChildren(container)
  root = createRoot(container)
  await act(async () => root?.render(<Endings />))
  const radios = () => [...container.querySelectorAll<HTMLElement>('[role="radio"]')]
  return {
    group: container.querySelector('[role="radiogroup"]'),
    value: () => container.querySelector("output")?.textContent,
    tabStops: () => radios().filter((r) => r.tabIndex === 0),
    checked: () => radios().filter((r) => r.getAttribute("aria-checked") === "true"),
    focusSelected: () =>
      radios()
        .find((r) => r.tabIndex === 0)
        ?.focus(),
    click: (name: string) =>
      act(async () =>
        radios()
          .find((r) => r.textContent === name)
          ?.click(),
      ),
    press: async (key: string, init: KeyboardEventInit = {}) => {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init })
      await act(async () => document.activeElement?.dispatchEvent(event))
      return event
    },
  }
}

describe("useRadioGroup", () => {
  it("renders the initial choice on the server", () => {
    const html = renderToStaticMarkup(<Endings />)
    expect(html).toContain("<output>failed</output>")
    expect(html).toMatch(/aria-checked="true"[^>]*>failed</)
  })

  it("has one tab stop, the selected option", async () => {
    const view = await mount()
    expect(view.group?.getAttribute("aria-label")).toBe("Ending")
    expect(view.tabStops().map((r) => r.textContent)).toEqual(["failed"])
    await view.click("completed")
    expect(view.tabStops().map((r) => r.textContent)).toEqual(["completed"])
    expect(view.checked().map((r) => r.textContent)).toEqual(["completed"])
  })

  it.each([
    [["ArrowRight"], "cancelled"],
    [["ArrowDown"], "cancelled"],
    [["ArrowRight", "ArrowRight"], "completed"],
    [["ArrowLeft"], "completed"],
    [["ArrowUp", "ArrowUp"], "cancelled"],
    [["Home"], "completed"],
    [["End"], "cancelled"],
  ])("%j moves the choice and the focus to %s", async (keys, expected) => {
    const view = await mount()
    view.focusSelected()
    for (const key of keys) expect((await view.press(key)).defaultPrevented).toBe(true)
    expect(view.value()).toBe(expected)
    expect(document.activeElement?.textContent).toBe(expected)
  })

  it("leaves other keys and browser shortcuts alone", async () => {
    const view = await mount()
    view.focusSelected()
    expect((await view.press("a")).defaultPrevented).toBe(false)
    expect((await view.press("ArrowLeft", { metaKey: true })).defaultPrevented).toBe(false)
    expect(view.value()).toBe("failed")
  })
})
