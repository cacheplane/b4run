// @vitest-environment jsdom
import { act, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { ExactBytes } from "./ExactBytes"
import { FIXES, REVIEW_CASES, REVIEWED } from "./scenario"
import { WhichFix } from "./WhichFix"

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
const pane = (name: string) =>
  container.querySelector(`[role="group"][aria-label="${name}"]`)?.textContent
const checked = () => container.querySelector('[aria-checked="true"]')?.textContent
const question = () => {
  const group = container.querySelector('[role="radiogroup"]')
  return document.getElementById(group?.getAttribute("aria-labelledby") ?? "")?.textContent
}

describe("WhichFix", () => {
  const tests = () =>
    [...container.querySelectorAll("[data-test] > [data-tone]")].map((row) => [
      row.querySelector("small")?.textContent,
      row.getAttribute("data-tone"),
    ])

  it("opens, without JavaScript, on the fix that only the visible test likes", () => {
    container.innerHTML = renderToStaticMarkup(<WhichFix />)
    expect(question()).toBe("Which fix would you accept?")
    expect(checked()).toBe("Declare --dry-run")
    expect(tests()).toEqual([
      ["passed", "highlight"],
      ["failed", "danger"],
      ["passed", "ok"],
      ["passed", "ok"],
    ])
    expect(pane("What the tests said")).toContain("error: unknown option '--cap'")
    expect(container.textContent).toContain("Run on the host, not in the verifier's container.")
  })

  it("shows the change and the results of the fix you pick", async () => {
    await mount(<WhichFix />)
    await press("Allow unknown options")
    expect(pane("The change to src/cli.ts")).toContain("+  .allowUnknownOption(true)")
    expect(tests()).toEqual(Array(4).fill(["passed", "ok"]))
    await press("No fix")
    expect(pane("The change to src/cli.ts")).toContain("None. This is the code with the bug.")
    expect(tests().map(([result]) => result)).toEqual(["failed", "failed", "passed", "failed"])
  })
})

describe("ExactBytes", () => {
  it("opens, without JavaScript, on the edited workspace being refused", () => {
    container.innerHTML = renderToStaticMarkup(<ExactBytes />)
    expect(question()).toBe("What changed after you reviewed it?")
    expect(checked()).toBe("The workspace")
    expect(container.querySelector("[data-row]")?.getAttribute("data-tone")).toBe("danger")
    expect(pane("What the export tool found")).toContain("Workspace changed since review")
    expect(pane("What you reviewed")).toContain(REVIEWED.digest)
  })

  it("matches only when nothing changed, and says where the recording stops", async () => {
    await mount(<ExactBytes />)
    await press("Nothing")
    expect(container.querySelector("[data-row]")?.textContent).toBe("The digests match")
    expect(pane("What the export tool found")).toContain(REVIEWED.digest)
    expect(container.textContent).toContain("Every case stops before the container")
  })
})

describe.each([
  ["WhichFix", <WhichFix key="fix" />, FIXES],
  ["ExactBytes", <ExactBytes key="bytes" />, REVIEW_CASES],
] as const)("%s", (_name, element, cases) => {
  it("announces each choice in one live region, and every choice changes a pane", async () => {
    await mount(element)
    const live = container.querySelector('[role="status"]')
    const panes = new Set<string>()
    for (const { label, summary } of cases) {
      await press(label)
      expect(container.querySelectorAll('[role="status"]')).toHaveLength(1)
      expect(container.querySelector('[role="status"]')).toBe(live)
      expect(live?.textContent).toBe(summary)
      const groups = [...container.querySelectorAll('[role="group"]')]
      expect(groups).toHaveLength(2)
      panes.add(groups.map((group) => group.textContent).join("|"))
    }
    expect(panes.size).toBe(cases.length)
  })
})
