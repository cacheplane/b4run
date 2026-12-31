import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { Figure } from "./Figure"

describe("Figure", () => {
  it("numbers its caption and is named by it", () => {
    const html = renderToStaticMarkup(
      <Figure number={2} caption="A call has one status.">
        <p>Body</p>
      </Figure>,
    )
    expect(html).toContain(
      '<figcaption id="figure-2-caption"><b>Figure 2.</b> A call has one status.</figcaption>',
    )
    expect(html).toContain('aria-labelledby="figure-2-caption"')
    expect(html).toContain("<p>Body</p>")
  })

  it("is as wide as the text unless it asks for more", () => {
    const widthOf = (width?: "wide" | "full") => {
      const html = renderToStaticMarkup(
        <Figure number="1" caption="One." {...(width ? { width } : {})}>
          x
        </Figure>,
      )
      expect(html).toMatch(/^<figure data-figure="true"/)
      return /data-width="(\w+)"/.exec(html)?.[1]
    }
    expect([widthOf(), widthOf("wide"), widthOf("full")]).toEqual(["text", "wide", "full"])
  })

  it.each(["", "  \n"])("throws for the blank caption %j, naming the figure", (caption) => {
    expect(() =>
      renderToStaticMarkup(
        <Figure number={3} caption={caption}>
          x
        </Figure>,
      ),
    ).toThrow("Figure 3 needs a caption")
  })
})
