// @vitest-environment jsdom
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { renderToString } from "react-dom/server"
import { expect, it, vi } from "vitest"
import { HeaderInner } from "../HeaderInner"
import styles from "./header.module.css"

const location = vi.hoisted(() => ({ pathname: "/" }))
vi.mock("next/navigation", () => ({
  usePathname: () => location.pathname,
  useRouter: () => ({ push: vi.fn() }),
}))
it("renders the same header on every page", () => {
  const render = (pathname: string) => {
    location.pathname = pathname
    return renderToString(<HeaderInner repoUrl="https://github.com/cacheplane/b4run" />)
  }
  const home = render("/")
  // The bar leads with the app; the scaffold command lives in the mobile menu
  // and on /framework.
  expect(home.split("<dialog")[0]).not.toContain("npm create")
  // Only the active-link state and the column the bar aligns to (data-layout)
  // differ between pages. Compare the visible bar only; the mobile menu adds
  // the docs nav on docs pages.
  const strip = (html: string) =>
    html
      .split("<dialog")[0]
      ?.replace(/<button[^>]*data-header-docs-search[\s\S]*?<\/button>/, "")
      .replace(/ aria-current="page"/g, "")
      .replace(/ data-layout="[a-z]+"/, "")
  expect(strip(render("/docs/getting-started"))).toBe(strip(home))
  expect(strip(render("/blog"))).toBe(strip(home))
})

it("aligns the header with each page's column", () => {
  const layout = (pathname: string) => {
    location.pathname = pathname
    const html = renderToString(<HeaderInner repoUrl="https://github.com/cacheplane/b4run" />)
    return /data-layout="([a-z]+)"/.exec(html)?.[1]
  }
  expect(layout("/")).toBe("site")
  expect(layout("/blog")).toBe("site")
  expect(layout("/blog/tags/agents")).toBe("site")
  // A post keeps the container, so its header, article and footer share an edge.
  expect(layout("/blog/why-we-built-b4")).toBe("site")
  expect(layout("/docs/getting-started")).toBe("docs")
})

it("labels the main nav and offers docs search on every page", () => {
  const render = (pathname: string) => {
    location.pathname = pathname
    return renderToString(<HeaderInner repoUrl="https://github.com/cacheplane/b4run" />)
  }
  const docs = render("/docs/tools")
  expect(docs).toContain('aria-label="Main"')
  expect(docs).toMatch(
    /<button(?=[^>]*data-mobile-docs-search)(?=[^>]*aria-label="Search docs")(?=[^>]*data-ui="icon-button")/,
  )
  for (const pathname of ["/", "/blog"]) {
    const html = render(pathname)
    expect(html).toContain("data-mobile-docs-search")
    // Pages without the docs sidebar get the desktop search button instead.
    expect(html).toMatch(/<button(?=[^>]*data-header-docs-search)(?=[^>]*aria-haspopup="dialog")/)
    expect(html).toContain("data-docs-search-dialog")
  }
  expect(docs).not.toContain("data-header-docs-search")
})

const bar = (pathname: string) => {
  location.pathname = pathname
  const html = renderToString(<HeaderInner repoUrl="https://github.com/cacheplane/b4run" />)
  return /<nav[^>]*aria-label="Main"[^>]*>([\s\S]*?)<\/nav>/.exec(html)?.[1] ?? ""
}
/** The text left when every tag is gone, however the tags nest. */
const textOf = (html: string) => {
  let text = html
  for (let before = ""; before !== text; ) {
    before = text
    text = text.replace(/<[^>]*>/g, "")
  }
  return text
}
const links = (html: string) =>
  [...html.matchAll(/<a([^>]*)>([\s\S]*?)<\/a>/g)].map(([, attributes = "", body = ""]) => ({
    text: textOf(body),
    href: /href="([^"]*)"/.exec(attributes)?.[1],
    current: attributes.includes('aria-current="page"'),
    attributes,
  }))

it("leads with the app, then the framework, docs and blog, and ends with Download", () => {
  expect(links(bar("/")).map(({ text, href }) => [text, href])).toEqual([
    ["Agent Workspace", "/app"],
    ["Framework", "/framework"],
    ["Docs", "/docs"],
    ["Blog", "/blog"],
    // An icon link: its aria-label names it (below), and SiteLink adds the note.
    [" (opens in a new tab)", "https://github.com/cacheplane/b4run"],
    ["Download", "/app"],
  ])
  const download = links(bar("/")).at(-1)
  expect(download?.attributes).toContain('data-cta-id="header_download"')
})

