import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { renderToStaticMarkup } from "react-dom/server"
import { expect, it } from "vitest"
import { DeveloperHome } from "./DeveloperHome"

const css = (path: string) => readFileSync(resolve(__dirname, path), "utf8")
const rule = (source: string, selector: string) => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  return new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`).exec(source)?.[1] ?? ""
}

// WCAG 1.4.1: no link may differ from the text around it by colour alone. Every
// link on the page is a text link (weight and a drawn ›), a button, a chip or
// the terminal's tree row; there is no bare <a>.
it("draws every link on the page as one of the shared link forms", async () => {
  const html = renderToStaticMarkup(await DeveloperHome())
  const links = [...html.matchAll(/<a ([^>]*)>/g)].map((match) => match[1] ?? "")
  expect(links.length).toBeGreaterThan(30)
  for (const attributes of links) {
    expect(attributes).toMatch(
      /data-ui="(?:text-link|button)"|data-chip=|href="#first-agent"|target="_blank"/,
    )
  }
  expect(html).not.toContain("→")
})

// The code frame's header rule sits in @layer components of the shared sheet.
it("gives a source link in the shared code header the panel accent", () => {
  expect(css("../../styles/ui.css")).toMatch(
    /\[data-code-header\] a \{[^}]*text-decoration-color:\s*var\(--color-panel-accent\)/,
  )
})

it("leaves link-shaped controls without the underline", () => {
  expect(rule(css("tour/tour.module.css"), ".chips .chip")).toMatch(/text-decoration:\s*none/)
  expect(rule(css("scaffold-terminal.module.css"), ".agent[href]")).toMatch(
    /text-decoration:\s*none/,
  )
})
