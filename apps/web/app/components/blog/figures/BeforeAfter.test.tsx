// @vitest-environment jsdom
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { BeforeAfter } from "./BeforeAfter"

const panes = (element: React.ReactNode) => {
  document.body.innerHTML = renderToStaticMarkup(element)
  return [...document.querySelectorAll('[role="group"]')].map((pane) => [
    pane.getAttribute("aria-label"),
    pane.textContent,
  ])
}

describe("BeforeAfter", () => {
  it("labels both panes, before first", () => {
    expect(panes(<BeforeAfter before="old row" after="new row" />)).toEqual([
      ["Before", "Beforeold row"],
      ["After", "Afternew row"],
    ])
  })

  it("takes its own labels", () => {
    const labels = panes(
      <BeforeAfter beforeLabel="0.14" afterLabel="0.15" before="old row" after="new row" />,
    )
    expect(labels.map(([label]) => label)).toEqual(["0.14", "0.15"])
  })

  it("ships no client code", () => {
    expect(readFileSync(resolve(__dirname, "BeforeAfter.tsx"), "utf8")).not.toContain("use client")
  })
})