it.each(["/", "/app", "/docs/tools", "/blog"])(
  "keeps Download ink on %s, so a page's own lime button is the only one",
  (pathname) => {
    const download = links(bar(pathname)).at(-1)
    expect(download?.text).toBe("Download")
    expect(download?.attributes).toContain('data-variant="primary"')
    expect(bar(pathname)).not.toContain('data-variant="accent"')
  },
)

it("keeps Download quiet on /framework, where the page leads with Get started", () => {
  location.pathname = "/framework"
  const html = renderToString(<HeaderInner repoUrl="https://github.com/cacheplane/b4run" />)
  const visible = html.split("<dialog")[0] ?? ""
  // The desktop bar's and the phone's.
  expect(visible.match(/data-variant="ghost"[^>]*data-cta-id="header_download"/g)).toHaveLength(2)
  expect(visible).not.toMatch(/data-variant="(primary|accent)"/)
})

it("offers Download in ink on a phone wide enough for it, before search and the menu", () => {
  location.pathname = "/"
  const html = renderToString(<HeaderInner repoUrl="https://github.com/cacheplane/b4run" />)
  const phone = html.split("</nav>")[1]?.split("<dialog")[0] ?? ""
  expect(phone).toMatch(
    /<a data-ui="button" data-variant="primary"[^>]*data-cta-id="header_download"[^>]*>Download<\/a>/,
  )
  expect(phone.indexOf("Download")).toBeLessThan(phone.indexOf("data-mobile-docs-search"))
  const css = readFileSync(resolve(__dirname, "header.module.css"), "utf8")
  expect(css).toMatch(/\n\.phoneDownload \{\s*display: none;/)
  expect(css).toMatch(/@container site-bar \(min-width: 328px\) \{\s*\.phoneDownload/)
})

it.each([
  ["/", []],
  ["/app", ["Agent Workspace"]],
  ["/app/help/iphone", ["Agent Workspace"]],
  ["/framework", ["Framework"]],
  ["/docs/tools", ["Docs"]],
  ["/blog/tags/agents", ["Blog"]],
])("on %s marks %j as the current page", (pathname, current) => {
  expect(
    links(bar(pathname))
      .filter((link) => link.current)
      .map((link) => link.text),
  ).toEqual(current)
})

it("names the GitHub icon link and suppresses its ↗", () => {
  const github = links(bar("/")).find(
    (link) =>
      link.href !== undefined && new URL(link.href, "https://b4.run").hostname === "github.com",
  )
  expect(github?.attributes).toContain('aria-label="GitHub (opens in a new tab)"')
  expect(github?.attributes).toContain("data-no-arrow")
})

it("sits in the shared container, exactly --header-h tall, and never wraps", () => {
  location.pathname = "/"
  const html = renderToString(<HeaderInner repoUrl="https://github.com/cacheplane/b4run" />)
  expect(html).toMatch(new RegExp(`<div data-ui="container" class="${styles.bar}"`))
  const css = readFileSync(resolve(__dirname, "header.module.css"), "utf8")
  expect(css).toMatch(/\.bar\s*\{[^}]*height:\s*calc\(var\(--header-h\) - 1px\)/)
  expect(css).toMatch(/\.nav\s*\{[^}]*white-space:\s*nowrap/)
})

it("hides GitHub and the search label from view until 1024px, so the tablet bar fits", () => {
  // Off by default; the 64rem block turns them on.
  const css = readFileSync(resolve(__dirname, "header.module.css"), "utf8")
  expect(css).toMatch(/\n\.secondary\s*\{\s*display:\s*none;/)
  expect(css).toMatch(
    /@media \(min-width: 64rem\) \{[\s\S]*?\.secondary\s*\{\s*display:\s*inline-flex;/,
  )
  expect(bar("/")).toMatch(
    new RegExp(
      `<span class="${styles.secondary}"><a[^>]*aria-label="GitHub \\(opens in a new tab\\)"`,
    ),
  )
  // The visible label is the accessible name: no aria-label says something else.
  const search = /<button[^>]*data-header-docs-search[\s\S]*?<\/button>/.exec(bar("/"))?.[0]
  expect(search).toContain('<span class="max-lg:sr-only">Search docs</span>')
  expect(search).not.toContain("aria-label")
})
