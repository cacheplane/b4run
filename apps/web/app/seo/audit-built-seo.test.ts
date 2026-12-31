import { Buffer } from "node:buffer"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  assertApiMetadata,
  assertExactRobots,
  assertLegacyAnchors,
  auditBuiltSeo,
  canonicalForPath,
  compareOrderedInventory,
  docSectionOccurrences,
  docsOgImageUrl,
  extractPageMetadata,
  flattenJsonLd,
  lastmodSourceFailures,
  obviousTextRegression,
  parseAuditOptions,
  readPngDimensions,
  sourceInventory,
  typeForPath,
} from "../../scripts/audit-built-seo.mjs"
import { resolveProductionSeoPages } from "./resolve"

const APPROVED_AGENTS = [
  "*",
  "GPTBot",
  "OAI-SearchBot",
  "ChatGPT-User",
  "ClaudeBot",
  "Claude-SearchBot",
  "Claude-User",
  "PerplexityBot",
  "Perplexity-User",
  "Google-Extended",
  "CCBot",
] as const

const LOCAL_ORIGIN = "http://127.0.0.1:3018"
const POST_PATH = "/blog/eve-validates-the-shape"

function sitemapXml(url: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>${url}</loc><lastmod>2026-08-26T00:00:00.000Z</lastmod></url>
</urlset>`
}

const SITE_ENTITIES = [
  {
    "@id": "https://b4.run/#organization",
    "@type": "Organization",
    logo: {
      "@id": "https://b4.run/#logo",
      "@type": "ImageObject",
      url: "https://b4.run/brand/b4-logo-horizontal-black.svg",
    },
    name: "B4.run",
    url: "https://b4.run/",
  },
  {
    "@id": "https://b4.run/#website",
    "@type": "WebSite",
    name: "B4.run",
    publisher: { "@id": "https://b4.run/#organization" },
    url: "https://b4.run/",
  },
]

function auditablePostHtml(imageUrl: string): string {
  const description = "A production-visible post description."
  const jsonLd = [
    ...SITE_ENTITIES,
    { "@type": "BlogPosting", description },
    { "@type": "BreadcrumbList" },
  ]
  return `<!doctype html><html><head>
    <meta name="description" content="${description}">
    <meta property="og:description" content="${description}">
    <meta name="twitter:description" content="${description}">
    <meta property="og:image" content="${imageUrl}">
    <link rel="canonical" href="https://b4.run${POST_PATH}">
  </head><body><main>Visible post content</main>
    <script type="application/ld+json">${JSON.stringify(jsonLd)}</script>
  </body></html>`
}

function observeAuditFetches(options: {
  pageHtml?: string
  pagePath?: string
  sitemapUrl: string
}): string[] {
  const escapedTargets: string[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request) => {
      const requested =
        input instanceof Request
          ? new URL(input.url)
          : input instanceof URL
            ? input
            : new URL(input)
      if (requested.origin !== LOCAL_ORIGIN) {
        escapedTargets.push(requested.href)
        throw new Error(`outbound fetch attempted: ${requested.href}`)
      }
      if (requested.pathname === "/sitemap.xml") {
        return new Response(sitemapXml(options.sitemapUrl), {
          headers: { "content-type": "application/xml" },
          status: 200,
        })
      }
      if (
        requested.pathname === (options.pagePath ?? POST_PATH) &&
        options.pageHtml !== undefined
      ) {
        return new Response(options.pageHtml, {
          headers: { "content-type": "text/html" },
          status: 200,
        })
      }
      return new Response("fixture rejection", { status: 500 })
    }),
  )
  return escapedTargets
}

function pageHtml(jsonLd: unknown): string {
  return `<!doctype html>
    <html><head>
      <meta name="description" content="Route description">
      <meta property="og:description" content="Route description">
      <meta name="twitter:description" content="Route description">
      <meta property="og:image" content="https://b4.run/opengraph-image?abc">
      <link rel="canonical" href="https://b4.run/docs/tools">
    </head><body><main>Visible route content</main>
      <script type="application/ld+json">${JSON.stringify(jsonLd)}</script>
    </body></html>`
}

function exactRobots(): string {
  return `${APPROVED_AGENTS.map(
    (agent) => `User-Agent: ${agent}\nAllow: /\nDisallow: /api/\nDisallow: /ingest/`,
  ).join("\n\n")}

Host: https://b4.run
Sitemap: https://b4.run/sitemap.xml
`
}

describe("built SEO audit parsing", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("extracts metadata and flattens JSON-LD graph entities", () => {
    const parsed = extractPageMetadata(
      pageHtml({
        "@context": "https://schema.org",
        "@graph": [
          { "@type": "Organization", name: "B4.run" },
          { "@type": "WebSite", publisher: { "@id": "https://b4.run/#organization" } },
        ],
      }),
    )

    expect(parsed.description).toBe("Route description")
    expect(parsed.openGraphDescription).toBe("Route description")
    expect(parsed.twitterDescription).toBe("Route description")
    expect(parsed.canonical).toBe("https://b4.run/docs/tools")
    expect(parsed.openGraphImages).toEqual(["https://b4.run/opengraph-image?abc"])
    expect(parsed.visibleText).toContain("Visible route content")
    expect(parsed.jsonLdEntities.map((entity: Record<string, unknown>) => entity["@type"])).toEqual(
      ["Organization", "WebSite"],
    )
    expect(
      flattenJsonLd([
        { "@type": "TechArticle" },
        { "@graph": [{ "@type": "BreadcrumbList" }] },
      ]).map((entity: Record<string, unknown>) => entity["@type"]),
    ).toEqual(["TechArticle", "BreadcrumbList"])
  })

  it("accepts ignored text before HTML closing-tag brackets", () => {
    const html = pageHtml({ "@type": "TechArticle" })
      .replace("</script>", "</script\t\n ignored>")
      .replace(
        "<main>Visible route content</main>",
        "<main>Visible route content</main><style>Hidden style text</style ignored><noscript>Hidden fallback text</noscript ignored>",
      )

    const parsed = extractPageMetadata(html)

    expect(parsed.jsonLdEntities).toEqual([{ "@type": "TechArticle" }])
    expect(parsed.visibleText).toContain("Visible route content")
    expect(parsed.visibleText).not.toContain("Hidden style text")
    expect(parsed.visibleText).not.toContain("Hidden fallback text")
  })

  it("fails closed on duplicate and malformed metadata", () => {
    const duplicateDescription = pageHtml({ "@type": "TechArticle" }).replace(
      '<meta name="description" content="Route description">',
      '<meta name="description" content="First"><meta name="description" content="Second">',
    )
    const duplicateCanonical = pageHtml({ "@type": "TechArticle" }).replace(
      '<link rel="canonical" href="https://b4.run/docs/tools">',
      '<link rel="canonical" href="https://b4.run/docs/tools"><link rel="canonical" href="https://b4.run/docs/tools">',
    )
    const malformedJsonLd = pageHtml({ "@type": "TechArticle" }).replace(
      '{"@type":"TechArticle"}',
      '{"@type":',
    )

    expect(() => extractPageMetadata(duplicateDescription)).toThrow(
      "expected exactly one nonempty meta description; found 2",
    )
    expect(() => extractPageMetadata(duplicateCanonical)).toThrow(
      "expected exactly one self-canonical candidate; found 2",
    )
    expect(() => extractPageMetadata(malformedJsonLd)).toThrow("malformed JSON-LD script 1")
  })

  it("requires the exact wildcard and ten approved robots groups", () => {
    expect(assertExactRobots(exactRobots())).toEqual({
      groups: 11,
      agents: [...APPROVED_AGENTS],
      host: "https://b4.run",
      sitemap: "https://b4.run/sitemap.xml",
    })

    expect(() =>
      assertExactRobots(exactRobots().replace("User-Agent: CCBot\n", "User-Agent: GPTBot\n")),
    ).toThrow("robots user-agent groups do not exactly match the approved order")
    expect(() =>
      assertExactRobots(exactRobots().replace("Disallow: /api/", "Disallow: /")),
    ).toThrow("robots group * must contain exactly Allow: / and Disallow: /api/, /ingest/")
    expect(() =>
      assertExactRobots(
        exactRobots().replace(
          "Sitemap: https://b4.run/sitemap.xml",
          "Sitemap: https://b4.run/sitemap_index.xml",
        ),
      ),
    ).toThrow("robots must not reference sitemap_index")
  })

  it("validates the PNG signature and reads IHDR dimensions", () => {
    const png = Buffer.alloc(24)
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png)
    png.writeUInt32BE(13, 8)
    png.write("IHDR", 12, "ascii")
    png.writeUInt32BE(1200, 16)
    png.writeUInt32BE(630, 20)

    expect(readPngDimensions(png)).toEqual({ width: 1200, height: 630 })
    expect(() => readPngDimensions(Buffer.from("not a png"))).toThrow("invalid PNG signature")

    const wrongChunk = Buffer.from(png)
    wrongChunk.write("IDAT", 12, "ascii")
    expect(() => readPngDimensions(wrongChunk)).toThrow("PNG does not begin with an IHDR chunk")
  })

  it("reports missing, extra, duplicate, and reordered inventory entries", () => {
    expect(compareOrderedInventory(["/", "/blog", "/docs/tools"], ["/", "/blog"])).toEqual([
      "missing source URL in sitemap: /docs/tools",
    ])
    expect(compareOrderedInventory(["/", "/blog"], ["/", "/blog", "/extra"])).toEqual([
      "extra sitemap URL not present in source inventory: /extra",
    ])
    expect(compareOrderedInventory(["/", "/blog"], ["/", "/", "/blog"])).toContain(
      "duplicate sitemap URL: /",
    )
    expect(compareOrderedInventory(["/", "/blog"], ["/blog", "/"])).toEqual([
      "sitemap URL order differs from source inventory at index 0: expected /, received /blog",
    ])
    expect(compareOrderedInventory(["/", "/blog"], ["/", "/blog"])).toEqual([])
  })

  it("accepts the package-manager argument separator before task-specific options", () => {
    expect(
      parseAuditOptions(["--", "--base-url", "http://127.0.0.1:3018", "--as-of", "2026-08-26"]),
    ).toEqual({ asOf: "2026-08-26", baseUrl: "http://127.0.0.1:3018" })
  })

  it("uses Next's exact root-canonical serialization and specific text regression markers", () => {
    expect(canonicalForPath("/")).toBe("https://b4.run")
    expect(canonicalForPath("/docs/tools")).toBe("https://b4.run/docs/tools")
    expect(
      obviousTextRegression("B4.run docs explain ENOENT and undefined values."),
    ).toBeUndefined()
    expect(obviousTextRegression("<!doctype html><html><body>Error</body></html>")).toBe(
      "HTML document",
    )
    expect(obviousTextRegression("Internal Server Error")).toBe("Internal Server Error")
  })

  it("counts an exact llms-full document section despite colliding authored headings", () => {
    const source = "# Tools\n\nAuthored content\n\n### Tools\n\nNested heading"
    const section =
      "### Tools\n\nSource: https://b4.run/docs/tools\n\nAuthored content\n\n##### Tools\n\nNested heading"
    const body = `## Documentation\n\n${section}\n\n---\n\n### Agents\n\nOther`

    expect(docSectionOccurrences(body, { label: "Tools", path: "/docs/tools" }, source)).toBe(1)
    expect(
      docSectionOccurrences(
        `${body}\n\n${section}`,
        { label: "Tools", path: "/docs/tools" },
        source,
      ),
    ).toBe(2)
  })

  it("inventories the sitemap's own pages, in its order and with their JSON-LD types", () => {
    const pages = resolveProductionSeoPages("2026-10-22")
    expect(pages.map((page) => page.path)).toContain("/framework")
    expect(sourceInventory("2026-10-22").paths).toEqual(pages.map((page) => page.path))
    for (const page of pages) expect(typeForPath(page.path), page.path).toBe(page.kind)
  })

  it("accepts shared sitemap dates when each matches its source record", () => {
    const date = "2026-09-14T00:00:00.000Z"
    expect(
      lastmodSourceFailures(
        [
          { url: "https://b4.run/", lastModified: date },
          { url: "https://b4.run/docs/agents", lastModified: date },
          { url: "https://b4.run/blog/example", lastModified: date },
        ],
        { "/": { lastModified: date }, "/docs/agents": { lastModified: date } },
        [{ slug: "example", date: "2026-09-14" }],
      ),
    ).toEqual([])
  })

  it("expects a corrected post's updated date, not its publication date", () => {
    const entry = (day: string) => [
      { url: "https://b4.run/blog/example", lastModified: `${day}T00:00:00.000Z` },
    ]
    const posts = [{ slug: "example", date: "2026-09-12", updated: "2026-10-01" }]
    expect(lastmodSourceFailures(entry("2026-10-01"), {}, posts)).toEqual([])
    expect(lastmodSourceFailures(entry("2026-09-12"), {}, posts)).toHaveLength(1)
  })

  it("rejects sitemap dates that differ from static and blog source records", () => {
    const date = "2026-09-14T00:00:00.000Z"
    const failures = lastmodSourceFailures(
      [
        { url: "https://b4.run/", lastModified: date },
        { url: "https://b4.run/blog/example", lastModified: date },
        { url: "https://b4.run/unknown", lastModified: date },
      ],
      { "/": { lastModified: "2026-09-13T00:00:00.000Z" } },
      [{ slug: "example", date: "2026-09-12" }],
    )
    expect(failures).toHaveLength(3)
    expect(failures.join(" ")).toContain("lastmod differs from source")
    expect(failures.join(" ")).toContain("missing lastmod source")
  })

  it("keeps a double-slash sitemap path on the configured local origin", async () => {
    const escapedTargets = observeAuditFetches({
      sitemapUrl: "https://b4.run//169.254.169.254/latest/meta-data",
    })

    await auditBuiltSeo({ asOf: "2026-08-26", baseUrl: LOCAL_ORIGIN })

    expect(escapedTargets).toEqual([])
  })

  it("keeps a triple-slash sitemap path on the configured local origin", async () => {
    const escapedTargets = observeAuditFetches({
      sitemapUrl: "https://b4.run///outside.example/escape",
    })

    await auditBuiltSeo({ asOf: "2026-08-26", baseUrl: LOCAL_ORIGIN })

    expect(escapedTargets).toEqual([])
  })

  it("names each docs card after its page path", () => {
    expect(docsOgImageUrl("/docs/memory/long-term")).toBe("https://b4.run/og/docs/memory/long-term")
  })

  it("fails a docs page that reuses the site card instead of its own", async () => {
    observeAuditFetches({
      pageHtml: pageHtml([
        ...SITE_ENTITIES,
        {
          "@type": "TechArticle",
          description: "Route description",
          image: "https://b4.run/og/docs/tools",
        },
        { "@type": "BreadcrumbList" },
      ]),
      pagePath: "/docs/tools",
      sitemapUrl: "https://b4.run/docs/tools",
    })

    const { failures } = await auditBuiltSeo({ asOf: "2026-08-26", baseUrl: LOCAL_ORIGIN })

    expect(failures).toContain(
      "/docs/tools: expected og:image https://b4.run/og/docs/tools; found https://b4.run/opengraph-image?abc",
    )
  })

  it("keeps a rendered OG image path on the configured local origin", async () => {
    const imageUrl = "https://b4.run//169.254.169.254/latest/og-image"
    const escapedTargets = observeAuditFetches({
      pageHtml: auditablePostHtml(imageUrl),
      sitemapUrl: `https://b4.run${POST_PATH}`,
    })

    await auditBuiltSeo({ asOf: "2026-08-26", baseUrl: LOCAL_ORIGIN })

    expect(escapedTargets).toEqual([])
  })
})

