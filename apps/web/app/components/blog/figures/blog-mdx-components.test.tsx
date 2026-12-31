// @vitest-environment jsdom
import { evaluate } from "@mdx-js/mdx"
import * as runtime from "react/jsx-runtime"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { useMDXComponents as siteMdxComponents } from "../../../../mdx-components"
import { blogMdxComponents } from "./blog-mdx-components"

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

  it("stays out of the map docs pages use", () => {
    const site = siteMdxComponents({})
    for (const name of Object.keys(blogMdxComponents)) expect(site).not.toHaveProperty(name)
  })
})
