import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { MobileDocsNav } from "./MobileDocsNav"
import { ALL_DOCS_PAGES } from "./nav"

describe("MobileDocsNav", () => {
  const render = (pathname: string) =>
    renderToStaticMarkup(createElement(MobileDocsNav, { pathname, onNavigate: () => undefined }))

  it.each([
    ["/docs/app/install", "Install and connect agents"],
    ["/docs/getting-started", "Build your first agent"],
    ["/docs/testing", "Test and evaluate"],
    ["/docs/api/sdk", "@b4run/sdk"],
    ["/docs/configuration", "CLI and configuration"],
  ])("opens only the active topic on %s", (pathname, topic) => {
    const markup = render(pathname)
    const open = [...markup.matchAll(/<details[^>]* open[^>]*>([\s\S]*?)<\/details>/g)]
    expect(open).toHaveLength(1)
    expect(open[0]?.[1]).toContain(`>${topic}<`)
    expect(open[0]?.[1]).toMatch(
      new RegExp(`<a(?=[^>]*href="${pathname}")(?=[^>]*aria-current="page")`),
    )
    expect(markup.match(/aria-current=/g)).toHaveLength(1)
  })

  it("keeps the guide topics reachable while browsing API symbols", () => {
    const markup = render("/docs/api/sdk/agent")
    expect(markup).toContain("Install and connect agents")
    expect(markup).toContain("Routes and tools")
    expect(markup.match(/href="\/docs\/api\/sdk"/g)).toHaveLength(1)
  })

  it("offers every guide and package once without selecting a product", () => {
    const markup = render("/")
    expect(markup).toContain('<nav aria-label="Documentation"')
    expect(markup).not.toContain("aria-pressed")
    expect(markup).not.toContain("aria-current")
    expect(markup).not.toMatch(/<details[^>]* open/)
    const links = [...markup.matchAll(/href="([^"]+)"/g)].map((match) => match[1])
    expect(links.sort()).toEqual(ALL_DOCS_PAGES.map((page) => page.href).sort())
    expect(new Set(links).size).toBe(links.length)
  })
})
