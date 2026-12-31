// @vitest-environment jsdom
import { evaluate } from "@mdx-js/mdx"
import * as runtime from "react/jsx-runtime"
import { renderToStaticMarkup } from "react-dom/server"
import { prerender } from "react-dom/static"
import { describe, expect, it, vi } from "vitest"
import { useMDXComponents as siteMdxComponents } from "../../../../mdx-components"
import { blogMdxComponents } from "./blog-mdx-components"

// The `next/dynamic` that Next's bundler gives the app router; Vitest finds the
// pages one, which renders nothing here.
vi.mock("next/dynamic", async () => {
  const { default: dynamic } = await import("next/dist/shared/lib/app-dynamic")
  return { default: dynamic }
})

const SOURCE = `
Some text.

<Figure number={1} caption="A failed call says what it could not find." width="wide">
  <BeforeAfter before="searchCorpus failed" after="Couldn't find KXYZ" />
</Figure>

<Figure number="2" caption="Two threads, one status.">
  <SideBySide>
    <SideBySidePane label="Live chat">Looked up KBDN</SideBySidePane>
    <SideBySidePane label="Restored tomorrow">Looked up KBDN</SideBySidePane>
  </SideBySide>
</Figure>
`

describe("blogMdxComponents", () => {
  it("renders the figure kit from a post's MDX", async () => {
    const { default: Content } = await evaluate(SOURCE, runtime)
    document.body.innerHTML = renderToStaticMarkup(
      <Content components={siteMdxComponents(blogMdxComponents)} />,
    )
    const figures = [...document.querySelectorAll<HTMLElement>("figure[data-figure]")]
    expect(
      figures.map((f) => [f.dataset.width, f.querySelector("figcaption")?.textContent]),
    ).toEqual([
      ["wide", "Figure 1. A failed call says what it could not find."],
      ["text", "Figure 2. Two threads, one status."],
    ])
    const labels = [...document.querySelectorAll('[role="group"]')].map((pane) =>
      pane.getAttribute("aria-label"),
    )
    expect(labels).toEqual(["Before", "After", "Live chat", "Restored tomorrow"])
  })

  it("renders the 0.15 post's figures inside a frame", async () => {
    const { default: Content } = await evaluate(
      [
        '<Figure number={1} width="wide" caption="One."><ToolStepEndings /></Figure>',
        '<Figure number={2} caption="Two."><FailedLabel /></Figure>',
      ].join("\n\n"),
      runtime,
    )
    const html = await new Response(
      (await prerender(<Content components={siteMdxComponents(blogMdxComponents)} />)).prelude,
    ).text()
    expect(html).toContain("Cancelled lookup")
    expect(html).toContain("searchCorpus failed")
  })

  it("stays out of the map docs pages use", () => {
    const site = siteMdxComponents({})
    for (const name of Object.keys(blogMdxComponents)) expect(site).not.toHaveProperty(name)
  })
})
