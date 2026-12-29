import { renderToStaticMarkup } from "react-dom/server"
import { expect, it } from "vitest"
import * as diagrams from "./NavlogDiagrams"

it("puts every diagram in a named region the keyboard can reach and scroll", () => {
  const entries = Object.entries(diagrams)
  expect(entries).toHaveLength(4)
  const names = entries.map(([, Diagram]) => {
    const html = renderToStaticMarkup(<Diagram />)
    const region = /<section [^>]*>/.exec(html)?.[0] ?? ""
    expect(region).toContain('tabindex="0"')
    return /aria-label="([^"]+), diagram"/.exec(region)?.[1]
  })
  expect(new Set(names).size).toBe(4)
})
