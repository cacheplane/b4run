// @vitest-environment jsdom
import { act, createElement } from "react"
import { createRoot } from "react-dom/client"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, describe, expect, it } from "vitest"
import { DocsNavGroups } from "./DocsNavGroups"
import { DocsNoScriptNav } from "./DocsNoScriptNav"
import { ALL_DOCS_PAGES, APP_DOCS_PAGES, DOCS_NAV, DOCS_PAGES, sidebarLabel } from "./nav"

const roots: ReturnType<typeof createRoot>[] = []
afterEach(async () => {
  for (const root of roots) await act(async () => root.unmount())
  roots.length = 0
  document.body.innerHTML = ""
})

describe("desktop docs sidebar groups", () => {
  it("collapses every section except the current page's", () => {
    const markup = renderToStaticMarkup(
      createElement(DocsNavGroups, { pathname: "/docs/deployment/vercel", variant: "sidebar" }),
    )
    const groups = [...markup.matchAll(/<details([^>]*)>([\s\S]*?)<\/details>/g)]
    expect(groups).toHaveLength(DOCS_NAV.length)
    const open = groups.filter(([, attributes]) => attributes?.includes("open"))
    expect(open).toHaveLength(1)
    expect(open[0]?.[2]).toContain(">Deploy<")
    expect(markup).toMatch(
      /<a(?=[^>]*href="\/docs\/deployment\/vercel")(?=[^>]*aria-current="page")/,
    )
    expect(markup.match(/data-docs-nav-item/g)).toHaveLength(DOCS_PAGES.length)
  })

  it("lists all App pages directly without Framework disclosures", () => {
    const markup = renderToStaticMarkup(
      createElement(DocsNavGroups, { pathname: "/docs/app", variant: "sidebar" }),
    )
    expect(markup).not.toContain("<details")
    expect(markup.match(/data-docs-nav-item/g)).toHaveLength(APP_DOCS_PAGES.length)
    for (const { href } of APP_DOCS_PAGES) expect(markup).toContain(`href="${href}"`)
    expect(markup).toContain(">Overview<")
    expect(markup).toContain(">iPhone<")
    expect(markup).toContain(">B4 agents<")
  })

  it("opens Reference and marks the API index on a package page", () => {
    const markup = renderToStaticMarkup(
      createElement(DocsNavGroups, { pathname: "/docs/api/sdk", variant: "sidebar" }),
    )
    expect(markup.match(/<details[^>]*\bopen/g)).toHaveLength(1)
    expect(markup).toMatch(/<a(?=[^>]*href="\/docs\/api")(?=[^>]*aria-current="true")/)
  })

  it("lists both audiences on the docs landing, all collapsed", () => {
    const markup = renderToStaticMarkup(
      createElement(DocsNavGroups, { pathname: "/docs", variant: "sidebar" }),
    )
    expect(markup).toContain('href="/docs/app/install"')
    expect(markup).toContain('href="/docs/tools"')
    expect(markup).not.toMatch(/<details[^>]*\bopen/)
  })

  it("reopens a collapsed current group and scrolls its link into the rail", async () => {
    const scroller = document.createElement("aside")
    scroller.setAttribute("data-docs-nav-scroller", "")
    document.body.append(scroller)
    scroller.getBoundingClientRect = () => ({ top: 0, bottom: 800, height: 800 }) as DOMRect
    const originalRect = HTMLElement.prototype.getBoundingClientRect
    HTMLElement.prototype.getBoundingClientRect = function rect(this: HTMLElement) {
      return this.getAttribute("aria-current") === "page"
        ? ({ top: 2075, bottom: 2105, height: 30 } as DOMRect)
        : originalRect.call(this)
    }
    try {
      const root = createRoot(scroller)
      roots.push(root)
      await act(async () =>
        root.render(
          createElement(DocsNavGroups, { pathname: "/docs/deployment/vercel", variant: "sidebar" }),
        ),
      )
      expect(scroller.scrollTop).toBeCloseTo(2075 - 800 / 3)

      const group = scroller.querySelector<HTMLDetailsElement>("details[open]")
      if (group) group.open = false
      await act(async () =>
        root.render(
          createElement(DocsNavGroups, { pathname: "/docs/deployment/node", variant: "sidebar" }),
        ),
      )
      expect(scroller.querySelector('[aria-current="page"]')?.closest("details")?.open).toBe(true)
    } finally {
      HTMLElement.prototype.getBoundingClientRect = originalRect
    }
  })
})

describe("sidebar labels", () => {
  it("are in sentence case, and names keep their capitals", () => {
    expect(
      ["Getting Started", "Edge and Hono", "AG-UI and Web Clients", "CLI Reference"].map(
        sidebarLabel,
      ),
    ).toEqual(["Getting started", "Edge and Hono", "AG-UI and web clients", "CLI reference"])
    // The app's pages are titled in sentence case already.
    for (const { label } of APP_DOCS_PAGES) expect(sidebarLabel(label)).toBe(label)
    for (const { label } of ALL_DOCS_PAGES)
      expect(sidebarLabel(label).toLowerCase()).toBe(label.toLowerCase())
  })
})

describe("no-JS docs navigation", () => {
  it("renders every docs link inside a noscript disclosure", () => {
    const markup = renderToStaticMarkup(createElement(DocsNoScriptNav))
    expect(markup).toMatch(/^<noscript><details[^>]*data-docs-noscript-nav/)
    for (const page of DOCS_PAGES) expect(markup).toContain(`href="${page.href}"`)
  })
})
