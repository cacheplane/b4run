// @vitest-environment jsdom
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { renderToString } from "react-dom/server"
import { afterEach, describe, expect, it, vi } from "vitest"
import { CodePanel } from "./CodePanel"
import { HANG_MAX, HANG_STEP, hangForHtml } from "./code-hang"
import { highlightCode } from "./highlight"
import { prepareTourCode } from "./tour/tour-sources"

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root | undefined
afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  vi.restoreAllMocks()
})

it("renders source markup as inert text", async () => {
  const code = await highlightCode(
    '<script>alert("inert")</script>',
    "typescript",
    "example.ts",
    "https://example.com/source",
  )
  const html = renderToString(<CodePanel code={code} />)
  expect(html).not.toContain('<script>alert("inert")</script>')
  expect(html).toContain("&lt;")
  // Token colours are classes from app/styles/syntax.css, not inline styles.
  expect(html).toContain('class="sh')
  expect(html).not.toContain("style=")
})

it("renders and copies a file whole, with visual wrapping only", async () => {
  const { eval: smoke } = await prepareTourCode()
  const container = document.createElement("div")
  document.body.replaceChildren(container)
  root = createRoot(container)
  const writeText = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } })
  await act(async () => root?.render(<CodePanel code={smoke} />))
  const rendered = [...container.querySelectorAll("pre code > span")]
    .map((line) => (line.lastElementChild?.textContent ?? "").trimEnd())
    .join("\n")
  expect(rendered.trimEnd()).toBe(smoke.raw.trimEnd())
  expect(container.querySelector("[aria-expanded]")).toBeNull()
  await act(async () => container.querySelector<HTMLButtonElement>("button")?.click())
  expect(writeText).toHaveBeenCalledWith(smoke.raw)
})

describe("the hanging indent of a wrapped line", () => {
  it("reads the indentation through highlightCode's spans", () => {
    expect(hangForHtml('<span class="a">    </span><span class="b">x</span>')).toBe(8)
    expect(hangForHtml('<span class="a">&lt;x</span>')).toBe(HANG_STEP)
    // Spaces inside a tag (its attributes) aren't indentation.
    expect(hangForHtml('<span class="a b c" style="x: y">  z</span>')).toBe(6)
    expect(hangForHtml("<span>\tz</span>")).toBe(6)
    expect(hangForHtml(`<span>${" ".repeat(40)}</span>`)).toBe(HANG_MAX)
  })

  it("sits on each line's text, not on its number", async () => {
    const { eval: smoke } = await prepareTourCode()
    const panel = document.createElement("div")
    panel.innerHTML = renderToString(<CodePanel code={smoke} />)
    const lines = [...panel.querySelectorAll("pre code > span")].map((line) => [...line.children])
    expect(lines.length).toBeGreaterThan(5)
    for (const [number, text] of lines) {
      expect(number?.hasAttribute("data-hang")).toBe(false)
      expect(text?.hasAttribute("data-hang")).toBe(true)
    }
    const deep = lines.find(([, text]) => text?.textContent === '      name: "ada",')
    expect(deep?.[1]?.getAttribute("data-hang")).toBe("10")
  })

  it("has a rule in ui.css for every value", () => {
    const css = readFileSync(resolve(__dirname, "../../styles/ui.css"), "utf8")
    const layered = css.slice(css.indexOf("@layer components {"))
    for (let n = HANG_STEP; n <= HANG_MAX; n += 1) {
      expect(layered, `data-hang=${n}`).toMatch(
        new RegExp(
          `\\[data-hang="${n}"\\] \\{\\s*padding-left: ${n}ch;\\s*text-indent: -${n}ch;\\s*\\}`,
        ),
      )
    }
  })
})
