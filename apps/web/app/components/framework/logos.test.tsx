import { existsSync, readdirSync, readFileSync } from "node:fs"
import { resolve } from "node:path"
import GithubSlugger from "github-slugger"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { ALL_DOCS_PAGES } from "../docs/nav"
import { LogoMark } from "./LogoMark"
import { HERO_LINKS, LOGO_ROWS, type Logo } from "./logos"

const webRoot = resolve(__dirname, "../../..")
const logoDir = resolve(webRoot, "public/logos")
const factory = readFileSync(
  resolve(webRoot, "../../packages/langchain/src/chat-model-factory.ts"),
  "utf8",
)

const rowLogos = LOGO_ROWS.flatMap((row) => row.items)
const logos = [...new Map([...HERO_LINKS, ...rowLogos].map((logo) => [logo.slug, logo])).values()]
const names = (items: readonly Logo[] | undefined) => items?.map((logo) => logo.name)

/** The heading ids of a docs page, from the slugger rehype-slug runs. */
function headingIds(path: string): readonly string[] {
  const source = readFileSync(resolve(webRoot, `content${path}.mdx`), "utf8")
  const slugger = new GithubSlugger()
  return source
    .replace(/^```[\s\S]*?^```/gm, "")
    .split("\n")
    .flatMap((line) => /^#{1,6} (.+)$/.exec(line)?.[1] ?? [])
    .map((heading) => slugger.slug(heading.replaceAll("`", "")))
}

describe("logo data", () => {
  it("lists the integrations the page names, in order", () => {
    expect(names(HERO_LINKS)).toEqual(["LangGraph", "Agent Protocol", "AG-UI", "LangSmith"])
    expect(LOGO_ROWS.map((row) => [row.label, names(row.items)])).toEqual([
      [
        "Models",
        ["OpenAI", "Anthropic", "Google", "Mistral", "Groq", "xAI", "Ollama", "OpenRouter"],
      ],
      [
        "Clients",
        [
          "Agent Workspace",
          "Threadplane",
          "React",
          "Angular",
          "Agent Protocol",
          "AG-UI",
          "CopilotKit",
        ],
      ],
      ["Storage", ["SQLite", "Postgres", "pgvector"]],
      ["Runs on", ["LangSmith", "Node", "Hono", "Vercel", "Docker", "Kubernetes"]],
    ])
  })

  it("names exactly the built-in model providers", () => {
    const table = factory.slice(factory.indexOf("const providerSpecs"))
    const specs = table.slice(0, table.indexOf("\n}\n"))
    const providers = [...specs.matchAll(/^ {2}(\w+): \{/gm)].map((match) => match[1])
    const models = LOGO_ROWS.find((row) => row.label === "Models")
    expect(models?.items.map((logo) => logo.slug).sort()).toEqual(providers.sort())
  })

  it("has no duplicate slugs in the hero or across the rows", () => {
    for (const list of [HERO_LINKS, rowLogos]) {
      expect(new Set(list.map((logo) => logo.slug)).size).toBe(list.length)
    }
  })

  it("has one SVG and one source entry per logo, and no strays", () => {
    const files = readdirSync(logoDir).filter((file) => file.endsWith(".svg"))
    expect(files.sort()).toEqual(logos.map((logo) => `${logo.slug}.svg`).sort())
    const sources = readFileSync(resolve(logoDir, "SOURCES.md"), "utf8")
    for (const file of files) {
      expect(sources, file).toMatch(new RegExp(`^(\\| |- )\`${file.replace(".", "\\.")}\``, "m"))
      const svg = readFileSync(resolve(logoDir, file), "utf8")
      expect(svg, file).toContain("<svg")
      expect(svg, file).not.toMatch(/<script|\son\w+=|href=/)
    }
  })

  it.each(logos.map((logo) => [logo.name, logo] as const))("%s links to a real page", (_, logo) => {
    // Threadplane is its own site, the one link here that leaves b4.run.
    if (logo.slug === "threadplane") {
      expect(logo.href).toBe("https://threadplane.ai")
      return
    }
    const [path = "", hash] = logo.href.split("#")
    expect(ALL_DOCS_PAGES.map((page): string => page.href)).toContain(path)
    expect(existsSync(resolve(webRoot, `content${path}.mdx`))).toBe(true)
    if (hash !== undefined) expect(headingIds(path)).toContain(hash)
  })
})

describe("LogoMark", () => {
  it.each(logos.map((logo) => [logo.name, logo] as const))(
    "%s reads and links without its mark",
    (_, logo) => {
      const html = renderToStaticMarkup(<LogoMark logo={logo} ctaId="framework_logo" />)
      expect(html).toMatch(/^<a /)
      expect(html).toContain(`href="${logo.href}"`)
      expect(html).toContain('data-cta-id="framework_logo"')
      expect(html).toContain(`/logos/${logo.slug}.svg`)
      // The name is text, and the mark adds nothing to it.
      expect(html).toContain(`<span>${logo.name}</span>`)
      expect(html).toMatch(logo.asSupplied ? /<img [^>]*alt=""/ : /<span [^>]*aria-hidden="true"/)
    },
  )

  it("names Agent Protocol in the hero without its placeholder", () => {
    const logo = HERO_LINKS.find(({ slug }) => slug === "agent-protocol")
    if (!logo) throw new Error("no Agent Protocol link")
    const html = renderToStaticMarkup(<LogoMark logo={logo} ctaId="framework_logo" />)
    expect(html).toContain("<span>Agent Protocol</span></a>")
    expect(html).not.toContain(".svg")
  })

  it("draws every mark in ink but B4's own", () => {
    expect(logos.filter(({ asSupplied }) => asSupplied).map(({ slug }) => slug)).toEqual([
      "agent-workspace",
    ])
  })

  it("keeps a 44px target and a 20px mark", () => {
    const css = readFileSync(resolve(__dirname, "logo-mark.module.css"), "utf8")
    expect(css).toMatch(/\.link \{[^}]*min-height: var\(--control-lg\)/)
    expect(css).toMatch(/\.image \{[^}]*width: 20px;\s*height: 20px/)
    expect(css).not.toContain("outline")
  })
})
