// @vitest-environment jsdom
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, resolve } from "node:path"
import type { ComponentType, ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import { useMDXComponents } from "../mdx-components"
import { TabPill } from "./components/mdx/CodeBlock"
import { CodeGroup } from "./components/mdx/CodeGroup"
import { ReadingLayout } from "./components/ReadingLayout"
import RootLayout from "./layout"

vi.mock("next/font/google", () => ({
  Hanken_Grotesk: () => ({ variable: "font-hanken" }),
  JetBrains_Mono: () => ({ variable: "font-mono" }),
}))
vi.mock("./components/Header", () => ({ Header: () => <header>header</header> }))
vi.mock("./lib/analytics/SiteSignals", () => ({ SiteSignals: () => null }))

const appDir = resolve(__dirname)
const read = (path: string) => readFileSync(resolve(appDir, path), "utf8")

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sourceFiles(path)
    return /\.(tsx?|css)$/.test(name) && !/\.test\./.test(name) ? [path] : []
  })
}

function renderRoot(): Document {
  const html = renderToStaticMarkup(
    <RootLayout>
      <p>page</p>
    </RootLayout>,
  )
  return new DOMParser().parseFromString(html, "text/html")
}

describe("site footer", () => {
  it("is rendered on the server for every route, so hydration cannot drop it", () => {
    const doc = renderRoot()
    expect(doc.querySelectorAll("footer[data-site-footer]")).toHaveLength(1)
    expect(read("layout.tsx")).not.toMatch(/HideOnDocs|usePathname/)
  })

  it("is hidden by CSS only where the docs layout renders its marker", () => {
    expect(read("docs/layout.tsx")).toMatch(/<div data-docs-layout(?:\s[^>]*)?>/)
    expect(read("styles/base.css")).toMatch(
      /body:has\(\[data-docs-layout\]\) \[data-site-footer\] \{\s*display: none;/,
    )
  })
})

describe("skip link and landmarks", () => {
  it("puts the skip link first in the body, pointing at #content", () => {
    const doc = renderRoot()
    const first = doc.body.querySelector("a, button, input, [tabindex]")
    expect(first?.textContent).toBe("Skip to content")
    expect(first?.getAttribute("href")).toBe("#content")
  })

  it("leaves <main> to each page instead of wrapping every route", () => {
    expect(renderRoot().querySelectorAll("main")).toHaveLength(0)
  })

  it("wraps only the article column of a reading layout in <main>", () => {
    const html = renderToStaticMarkup(
      <ReadingLayout
        left={<nav>sidebar</nav>}
        leftLabel="Docs sidebar"
        right={<nav>toc</nav>}
        rightLabel="Page contents"
      >
        <article>body</article>
      </ReadingLayout>,
    )
    const doc = new DOMParser().parseFromString(html, "text/html")
    const mains = doc.querySelectorAll("main")
    expect(mains).toHaveLength(1)
    const main = mains[0]
    expect(main?.id).toBe("content")
    expect(main?.getAttribute("tabindex")).toBe("-1")
    expect(main?.querySelector("article")).not.toBeNull()
    expect(main?.querySelector("aside")).toBeNull()
    expect(main?.closest("aside")).toBeNull()
    // Two complementary landmarks must be told apart (axe landmark-unique).
    expect([...doc.querySelectorAll("aside")].map((a) => a.getAttribute("aria-label"))).toEqual([
      "Docs sidebar",
      "Page contents",
    ])
  })

  it("gives every non-reading page its own focusable <main id=content>", () => {
    for (const path of [
      "components/homepage/DeveloperHome.tsx",
      "blog/page.tsx",
      "blog/[slug]/page.tsx",
      "blog/tags/[tag]/page.tsx",
      "not-found.tsx",
      "components/ErrorPage.tsx",
    ]) {
      expect(read(path), path).toMatch(/<main id="content" tabIndex=\{-1\}/)
    }
  })
})

describe("fonts", () => {
  it("puts both font variables on <html>, so every route shares them", () => {
    expect(renderRoot().documentElement.className.split(" ")).toEqual(["font-hanken", "font-mono"])
  })

  it("preloads only the text face, and loads a true italic", () => {
    const fonts = read("fonts.ts")
    const [text = "", italic = "", mono = ""] = [...fonts.matchAll(/_\w+\(\{([^}]*)\}\)/g)].map(
      (m) => m[1] as string,
    )
    expect(text).not.toContain("preload")
    expect(italic).toContain('style: ["italic"]')
    expect(italic).toContain("preload: false")
    expect(mono).toContain("preload: false")
  })

  it("no longer loads Inter, Fraunces or a display font", () => {
    const files = [...sourceFiles(appDir), resolve(appDir, "../mdx-components.tsx")]
    for (const file of files) {
      const source = readFileSync(file, "utf8")
      expect(source, file).not.toMatch(
        /Fraunces|--font-fraunces|--font-inter|font-display|'opsz'|'SOFT'/,
      )
    }
  })
})

