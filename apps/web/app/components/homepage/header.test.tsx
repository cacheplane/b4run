// @vitest-environment jsdom
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { act } from "react"
import { createRoot } from "react-dom/client"
import { renderToString } from "react-dom/server"
import { expect, it, vi } from "vitest"
import { DesktopLinks } from "../DesktopLinks"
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
      ?.replace(/ data-active="true"/g, "")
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

it.each(["/", "/blog", "/docs/tools"])(
  "keeps shortcut search without navbar triggers on %s",
  (pathname) => {
    location.pathname = pathname
    const html = renderToString(<HeaderInner repoUrl="https://github.com/cacheplane/b4run" />)
    expect(html).toContain('aria-label="Main"')
    expect(html).toContain("data-docs-search-dialog")
    expect(html).not.toMatch(/data-(mobile|header)-docs-search/)
  },
)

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
  const doc = new DOMParser().parseFromString(bar("/"), "text/html")
  expect(
    [...doc.querySelectorAll('button[aria-expanded="false"]')].map((b) => b.textContent),
  ).toEqual(["Agent Workspace", "Framework", "Docs"])
  expect(links(bar("/")).map(({ text, href }) => [text, href])).toEqual([
    ["Blog", "/blog"],
    // An icon link: its aria-label names it (below), and SiteLink adds the note.
    [" (opens in a new tab)", "https://github.com/cacheplane/b4run"],
    ["Download", "/app/download"],
  ])
  const download = links(bar("/")).at(-1)
  expect(download?.attributes).toContain('data-cta-id="header_download"')
})

it.each(["/", "/app/download", "/framework", "/docs/tools", "/blog"])(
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

it("offers Download in ink on a phone wide enough for it, before the menu", () => {
  location.pathname = "/"
  const html = renderToString(<HeaderInner repoUrl="https://github.com/cacheplane/b4run" />)
  const phone = html.split("</nav>")[1]?.split("<dialog")[0] ?? ""
  expect(phone).toMatch(
    /<a data-ui="button" data-variant="primary"[^>]*data-cta-id="header_download"[^>]*>Download<\/a>/,
  )
  expect(phone.indexOf("Download")).toBeLessThan(phone.indexOf("Open menu"))
  const css = readFileSync(resolve(__dirname, "header.module.css"), "utf8")
  expect(css).toMatch(/\n\.phoneDownload \{\s*display: none;/)
  expect(css).toMatch(/@container site-bar \(min-width: 328px\) \{\s*\.phoneDownload/)
})

it.each([
  ["/", "Agent Workspace"],
  ["/app/download", "Agent Workspace"],
  ["/framework", "Framework"],
  ["/docs/tools", "Docs"],
  ["/blog/tags/agents", "Blog"],
])("marks the current section on %s", (pathname, current) => {
  const doc = new DOMParser().parseFromString(bar(pathname), "text/html")
  expect(doc.querySelector("[data-active], [aria-current]")?.textContent).toBe(current)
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

it("opens one panel at a time and restores trigger focus on Escape", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  )
  vi.stubGlobal("matchMedia", () => ({ addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  try {
    await act(() => root.render(<DesktopLinks pathname="/" />))
    const destinations = [
      [
        "/#capabilities-title",
        "/#agents-title",
        "/docs/app/install",
        "/docs/app/iphone",
        "/docs/app",
      ],
      [
        "/framework",
        "/framework#first-agent",
        "https://github.com/cacheplane/b4run/tree/main/examples",
        "https://navlog-web.vercel.app",
        "/docs/getting-started",
      ],
      [
        "/docs/app",
        "/docs/app/first-conversation",
        "/docs/app/troubleshooting",
        "/docs/getting-started",
        "/docs/recipes",
        "/docs/deployment",
        "/docs/api",
        "/docs/cli",
        "/docs/configuration",
        "/docs",
      ],
    ]
    for (const [index, button] of [...host.querySelectorAll("button")].entries()) {
      await act(() => button.click())
      expect(host.querySelectorAll('[aria-expanded="true"]')).toHaveLength(1)
      const panel = document.getElementById(button.getAttribute("aria-controls") ?? "")
      expect([...(panel?.querySelectorAll("a") ?? [])].map((a) => a.getAttribute("href"))).toEqual(
        destinations[index],
      )
    }
    host.querySelector<HTMLAnchorElement>("[data-columns] a")?.focus()
    await act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))
    })
    expect(host.querySelector("[data-columns]")).toBeNull()
    expect(document.activeElement?.textContent).toBe("Docs")
  } finally {
    await act(() => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})
