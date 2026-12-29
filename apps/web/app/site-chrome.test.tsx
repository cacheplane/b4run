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
    ]) {
      expect(read(path), path).toMatch(/<main id="content" tabIndex=\{-1\}/)
    }
  })
})

describe("fonts", () => {
  it("puts both font variables on <html>, so every route shares them", () => {
    expect(renderRoot().documentElement.className.split(" ")).toEqual(["font-hanken", "font-mono"])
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

  // jsdom has no layout, so this pins the rules that keep the closing panel
  // inside its column at 375px (the one-line chip is wider than the panel).
  it("lets the closing panel's chip wrap in a narrow column, and the hero's only in a narrower one", () => {
    const css = read("components/homepage/homepage.module.css")
    // The column's own width decides, so these are container queries.
    const narrowColumn = atBlocks(css, "@container (max-width: 384px)").join("\n")
    expect(narrowColumn).toMatch(/\.takeaway \.command \{\s*white-space: normal;\s*\}/)
    expect(narrowColumn).not.toMatch(/\.heroCopy \.command \{/)
    const narrowestColumn = atBlocks(css, "@container (max-width: 320px)").join("\n")
    expect(narrowestColumn).toMatch(/\.heroCopy \.command \{\s*white-space: normal;\s*\}/)
    const conditional = [...atBlocks(css, "@media "), ...atBlocks(css, "@container ")]
    const unconditional = conditional.reduce((rest, block) => rest.replace(block, ""), css)
    expect(unconditional).toMatch(/\n\.command \{[^}]*white-space: nowrap;/)
    expect(unconditional).not.toMatch(/\.takeaway[^{]*\.command \{/)
  })
})

/** Every `@media <query>` block, whole (every block when query is ""). */
function mediaBlocks(css: string, query: string): string[] {
  return atBlocks(css, `@media ${query}`)
}

/** Every at-rule block that starts with `prefix`, whole. */
function atBlocks(css: string, prefix: string): string[] {
  const blocks: string[] = []
  let at = css.indexOf(prefix)
  while (at !== -1) {
    let depth = 0
    let end = css.indexOf("{", at)
    do {
      if (css[end] === "{") depth += 1
      if (css[end] === "}") depth -= 1
      end += 1
    } while (depth > 0)
    blocks.push(css.slice(at, end))
    at = css.indexOf(prefix, end)
  }
  return blocks
}
