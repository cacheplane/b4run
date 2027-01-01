// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, describe, expect, it } from "vitest"
import { FactoryTests } from "./FactoryTests"
import { ANSWERS, CASES, CASES_COPY, TESTS, VERDICT } from "./scenario"
import { VerdictSwap } from "./VerdictSwap"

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
  await act(async () => root?.render(<FactoryTests />))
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
const live = () => container.querySelectorAll('[role="status"]')

describe("FactoryTests", () => {
  it("opens on SDC, where only the separate check holds, without JavaScript", () => {
    container = document.createElement("div")
    container.innerHTML = renderToStaticMarkup(<FactoryTests />)
    expect(container.querySelector('[aria-checked="true"]')?.textContent).toBe("SDC, 1970s")
    expect(answers()).toEqual([
      ["No", "highlight"],
      ["Partly", null],
      ["Yes", "ok"],
      ["Partly", null],
    ])
    expect(container.textContent).toContain(CASES_COPY.reading)
    expect(container.querySelector("a")?.getAttribute("href")).toBe(
      "https://archive.org/details/ussoftwarefactor00cusu",
    )
  })

  it("names the choice by its question", async () => {
    await mount()
    const group = container.querySelector('[role="radiogroup"]')
    const name = document.getElementById(group?.getAttribute("aria-labelledby") ?? "")
    expect(name?.textContent).toBe(CASES_COPY.question)
    expect([...container.querySelectorAll("dt")].map((term) => term.textContent)).toEqual(TESTS)
  })

  it.each(CASES)("$label shows its answers, its reasons and its source", async (shown) => {
    await mount()
    await act(async () => radio(shown.label).click())
    expect(answers()).toEqual(
      shown.answers.map(({ answer }) => [ANSWERS[answer].text, ANSWERS[answer].tone ?? null]),
    )
    for (const { because } of shown.answers) expect(container.textContent).toContain(because)
    expect(container.textContent).toContain(shown.source?.label ?? CASES_COPY.noSource)
    expect(container.querySelectorAll("a")).toHaveLength(shown.source ? 1 : 0)
  })

  it("keeps each case's result in one named pane, with its own text", async () => {
    await mount()
    const seen = new Set<string | null>()
    for (const { label, verdict } of CASES) {
      await act(async () => radio(label).click())
      const panes = container.querySelectorAll('[role="group"]')
      expect(panes).toHaveLength(1)
      expect(panes[0]?.getAttribute("aria-label")).toBe(label)
      expect(panes[0]?.textContent).toContain(verdict)
      expect(panes[0]?.querySelectorAll("[data-answer]")).toHaveLength(TESTS.length)
      seen.add(panes[0]?.textContent ?? null)
    }
    expect(seen.size).toBe(CASES.length)
  })

  it("moves with the arrow keys and announces the verdict in one live region", async () => {
    await mount()
    expect(live()).toHaveLength(1)
    await act(async () => {
      radio("SDC, 1970s").focus()
      radio("SDC, 1970s").dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
      )
    })
    expect(document.activeElement).toBe(radio("Toshiba, 1977"))
    expect(live()[0]?.textContent).toBe(CASES.find(({ id }) => id === "toshiba")?.verdict)
  })
})

describe("VerdictSwap", () => {
  it("shows one candidate and both gradings, in words", () => {
    document.body.innerHTML = renderToStaticMarkup(<VerdictSwap />)
    expect(document.body.textContent).toContain(VERDICT.candidate)
    expect(document.body.textContent).toContain(VERDICT.source)
    const panes = [...document.querySelectorAll('[role="group"]')].map((pane) => [
      pane.getAttribute("aria-label"),
      ...[...pane.querySelectorAll("dd")].map((row) => row.textContent),
    ])
    expect(panes).toEqual([
      [VERDICT.beforeLabel, ...VERDICT.before.map(({ text }) => text)],
      [VERDICT.afterLabel, ...VERDICT.after.map(({ text }) => text)],
    ])
  })
})