describe("keyboard-reachable scroll regions", () => {
  it("makes the prose table wrapper a named, focusable region", () => {
    const Table = useMDXComponents({}).table as ComponentType<{ children?: ReactNode }>
    const html = renderToStaticMarkup(<Table />)
    const wrapper = new DOMParser()
      .parseFromString(html, "text/html")
      .querySelector("[data-prose-table]")
    // A <section> with an accessible name is a region landmark.
    expect(wrapper?.tagName).toBe("SECTION")
    expect(wrapper?.getAttribute("aria-label")).toBeTruthy()
    expect(wrapper?.getAttribute("tabindex")).toBe("0")
  })

  it("scrolls code tabs in one row that the selected, focusable tab makes reachable", () => {
    const html = renderToStaticMarkup(
      <CodeGroup>
        <pre data-language="ts">
          <code>const a = 1</code>
        </pre>
        <pre data-language="js">
          <code>var a = 1</code>
        </pre>
      </CodeGroup>,
    )
    const strip = new DOMParser()
      .parseFromString(html, "text/html")
      .querySelector("[data-code-tabs][role='tablist']")
    expect(strip?.querySelectorAll('[role="tab"][tabindex="0"]')).toHaveLength(1)
    expect(read("styles/ui.css")).toMatch(/\[data-code-tabs\] \{[^}]*overflow-x: auto/)
  })

  it("shows the source panel on marketing pages with the docs' code frame", () => {
    const panel = read("components/homepage/CodePanel.tsx")
    expect(panel).toMatch(/import \{[^}]*CodeHeaderRow[^}]*\} from "\.\.\/mdx\/CodeBlock"/)
    expect(panel).toContain("data-code-frame")
    expect(read("components/homepage/homepage.module.css")).not.toMatch(/\.code(Panel|Heading)\b/)
  })

  it("lets a long file-name tab break after each slash", () => {
    const html = renderToStaticMarkup(<TabPill label="server/src/index.ts" active />)
    expect(html).toContain("server/<wbr/>src/<wbr/>index.ts")
  })
})

describe("framework page tokens", () => {
  it("uses tokens for every colour", () => {
    const css = read("components/homepage/homepage.module.css")
    expect(css).not.toMatch(/#[0-9a-f]{3,6}\b/i)
  })

  // jsdom has no layout, so this pins the rules that keep the scaffold command on
  // one line inside its column: it scrolls in the chip, and no page wraps it.
  it("keeps the command chip on one line that scrolls inside its column", () => {
    const ui = read("styles/ui.css")
    expect(ui).toMatch(/\[data-ui="copy-command"\] \{[^}]*max-width: 100%;/)
    const command = /\[data-ui="copy-command"\] > button > span:first-child \{([^}]*)\}/.exec(
      ui,
    )?.[1]
    expect(command).toContain("min-width: 0;")
    expect(command).toContain("overflow-x: auto;")
    expect(command).toContain("white-space: nowrap;")
    for (const path of [
      "components/home/home.module.css",
      "components/homepage/homepage.module.css",
      "components/homepage/header.module.css",
      "components/blog/blog.module.css",
    ]) {
      expect(read(path), path).not.toMatch(
        /ommand[^{}]*\{[^}]*(?:white-space: normal|max-width: \d+ch)/,
      )
    }
  })
})
