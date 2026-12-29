// @vitest-environment jsdom
import { act, type ComponentType, type ReactNode } from "react"
import { createRoot } from "react-dom/client"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
// Aliased: MDX requires the hook name, but this is a plain factory.
import { useMDXComponents as buildMdxComponents } from "../../../mdx-components"
import { track } from "../../lib/analytics/client"
import { Pre } from "./CodeBlock"
import { CodeGroup } from "./CodeGroup"
import { Step, Steps } from "./Steps"
import { Tab, Tabs } from "./Tabs"

vi.mock("../../lib/analytics/client", async () => ({
  track: vi.fn(),
  copyCodeEventFor: (
    await vi.importActual<typeof import("../../lib/analytics/client")>("../../lib/analytics/client")
  ).copyCodeEventFor,
}))

describe("MDX hooks the CSS keys off", () => {
  it("Steps renders an ordered list with a number span directly inside each item", () => {
    const html = renderToStaticMarkup(
      <Steps>
        <Step title="Install">Run the installer.</Step>
        <Step title="Run">Start the dev server.</Step>
      </Steps>,
    )
    expect(html).toMatch(/^<ol data-prose-steps/)
    expect(html).toMatch(/<li[^>]*><span[^>]*>1<\/span>/)
    expect(html).toMatch(/<li[^>]*><span[^>]*>2<\/span>/)
    expect(html.match(/<li/g)).toHaveLength(2)
  })

  it("Tabs renders a tablist with exactly one selected tab", () => {
    const html = renderToStaticMarkup(
      <Tabs>
        <Tab label="npm">npm install</Tab>
        <Tab label="pnpm">pnpm add</Tab>
      </Tabs>,
    )
    expect(html).toMatch(/^<div data-prose-tabs/)
    expect(html).toContain('role="tablist"')
    expect(html.match(/role="tab"/g)).toHaveLength(2)
    expect(html.match(/aria-selected="true"/g)).toHaveLength(1)
    expect(html).toContain("npm install")
    expect(html).not.toContain("pnpm add")
  })

  it("CodeGroup renders the frame and header, and only the active <pre>", () => {
    const html = renderToStaticMarkup(
      <CodeGroup>
        <pre data-language="ts">
          <code>const a = 1</code>
        </pre>
        <pre data-language="js">
          <code>var a = 1</code>
        </pre>
      </CodeGroup>,
    )
    expect(html).toMatch(/^<div data-code-frame/)
    expect(html).toContain("data-code-header")
    expect(html.match(/role="tab"/g)).toHaveLength(2)
    expect(html.match(/<pre/g)).toHaveLength(1)
    expect(html).toContain("const a = 1")
    expect(html).not.toContain("var a = 1")
  })

  it("CodeGroup tabs move with the arrow keys and label their panel", async () => {
    const container = document.createElement("div")
    document.body.append(container)
    const root = createRoot(container)
    await act(async () =>
      root.render(
        <CodeGroup>
          <pre data-language="ts">
            <code>const a = 1</code>
          </pre>
          <pre data-language="js">
            <code>var a = 1</code>
          </pre>
        </CodeGroup>,
      ),
    )
    const tabs = [...container.querySelectorAll<HTMLElement>('[role="tab"]')]
    expect(tabs.map((tab) => tab.tabIndex)).toEqual([0, -1])
    tabs[0]?.focus()
    await act(async () => {
      tabs[0]?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }))
    })
    expect(document.activeElement).toBe(tabs[1])
    const panel = container.querySelector('[role="tabpanel"]')
    expect(panel?.textContent).toContain("var a = 1")
    expect(panel?.getAttribute("aria-labelledby")).toBe(tabs[1]?.id)
    await act(async () => root.unmount())
  })

  it("CodeGroup never shows another tab's code as copied", async () => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async () => {} },
    })
    const container = document.createElement("div")
    document.body.append(container)
    const root = createRoot(container)
    await act(async () =>
      root.render(
        <CodeGroup>
          <pre data-language="ts">
            <code>const a = 1</code>
          </pre>
          <pre data-language="js">
            <code>var a = 1</code>
          </pre>
        </CodeGroup>,
      ),
    )
    const copied = () => container.querySelector("[data-code-copy]")?.getAttribute("data-copied")
    await act(async () => container.querySelector<HTMLElement>("[data-code-copy]")?.click())
    expect(copied()).toBe("true")
    await act(async () => container.querySelectorAll<HTMLElement>('[role="tab"]')[1]?.click())
    expect(copied()).toBe("false")
    await act(async () => root.unmount())
  })

  it("offers to wrap only code that is cut off, and marks the cut edge", async () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(300)
    const width = vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(300)
    const render = async (node: ReactNode) => {
      const container = document.createElement("div")
      const root = createRoot(container)
      await act(async () => root.render(node))
      return { container, root }
    }
    const block = (
      <Pre data-language="ts">
        <code>const a = 1</code>
      </Pre>
    )
    const fits = await render(block)
    expect(fits.container.querySelector("[data-code-wrap]")).toBeNull()
    await act(async () => fits.root.unmount())

    width.mockReturnValue(900)
    const { container, root } = await render(block)
    const body = container.querySelector("[data-code-body]")
    const button = container.querySelector<HTMLButtonElement>("[data-code-wrap]")
    expect(body?.getAttribute("data-scroll-edges")).toBe("end")
    expect(button?.getAttribute("aria-pressed")).toBe("false")
    width.mockReturnValue(300)
    await act(async () => button?.click())
    expect(body?.hasAttribute("data-wrapped")).toBe(true)
    // Still there once nothing is cut off, so the choice can be undone.
    expect(container.querySelector("[data-code-wrap]")?.getAttribute("aria-pressed")).toBe("true")
    await act(async () => root.unmount())
    vi.restoreAllMocks()
  })

  it("a prompt in a code block arrives wrapped, and ordinary code does not", () => {
    const MdxPre = buildMdxComponents({}).pre as ComponentType<{
      children: ReactNode
    }>
    const html = (line: string) =>
      renderToStaticMarkup(
        <MdxPre>
          <code>{`const a = 1\n${line}`}</code>
        </MdxPre>,
      )
    expect(html("x".repeat(161))).toContain("data-wrapped")
    expect(html("x".repeat(160))).not.toContain("data-wrapped")
  })

  it("a code copy on /docs/* reports docs:copy_code_click with code_lang and not the code", async () => {
    history.replaceState(null, "", "/docs/x")
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async () => {} },
    })
    const container = document.createElement("div")
    document.body.append(container)
    const root = createRoot(container)
    await act(async () =>
      root.render(
        <Pre data-language="ts">
          <code>const secret = 1</code>
        </Pre>,
      ),
    )
    await act(async () =>
      container.querySelector<HTMLButtonElement>("[aria-label='Copy code']")?.click(),
    )
    expect(track).toHaveBeenCalledWith("docs:copy_code_click", {
      code_lang: "ts",
    })
    expect(track).toHaveBeenCalledWith("docs:code_copied", {
      code_lang: "ts",
      source_page: "/docs/x",
    })
    expect(JSON.stringify(vi.mocked(track).mock.calls)).not.toContain("secret")

    vi.mocked(track).mockClear()
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined })
    await act(async () =>
      container.querySelector<HTMLButtonElement>("[aria-label='Copy code']")?.click(),
    )
    expect(vi.mocked(track).mock.calls).toEqual([["docs:copy_code_click", { code_lang: "ts" }]])
    await act(async () => root.unmount())
  })

  it.each([
    ["/blog/x", "blog:copy_code_click"],
    ["/", undefined],
  ])("a code copy on %s reports %s", async (path, event) => {
    vi.mocked(track).mockClear()
    history.replaceState(null, "", path)
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async () => {} },
    })
    const container = document.createElement("div")
    document.body.append(container)
    const root = createRoot(container)
    await act(async () =>
      root.render(
        <Pre data-language="ts">
          <code>const a = 1</code>
        </Pre>,
      ),
    )
    await act(async () =>
      container.querySelector<HTMLButtonElement>("[aria-label='Copy code']")?.click(),
    )
    if (event) {
      expect(track).toHaveBeenCalledWith(event, { code_lang: "ts" })
      expect(track).toHaveBeenCalledWith("blog:code_copied", { code_lang: "ts", source_page: path })
    } else expect(track).not.toHaveBeenCalled()
    await act(async () => root.unmount())
  })
})