it("rejects API social titles and breadcrumb links that identify the wrong export", () => {
  const doc = {
    path: "/docs/api/sdk/agent",
    title: "agent · @b4run/sdk",
    ancestors: ["/", "/docs/api/sdk"],
    label: "agent",
  }
  const parsed = {
    openGraphTitles: [doc.title],
    twitterTitles: [doc.title],
    jsonLdEntities: [
      { "@type": "TechArticle", headline: doc.title },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { item: "https://b4.run/" },
          { item: "https://b4.run/docs/api/sdk" },
          { name: "agent" },
        ],
      },
    ],
  }
  expect(() => assertApiMetadata(doc, parsed)).not.toThrow()
  expect(() => assertApiMetadata(doc, { ...parsed, twitterTitles: ["agent"] })).toThrow(
    "title mismatch",
  )
  expect(() => assertApiMetadata({ ...doc, ancestors: ["/", "/docs/api/core"] }, parsed)).toThrow(
    "breadcrumb mismatch",
  )
})

it("requires exactly one rendered target per legacy anchor", () => {
  const anchor = '<h2 id="agent-and-agentconfig">Agent</h2>'
  const ids = ["agent-and-agentconfig"]
  expect(assertLegacyAnchors(`${anchor}<script>${anchor}</script>`, ids)).toBe(1)
  expect(() => assertLegacyAnchors(`<!--${anchor}-->`, ids)).toThrow("found 0")
  expect(() => assertLegacyAnchors(`<template>${anchor}</template>`, ids)).toThrow("found 0")
  expect(() => assertLegacyAnchors(`<textarea>${anchor}</textarea>`, ids)).toThrow("found 0")
  expect(() => assertLegacyAnchors(anchor + anchor, ids)).toThrow("found 2")
})
