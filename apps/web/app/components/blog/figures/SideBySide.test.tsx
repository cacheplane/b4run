// @vitest-environment jsdom
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { SideBySide, SideBySidePane } from "./SideBySide"

describe("SideBySide", () => {
  it("labels every pane, in order", () => {
    document.body.innerHTML = renderToStaticMarkup(
      <SideBySide>
        <SideBySidePane label="Live chat">one</SideBySidePane>
        <SideBySidePane label="Restored tomorrow">two</SideBySidePane>
      </SideBySide>,
    )
    const panes = [...document.querySelectorAll('[role="group"]')]
    expect(panes.map((pane) => [pane.getAttribute("aria-label"), pane.textContent])).toEqual([
      ["Live chat", "Live chatone"],
      ["Restored tomorrow", "Restored tomorrowtwo"],
    ])
  })

  it("ships no client code", () => {
    expect(readFileSync(resolve(__dirname, "SideBySide.tsx"), "utf8")).not.toContain("use client")
  })
})
