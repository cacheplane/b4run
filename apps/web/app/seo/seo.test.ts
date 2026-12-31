import { existsSync, readFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { Children, createElement, isValidElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import { index } from "../../lib/api/read.mjs"
import { AUTHORS, loadPostsFromDir, type Post } from "../components/blog/post-index"
import { DocsBreadcrumb } from "../components/docs/DocsBreadcrumb"
import { DocsPage } from "../components/docs/DocsPage"
import { ALL_DOCS_PAGES, breadcrumbsFor } from "../components/docs/nav"
import { JsonLd } from "./JsonLd"
import {
  buildDocsSeoRegistry,
  DOCS_SEO_ENTRIES,
  DOCS_SEO_PAGES,
  type DocsSeoEntry,
  requireValidLastModified,
  STATIC_SEO_PAGES,
} from "./registry"
import * as seoResolvers from "./resolve"
import {
  resolveBlogIndexSeoPage,
  resolveBlogSeoPage,
  resolveBlogTagSeoPage,
  resolveStaticSeoPage,
  toMetadata,
} from "./resolve"
import * as structuredData from "./structured-data"
import {
  blogPostingJsonLd,
  breadcrumbJsonLd,
  collectionPageJsonLd,
  siteJsonLd,
  structuredBreadcrumbs,
  techArticleJsonLd,
} from "./structured-data"

const generated = [...index.entries.filter((entry) => entry.href.includes("/~/")), ...index.symbols]

const seoDirectory = dirname(fileURLToPath(import.meta.url))
const GETTING_STARTED_PATH = "/docs/getting-started"
const GETTING_STARTED_DESCRIPTION =
  "Build your first B4.run agent: scaffold the basic template, write a typed tool, run it with a real model, and test it offline."
const BLOG_INDEX_DESCRIPTION =
  "Notes from building B4.run: releases, how the framework works, and what we learned building agents with it."
const PRODUCTION_AS_OF = "2026-08-26"
const HOME_TITLE = "B4.run: Dropbox for agents"
const HOME_DESCRIPTION =
  "Agent Workspace saves snapshots of your B4 project as you edit it. Run Codex, Claude Code and B4 agents on your Mac, and see which ones need you."
const BLOG_CONTENT_DIRECTORY = resolve(seoDirectory, "../../content/blog")
const REPO_ROOT = resolve(seoDirectory, "../../../..")

function docsSourcePath(href: string): string {
  const slug = href.replace(/^\/docs\//, "")
  return `apps/web/content/docs/${slug === "recipes" || slug === "app" ? `${slug}/index` : slug}.mdx`
}

function authoredPosts(): readonly Post[] {
  return loadPostsFromDir(BLOG_CONTENT_DIRECTORY, {
    currentDate: "9999-12-31",
    includeDrafts: true,
  })
}

function productionPosts(): readonly Post[] {
  return loadPostsFromDir(BLOG_CONTENT_DIRECTORY, {
    currentDate: PRODUCTION_AS_OF,
    includeDrafts: false,
  })
}

function expectNormalizedDescriptions(
  pages: readonly { readonly path: string; readonly description: string }[],
) {
  const firstRouteByDescription = new Map<string, string>()
  const duplicateRoutePairs: string[] = []

  for (const page of pages) {
    const firstRoute = firstRouteByDescription.get(page.description)
    if (firstRoute !== undefined) duplicateRoutePairs.push(`${firstRoute} = ${page.path}`)
    else firstRouteByDescription.set(page.description, page.path)

    expect(page.description, page.path).toBe(page.description.trim())
    expect(page.description.length, page.path).toBeGreaterThanOrEqual(50)
    expect(page.description.length, page.path).toBeLessThanOrEqual(155)
    expect(page.description, page.path).not.toMatch(/[\r\n]|\s{2,}/)
    expect(page.description, page.path).toMatch(/[.!?]$/)
  }

  expect(firstRouteByDescription).toHaveLength(pages.length)
  expect(duplicateRoutePairs).toEqual([])
}

function productionTags(posts: readonly Post[]): readonly string[] {
  return [...new Set(posts.flatMap((post) => post.tags))].sort()
}

function expectValidDescription(description: string) {
  expect(description.length).toBeGreaterThanOrEqual(50)
  expect(description.length).toBeLessThanOrEqual(155)
}

describe("homepage SEO", () => {
  it("normalizes the homepage with a distinctive absolute title and one complete social descriptor", () => {
    const page = resolveStaticSeoPage("/")

    expect(page).toBeDefined()
    if (!page) return

    expect(page).toMatchObject({
      path: "/",
      canonical: "https://b4.run/",
      title: HOME_TITLE,
      description: HOME_DESCRIPTION,
      kind: "WebPage",
      breadcrumbs: [],
    })
    expect(new Date(page.lastModified).toISOString()).toBe(page.lastModified)
    expect(HOME_TITLE).toMatch(/^B4.run\b.*Dropbox for agents/)
    expect(HOME_TITLE.length).toBeLessThanOrEqual(60)
    expectValidDescription(page.description)

    expect(toMetadata(page)).toEqual({
      title: { absolute: HOME_TITLE },
      description: HOME_DESCRIPTION,
      alternates: { canonical: "https://b4.run/" },
      openGraph: {
        type: "website",
        url: "https://b4.run/",
        siteName: "B4.run",
        title: HOME_TITLE,
        description: HOME_DESCRIPTION,
        images: [
          {
            url: "/opengraph-image",
            type: "image/png",
            width: 1200,
            height: 630,
            alt: "B4.run: Dropbox for agents",
          },
        ],
      },
      twitter: {
        card: "summary_large_image",
        title: HOME_TITLE,
        description: HOME_DESCRIPTION,
        images: [
          {
            url: "/opengraph-image",
            type: "image/png",
            width: 1200,
            height: 630,
            alt: "B4.run: Dropbox for agents",
          },
        ],
      },
    })
  })

  it("links homepage WebPage data only to the sitewide WebSite and Organization", () => {
    const page = resolveStaticSeoPage("/")
    expect(page).toBeDefined()
    if (!page) return
    expect(page.kind).toBe("WebPage")
    if (page.kind !== "WebPage") return

    const webPageJsonLd = Reflect.get(structuredData, "webPageJsonLd")
    expect(webPageJsonLd).toBeTypeOf("function")
    if (typeof webPageJsonLd !== "function") return

    expect(webPageJsonLd(page)).toEqual({
      "@context": "https://schema.org",
      "@type": "WebPage",
      "@id": "https://b4.run/#webpage",
      url: "https://b4.run/",
      name: HOME_TITLE,
      description: HOME_DESCRIPTION,
      isPartOf: { "@id": "https://b4.run/#website" },
      publisher: { "@id": "https://b4.run/#organization" },
    })
  })

  it("renders resolver-backed metadata and WebPage data from the homepage module", async () => {
    const page = resolveStaticSeoPage("/")
    expect(page).toBeDefined()
    if (!page) return

    const homeModule = await import("../page")
    expect(Reflect.get(homeModule, "metadata")).toEqual(toMetadata(page))

    const tree = homeModule.default()
    const children = Children.toArray(tree.props.children)
    const homepageData = children.flatMap((child) =>
      isValidElement(child) && child.type === JsonLd
        ? [(child.props as { readonly data: unknown }).data]
        : [],
    )

    expect(homepageData).toEqual([
      {
        "@context": "https://schema.org",
        "@type": "WebPage",
        "@id": "https://b4.run/#webpage",
        url: "https://b4.run/",
        name: HOME_TITLE,
        description: HOME_DESCRIPTION,
        isPartOf: { "@id": "https://b4.run/#website" },
        publisher: { "@id": "https://b4.run/#organization" },
      },
    ])
  })

  it("bases every snippet claim on visibly rendered homepage sections", async () => {
    const { renderToStaticMarkup } = await import("react-dom/server")
    const { Home } = await import("../components/home/Home")
    const html = renderToStaticMarkup(await Home()).toLowerCase()
    for (const term of [
      "agent workspace",
      "codex",
      "claude code",
      "b4",
      "mac",
      "generation",
      "need you",
      "typescript",
      "tools",
      "planning",
      "memory",
      "skills",
      "subagents",
      "evals",
    ])
      expect(html).toContain(term)
    expect(readFileSync(resolve(seoDirectory, "../layout.tsx"), "utf8")).not.toContain(
      "webPageJsonLd",
    )
  })
})

describe("Agent Workspace SEO", () => {
  it("describes the app, on its own page and in its metadata", async () => {
    const page = resolveStaticSeoPage("/app")
    if (!page) throw new Error("Agent Workspace SEO page is not registered")
    expect(page).toMatchObject({
      canonical: "https://b4.run/app",
      title: "Agent Workspace: one Mac app for all your agents",
      kind: "WebPage",
      breadcrumbs: [{ label: "Home", href: "/" }, { label: "Agent Workspace" }],
    })
    expect(page.title.length).toBeLessThanOrEqual(60)
    expectValidDescription(page.description)
    const app = await import("../app/page")
    expect(app.metadata).toEqual(toMetadata(page))
    expect(app.metadata.robots).toBeUndefined()
  })

  it("bases every snippet claim on visibly rendered sections", async () => {
    const { AppLanding } = await import("../components/app-landing/AppLanding")
    const html = renderToStaticMarkup(AppLanding({})).toLowerCase()
    for (const term of [
      "agent workspace",
      "one mac app for all your agents",
      "codex",
      "claude code",
      "your b4 agents in one window",
      "answer the ones waiting on you",
      "free to download",
    ])
      expect(html).toContain(term)
  })
})

describe("framework SEO", () => {
  it("keeps the framework headline, the framework description and its own card", async () => {
    const page = resolveStaticSeoPage("/framework")
    if (!page) throw new Error("Framework SEO page is not registered")
    expect(page).toMatchObject({
      canonical: "https://b4.run/framework",
      title: "B4: the TypeScript framework for production agents",
      kind: "WebPage",
      breadcrumbs: [{ label: "Home", href: "/" }, { label: "Framework" }],
    })
    expect(page.title.length).toBeLessThanOrEqual(60)
    expectValidDescription(page.description)

    const framework = await import("../framework/page")
    expect(framework.metadata).toEqual(toMetadata(page))
    expect(framework.metadata.openGraph?.images).toEqual([
      {
        url: "/framework/opengraph-image",
        width: 1200,
        height: 630,
        alt: "B4: the TypeScript framework for production agents",
      },
    ])
  })

  it("bases every snippet claim on visibly rendered sections", async () => {
    const { FrameworkHome } = await import("../components/framework/FrameworkHome")
    const html = renderToStaticMarkup(await FrameworkHome())
    for (const term of ["An agent is a folder", "LangGraph.js", "Agent Protocol", "AG-UI", "MIT"])
      expect(html).toContain(term)
  })

  it("describes the page, its breadcrumbs and the source code it is about", async () => {
    const { default: FrameworkPage } = await import("../framework/page")
    const { version } = JSON.parse(
      readFileSync(resolve(seoDirectory, "../../../../packages/sdk/package.json"), "utf8"),
    )
    const nodes = (FrameworkPage().props.children as { props: { data?: unknown } }[]).flatMap(
      ({ props }) => (props.data ? [props.data as Record<string, unknown>] : []),
    )
    expect(nodes.map((node) => node["@type"])).toEqual([
      "WebPage",
      "SoftwareSourceCode",
      "BreadcrumbList",
    ])
    expect(nodes[1]).toMatchObject({
      name: "B4.run",
      codeRepository: "https://github.com/cacheplane/b4run",
      programmingLanguage: "TypeScript",
      license: "https://spdx.org/licenses/MIT.html",
      version,
    })
  })
})

describe("production SEO inventory", () => {
  it("applies an explicit UTC as-of date before normalizing posts, tags, and descriptions", () => {
    // Strip both probe tags so only the scheduled and draft posts can create them.
    const visiblePosts = productionPosts().map((post) => ({
      ...post,
      tags: post.tags.filter((tag) => tag !== "typescript" && tag !== "patterns"),
    }))
    const sourcePost = visiblePosts[0]
    expect(sourcePost).toBeDefined()
    if (!sourcePost) return

    const futurePost: Post = {
      ...sourcePost,
      slug: "scheduled-inventory-post",
      title: "Scheduled inventory post",
      description:
        "A scheduled B4.run article that verifies date-bound production SEO inventory selection.",
      date: "2026-08-27",
      tags: ["typescript"],
      draft: false,
      sourceFile: "2026-08-27-scheduled-inventory-post.mdx",
    }
    const draftPost: Post = {
      ...futurePost,
      slug: "draft-inventory-post",
      title: "Draft inventory post",
      description:
        "A draft B4.run article that must remain outside production SEO inventory on every date.",
      date: "2026-08-20",
      tags: ["patterns"],
      draft: true,
      sourceFile: "2026-08-20-draft-inventory-post.mdx",
    }
    const buildSeoPageInventory = Reflect.get(seoResolvers, "buildSeoPageInventory")
    expect(buildSeoPageInventory).toBeTypeOf("function")
    if (typeof buildSeoPageInventory !== "function") return

    const pathsAsOf = (currentDate: string) =>
      (
        buildSeoPageInventory([...visiblePosts, futurePost, draftPost], currentDate) as readonly {
          readonly path: string
          readonly description: string
        }[]
      ).map(({ path, description }) => ({ path, description }))

    // The probe posts' own contribution, not a page total: before publication
    // the inventory is exactly the stripped production baseline, and on and
    // after it the scheduled post adds itself plus its "typescript" tag.
    const baseline = buildSeoPageInventory(visiblePosts, "2026-08-26") as readonly unknown[]
    const before = pathsAsOf("2026-08-26")
    const publicationDate = pathsAsOf("2026-08-27")
    const after = pathsAsOf("2026-08-28")

    expect(before.map(({ path }) => path)).not.toContain("/blog/scheduled-inventory-post")
    expect(before.map(({ path }) => path)).not.toContain("/blog/draft-inventory-post")
    expect(before.map(({ path }) => path)).not.toContain("/blog/tags/typescript")
    expect(before.map(({ path }) => path)).not.toContain("/blog/tags/patterns")
    expect(before).toHaveLength(baseline.length)
    expectNormalizedDescriptions(before)
    for (const pages of [publicationDate, after]) {
      expect(pages.map(({ path }) => path)).toContain("/blog/scheduled-inventory-post")
      expect(pages.map(({ path }) => path)).not.toContain("/blog/draft-inventory-post")
      expect(pages.map(({ path }) => path)).toContain("/blog/tags/typescript")
      expect(pages.map(({ path }) => path)).not.toContain("/blog/tags/patterns")
      expect(pages).toHaveLength(before.length + 2)
      expectNormalizedDescriptions(pages)
    }
  })

  it("resolves an injected publication date from authored posts, not the environment route cache", async () => {
    const sourcePost = productionPosts()[0]
    expect(sourcePost).toBeDefined()
    if (!sourcePost) return

    const futurePost: Post = {
      ...sourcePost,
      slug: "scheduled-authored-post",
      title: "Scheduled authored post",
      description:
        "A scheduled authored B4.run article used to verify production resolver date injection.",
      date: "2026-08-27",
      tags: ["agents"],
      draft: false,
      sourceFile: "2026-08-27-scheduled-authored-post.mdx",
    }

    vi.resetModules()
    vi.doMock("../components/blog/post-index", async () => {
      const actual = await vi.importActual<typeof import("../components/blog/post-index")>(
        "../components/blog/post-index",
      )
      return {
        ...actual,
        getAllPosts: () => [sourcePost],
        getAuthoredPosts: () => [sourcePost, futurePost],
      }
    })

    try {
      const { resolveProductionSeoPages } = await import("./resolve")
      const paths = resolveProductionSeoPages("2026-08-27").map(({ path }) => path)
      expect(paths).toContain("/blog/scheduled-authored-post")
    } finally {
      vi.doUnmock("../components/blog/post-index")
      vi.resetModules()
    }
  })

  it("builds one normalized route-kind union for the current indexable routes", () => {
    const buildSeoPageInventory = Reflect.get(seoResolvers, "buildSeoPageInventory")
    expect(buildSeoPageInventory).toBeTypeOf("function")
    if (typeof buildSeoPageInventory !== "function") return

    const pages = buildSeoPageInventory(authoredPosts(), PRODUCTION_AS_OF) as readonly {
      readonly path: string
      readonly routeKind: string
    }[]

    expect(pages.map(({ path }) => path)).toEqual([
      "/",
      "/app",
      "/framework",
      "/docs",
      "/blog",
      "/privacy",
      "/updates",
      ...[...ALL_DOCS_PAGES, ...generated].map(({ href }) => href),
      "/blog/b4-0-8-framework-around-the-agent",
      "/blog/b4-at-the-edge",
      "/blog/eve-validates-the-shape",
      "/blog/b4-0-4-release",
      "/blog/app-router-for-ai-agents",
      "/blog/why-we-built-b4",
      "/blog/tags/agents",
      "/blog/tags/typescript",
      "/blog/tags/philosophy",
      "/blog/tags/releases",
      "/blog/tags/patterns",
    ])
    expect(pages.map(({ routeKind }) => routeKind)).toEqual([
      "home",
      "page",
      "page",
      "page",
      "blog-index",
      "legal",
      "page",
      ...[...ALL_DOCS_PAGES, ...generated].map(() => "docs"),
      ...Array.from({ length: 6 }, () => "blog-post"),
      ...Array.from({ length: 5 }, () => "blog-tag"),
    ])
  })

  it("keeps every production description normalized and globally unique", () => {
    const buildSeoPageInventory = Reflect.get(seoResolvers, "buildSeoPageInventory")
    expect(buildSeoPageInventory).toBeTypeOf("function")
    if (typeof buildSeoPageInventory !== "function") return

    const pages = buildSeoPageInventory(authoredPosts(), PRODUCTION_AS_OF) as readonly {
      readonly path: string
      readonly description: string
    }[]
    expect(pages.map(({ path }) => path)).toEqual(
      expect.arrayContaining(ALL_DOCS_PAGES.map(({ href }) => href)),
    )
    expectNormalizedDescriptions(pages)
  })
})

describe("blog SEO API", () => {
  it("exposes shared blog resolvers and structured-data builders", () => {
    expect(seoResolvers).toEqual(
      expect.objectContaining({
        resolveBlogIndexSeoPage: expect.any(Function),
        resolveBlogTagSeoPage: expect.any(Function),
        resolveBlogSeoPage: expect.any(Function),
      }),
    )
    expect(structuredData).toEqual(
      expect.objectContaining({
        siteJsonLd: expect.any(Function),
        collectionPageJsonLd: expect.any(Function),
        blogPostingJsonLd: expect.any(Function),
      }),
    )
  })

  it("normalizes the production blog index, tag routes, and post routes", () => {
    const posts = productionPosts()
    const tags = productionTags(posts)
    const tagPages = tags.map((tag) =>
      resolveBlogTagSeoPage(
        tag,
        posts.filter((post) => post.tags.includes(tag)),
      ),
    )
    const postPages = posts.map(resolveBlogSeoPage)

    expect(posts).toHaveLength(6)
    expect(tags).toEqual(["agents", "patterns", "philosophy", "releases", "typescript"])
    expect([
      resolveBlogIndexSeoPage().path,
      ...tagPages.map((page) => page.path),
      ...postPages.map((page) => page.path),
    ]).toEqual([
      "/blog",
      "/blog/tags/agents",
      "/blog/tags/patterns",
      "/blog/tags/philosophy",
      "/blog/tags/releases",
      "/blog/tags/typescript",
      "/blog/b4-0-8-framework-around-the-agent",
      "/blog/b4-at-the-edge",
      "/blog/eve-validates-the-shape",
      "/blog/b4-0-4-release",
      "/blog/app-router-for-ai-agents",
      "/blog/why-we-built-b4",
    ])
  })

  it("keeps every resolved blog description factual and between 50 and 155 characters", () => {
    const visiblePosts = productionPosts()
    const tags = productionTags(visiblePosts)
    const index = resolveBlogIndexSeoPage()

    expect(index.description).toBe(BLOG_INDEX_DESCRIPTION)
    expectValidDescription(index.description)

    const tagDescriptions = tags.map((tag) => {
      const posts = visiblePosts.filter((post) => post.tags.includes(tag))
      const description = resolveBlogTagSeoPage(tag, posts).description

      expectValidDescription(description)
      expect(description).toContain(tag)
      expect(description).toContain(String(posts.length))
      // Every title is listed when the titled form fits in 155 characters.
      // Only then does the description fall back to a count-only summary.
      const noun = posts.length === 1 ? "post" : "posts"
      const titled = `Read ${posts.length} B4.run blog ${noun} tagged "${tag}": ${posts
        .map((post) => post.title)
        .join("; ")}.`
      if (titled.length <= 155) {
        expect(description).toBe(titled)
        for (const post of posts) expect(description).toContain(post.title)
      } else {
        expect(description).toBe(
          `Read ${posts.length} published B4.run blog ${noun} tagged "${tag}", selected from the current production-visible article collection.`,
        )
      }
      return description
    })
    expect(new Set(tagDescriptions).size).toBe(tagDescriptions.length)

    for (const post of authoredPosts()) {
      expect(resolveBlogSeoPage(post).description).toBe(post.description)
      expectValidDescription(post.description)
    }
  })

  it("preserves blog RSS discovery while adding the index canonical", () => {
    const page = resolveBlogIndexSeoPage()

    expect(toMetadata(page).alternates).toEqual({
      canonical: page.canonical,
      types: { "application/rss+xml": "/blog/rss.xml" },
    })
  })

  it("uses one exact description across metadata, social metadata, and page JSON-LD", () => {
    const posts = productionPosts()
    const collectionPages = [
      resolveBlogIndexSeoPage(),
      ...productionTags(posts).map((tag) =>
        resolveBlogTagSeoPage(
          tag,
          posts.filter((post) => post.tags.includes(tag)),
        ),
      ),
    ]

    for (const page of collectionPages) {
      const metadata = toMetadata(page)
      const entity = collectionPageJsonLd(page) as Record<string, unknown>

      expect(metadata.description).toBe(page.description)
      expect(metadata.openGraph?.description).toBe(page.description)
      expect(metadata.twitter?.description).toBe(page.description)
      expect(entity.description).toBe(page.description)
      expect(metadata.openGraph).toMatchObject({
        type: "website",
        url: page.canonical,
        siteName: "B4.run",
        title: page.title,
        images: expect.any(Array),
      })
      expect(metadata.twitter).toMatchObject({
        card: "summary_large_image",
        title: page.title,
        images: expect.any(Array),
      })
    }

    for (const post of posts) {
      const page = resolveBlogSeoPage(post)
      const metadata = toMetadata(page)
      const entity = blogPostingJsonLd(page) as Record<string, unknown>
      const author = AUTHORS[post.author]
      if (!author) throw new Error(`Expected published author ${post.author}`)

      expect(metadata.description).toBe(page.description)
      expect(metadata.openGraph?.description).toBe(page.description)
      expect(metadata.twitter?.description).toBe(page.description)
      expect(entity.description).toBe(page.description)
      expect(metadata.openGraph).toMatchObject({
        type: "article",
        url: page.canonical,
        publishedTime: post.date,
        authors: [author.name],
        siteName: "B4.run",
        title: page.title,
      })
      expect(metadata.twitter).toMatchObject({
        card: "summary_large_image",
        title: page.title,
      })
    }
  })

  it("leaves posts without an explicit image to their co-located social image route", () => {
    const post = productionPosts()[0]
    if (!post) throw new Error("Expected a production blog post")

    const metadata = toMetadata(resolveBlogSeoPage(post))

    expect(metadata.openGraph).not.toHaveProperty("images")
    expect(metadata.twitter).not.toHaveProperty("images")
  })

  it("publishes only supported site identity fields and a real logo URL", () => {
    expect(siteJsonLd()).toEqual({
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "Organization",
          "@id": "https://b4.run/#organization",
          name: "B4.run",
          url: "https://b4.run/",
          logo: {
            "@type": "ImageObject",
            "@id": "https://b4.run/#logo",
            url: "https://b4.run/brand/b4-logo-horizontal-black.svg",
          },
        },
        {
          "@type": "WebSite",
          "@id": "https://b4.run/#website",
          name: "B4.run",
          url: "https://b4.run/",
          publisher: { "@id": "https://b4.run/#organization" },
        },
      ],
    })

    const serialized = JSON.stringify(siteJsonLd())
    expect(serialized).not.toContain('"description"')
    expect(serialized).not.toContain('"sameAs"')
    expect(serialized).not.toContain('"potentialAction"')
  })

  it("publishes each blog author as the display-name Person without biography claims", () => {
    const forbiddenPersonFields = [
      "description",
      "jobTitle",
      "worksFor",
      "award",
      "alumniOf",
      "knowsAbout",
      "hasCredential",
    ]

    for (const post of authoredPosts()) {
      const entity = blogPostingJsonLd(resolveBlogSeoPage(post)) as {
        author: Record<string, unknown>
      }
      const author = AUTHORS[post.author]
      if (!author) throw new Error(`Expected published author ${post.author}`)

      expect(entity.author).toEqual({
        "@type": "Person",
        "@id": author.url,
        name: author.name,
        url: author.url,
        image: new URL(author.avatar, "https://b4.run").href,
      })
      expect(entity.author.name).not.toBe(post.author)
      for (const field of forbiddenPersonFields) {
        expect(entity.author).not.toHaveProperty(field)
      }
    }
  })

  it("uses absolute Home-to-Blog breadcrumbs for post and tag pages", () => {
    const posts = productionPosts()
    const post = posts[0]
    if (!post) throw new Error("Expected a production blog post")
    const tag = post.tags[0]
    if (!tag) throw new Error("Expected a production blog tag")

    const postPage = resolveBlogSeoPage(post)
    const tagPage = resolveBlogTagSeoPage(
      tag,
      posts.filter((candidate) => candidate.tags.includes(tag)),
    )

    expect(
      breadcrumbJsonLd(postPage).itemListElement.map(({ name, item }) => ({
        name,
        item,
      })),
    ).toEqual([
      { name: "Home", item: "https://b4.run/" },
      { name: "Blog", item: "https://b4.run/blog" },
      { name: post.title, item: postPage.canonical },
    ])
    expect(
      breadcrumbJsonLd(tagPage).itemListElement.map(({ name, item }) => ({
        name,
        item,
      })),
    ).toEqual([
      { name: "Home", item: "https://b4.run/" },
      { name: "Blog", item: "https://b4.run/blog" },
      { name: `Posts tagged ${tag}`, item: tagPage.canonical },
    ])
  })
})

describe("docs social images", () => {
  it("points every docs page's Open Graph and Twitter image at its own prerendered card", () => {
    const urls = new Set<string>()
    for (const page of Object.values(DOCS_SEO_PAGES)) {
      const metadata = toMetadata(page)
      const expected = {
        url: `/og${page.path}`,
        type: "image/png",
        width: 1200,
        height: 630,
        alt: `${page.title} · B4.run docs`,
      }

      expect(metadata.openGraph?.images).toEqual([expected])
      expect(metadata.twitter?.images).toEqual([expected])
      urls.add(expected.url)
    }
    expect(urls.size).toBe(ALL_DOCS_PAGES.length)
  })

  it("keeps the site card on the homepage", () => {
    const home = resolveStaticSeoPage("/")
    expect(toMetadata(home).openGraph?.images).toEqual([
      expect.objectContaining({ url: "/opengraph-image" }),
    ])
  })
})

describe("static SEO pages", () => {
  it("resolves one normalized Getting Started description across metadata and TechArticle data", () => {
    const page = resolveStaticSeoPage(GETTING_STARTED_PATH)
    expect(page).toBeDefined()
    if (!page) throw new Error("Getting Started SEO page is not registered")

    const metadata = toMetadata(page)
    const article = techArticleJsonLd(page)

    expect(page.description).toBe(GETTING_STARTED_DESCRIPTION)
    expect(metadata.description).toBe(page.description)
    expect(metadata.openGraph?.description).toBe(page.description)
    expect(metadata.twitter?.description).toBe(page.description)
    expect(article.description).toBe(page.description)
  })

  it("returns complete social metadata without dropping shared fields", () => {
    const page = resolveStaticSeoPage(GETTING_STARTED_PATH)
    expect(page).toBeDefined()
    if (!page) throw new Error("Getting Started SEO page is not registered")

    expect(toMetadata(page)).toEqual({
      title: "Getting Started",
      description: GETTING_STARTED_DESCRIPTION,
      alternates: { canonical: "https://b4.run/docs/getting-started" },
      openGraph: {
        type: "article",
        url: "https://b4.run/docs/getting-started",
        siteName: "B4.run",
        title: "Getting Started",
        description: GETTING_STARTED_DESCRIPTION,
        images: [
          {
            url: "/og/docs/getting-started",
            type: "image/png",
            width: 1200,
            height: 630,
            alt: "Getting Started · B4.run docs",
          },
        ],
      },
      twitter: {
        card: "summary_large_image",
        title: "Getting Started",
        description: GETTING_STARTED_DESCRIPTION,
        images: [
          {
            url: "/og/docs/getting-started",
            type: "image/png",
            width: 1200,
            height: 630,
            alt: "Getting Started · B4.run docs",
          },
        ],
      },
    })
  })

  it("uses an absolute self-referencing canonical for Getting Started", () => {
    const page = resolveStaticSeoPage(GETTING_STARTED_PATH)
    expect(page).toBeDefined()
    if (!page) throw new Error("Getting Started SEO page is not registered")

    expect(page.canonical).toBe("https://b4.run/docs/getting-started")
    expect(toMetadata(page).alternates?.canonical).toBe(page.canonical)
    expect(techArticleJsonLd(page).url).toBe(page.canonical)
  })

  it("derives valid BreadcrumbList trails from the visible breadcrumbs for every docs route", () => {
    for (const { href } of ALL_DOCS_PAGES) {
      const page = resolveStaticSeoPage(href)
      expect(page, `${href} SEO page`).toBeDefined()
      if (!page) continue

      const visibleBreadcrumbs = breadcrumbsFor(href)
      const visibleMarkup = renderToStaticMarkup(createElement(DocsBreadcrumb, { href }))
      const visibleLabels = [...visibleMarkup.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/g)].map(
        (match) => match[1]?.match(/<(?:a [^>]*|span(?! aria-hidden)[^>]*)>([^<]+)</)?.[1] ?? "",
      )
      const breadcrumbItems = breadcrumbJsonLd(page).itemListElement

      expect(page.breadcrumbs, `${href} shared visible trail`).toEqual([
        { label: "Home", href: "/" },
        ...visibleBreadcrumbs,
      ])
      expect(visibleLabels, `${href} rendered visible labels`).toEqual(
        visibleBreadcrumbs.map(({ label: crumbLabel }) => crumbLabel),
      )
      expect(
        breadcrumbItems.map(({ name }) => name),
        `${href} JSON-LD labels and order`,
      ).toEqual(structuredBreadcrumbs(page.breadcrumbs).map(({ label: crumbLabel }) => crumbLabel))
      expect(breadcrumbItems.length, `${href} at least two items`).toBeGreaterThanOrEqual(2)
      expect(breadcrumbItems.at(-1), `${href} current-page crumb`).toEqual({
        "@type": "ListItem",
        position: breadcrumbItems.length,
        name: visibleBreadcrumbs.at(-1)?.label,
      })

      const ancestorItems = breadcrumbItems.slice(0, -1).map(({ item }) => item)
      expect(
        ancestorItems.every((item) => typeof item === "string" && item.startsWith("https://")),
        `${href} absolute ancestor items`,
      ).toBe(true)
      expect(new Set(ancestorItems).size, `${href} unique ancestor URLs`).toBe(ancestorItems.length)
      expect(ancestorItems, `${href} excludes current canonical from ancestors`).not.toContain(
        page.canonical,
      )
    }
  })

  it("returns undefined for an unregistered page", () => {
    expect(resolveStaticSeoPage("/docs/not-registered")).toBeUndefined()
  })

  it("registers exactly the authored docs routes without the redirect", () => {
    const expectedHrefs = ALL_DOCS_PAGES.map(({ href }) => href).sort()
    const registeredHrefs = Object.keys(DOCS_SEO_PAGES).sort()

    expect(registeredHrefs).toEqual(expectedHrefs)
    expect(registeredHrefs).not.toContain("/docs")
  })

  it("keeps the exact docs registry distinct from the future-wide static registry", () => {
    expect(STATIC_SEO_PAGES).not.toBe(DOCS_SEO_PAGES)
    expect(STATIC_SEO_PAGES).toMatchObject(DOCS_SEO_PAGES)
  })

  it("rejects duplicate, missing, and extra source entries before registry keys can collapse", () => {
    const firstEntry = DOCS_SEO_ENTRIES[0]
    expect(firstEntry).toBeDefined()
    if (!firstEntry) return

    expect(() => buildDocsSeoRegistry([...DOCS_SEO_ENTRIES, firstEntry])).toThrow(
      "Duplicate docs SEO entry: /docs/getting-started",
    )
    expect(() => buildDocsSeoRegistry(DOCS_SEO_ENTRIES.slice(1))).toThrow(
      "Missing docs SEO entry: /docs/getting-started",
    )
    const extraEntry = {
      ...firstEntry,
      path: "/docs/not-authored",
    } as unknown as DocsSeoEntry
    expect(() => buildDocsSeoRegistry([...DOCS_SEO_ENTRIES, extraEntry])).toThrow(
      "Extra docs SEO entry: /docs/not-authored",
    )
  })

  it("uses one unique, normalized, query-answering description per docs route", () => {
    const descriptions = Object.values(DOCS_SEO_PAGES).map((page) => page.description)

    expect(descriptions).toHaveLength(ALL_DOCS_PAGES.length)
    expect(new Set(descriptions).size).toBe(descriptions.length)
    for (const description of descriptions) {
      expect(description).toBe(description.trim())
      expect(description.length).toBeGreaterThanOrEqual(75)
      expect(description.length).toBeLessThanOrEqual(155)
      expect(description).not.toMatch(/[\r\n]/)
      expect(description).not.toMatch(/\s{2,}/)
      expect(description).toMatch(/[.!?]$/)
    }
  })

  it("binds every docs registry entry to its exact existing MDX source", () => {
    const failures: string[] = []

    for (const { href } of ALL_DOCS_PAGES) {
      const expectedSourcePath = docsSourcePath(href)
      const page = DOCS_SEO_PAGES[href]
      const sourcePath = page && "sourcePath" in page ? page.sourcePath : undefined

      if (sourcePath !== expectedSourcePath) {
        failures.push(`${href}: expected ${expectedSourcePath}, received ${String(sourcePath)}`)
      } else if (!existsSync(resolve(REPO_ROOT, sourcePath))) {
        failures.push(`${href}: missing ${sourcePath}`)
      }
    }

    expect(failures).toEqual([])
  })

  it("requires a checked valid last-modified value", () => {
    const page = resolveStaticSeoPage(GETTING_STARTED_PATH)
    expect(page).toBeDefined()
    if (!page) throw new Error("Getting Started SEO page is not registered")

    const registrySource = readFileSync(resolve(seoDirectory, "registry.ts"), "utf8")
    expect(registrySource).not.toContain("as string")
    const manifest = JSON.parse(
      readFileSync(resolve(seoDirectory, "lastmod.generated.json"), "utf8"),
    )
    expect(page.lastModified).toBe(manifest.routes[GETTING_STARTED_PATH].lastModified)
    expect(Number.isNaN(Date.parse(page.lastModified))).toBe(false)
    expect(techArticleJsonLd(page).dateModified).toBe(page.lastModified)
  })

  it("fails closed when a last-modified value is missing or invalid", () => {
    expect(() => requireValidLastModified({}, GETTING_STARTED_PATH)).toThrow(
      `Missing or invalid last-modified date for ${GETTING_STARTED_PATH}`,
    )
    expect(() =>
      requireValidLastModified({ [GETTING_STARTED_PATH]: "not-an-ISO-date" }, GETTING_STARTED_PATH),
    ).toThrow(`Missing or invalid last-modified date for ${GETTING_STARTED_PATH}`)
  })

  it("marks the registry as server-only", () => {
    const registrySource = readFileSync(resolve(seoDirectory, "registry.ts"), "utf8")

    expect(registrySource).toMatch(/^import ["']server-only["']/m)
  })

  it("renders structured data for registered docs routes only", () => {
    function Content() {
      return createElement("h1", null, "Docs page")
    }

    const registered = renderToStaticMarkup(
      createElement(DocsPage, { href: GETTING_STARTED_PATH, Content }),
    )
    const secondRegistered = renderToStaticMarkup(
      createElement(DocsPage, { href: "/docs/agents", Content }),
    )
    const unregistered = renderToStaticMarkup(
      createElement(DocsPage, { href: "/unregistered", Content }),
    )

    expect(registered).toContain('type="application/ld+json"')
    expect(registered).toContain('"@type":"TechArticle"')
    expect(registered).toContain('"@type":"BreadcrumbList"')
    expect(secondRegistered).toContain('"@type":"TechArticle"')
    expect(secondRegistered).toContain('"@type":"BreadcrumbList"')
    expect(unregistered).not.toContain('type="application/ld+json"')
  })
})

describe("JsonLd", () => {
  it("renders JSON-LD with less-than signs escaped", () => {
    const html = renderToStaticMarkup(
      createElement(JsonLd, {
        data: { value: "</script><script>alert(1)</script>" },
      }),
    )

    expect(html).toContain('type="application/ld+json"')
    expect(html).toContain("\\u003c/script>\\u003cscript>alert(1)\\u003c/script>")
    expect(html).not.toContain("</script><script>")
  })
})

describe("article structured data completeness", () => {
  it("gives every BlogPosting a social image and a modification date", () => {
    for (const post of authoredPosts()) {
      const page = resolveBlogSeoPage(post)
      const entity = blogPostingJsonLd(page)

      expect(entity.dateModified).toBe(page.lastModified)
      expect(Number.isNaN(Date.parse(entity.dateModified))).toBe(false)
      expect(entity.image).toBe(
        post.ogImage !== undefined
          ? new URL(post.ogImage, page.canonical).href
          : `${page.canonical}/opengraph-image`,
      )
      expect(entity.image).toMatch(/^https:\/\/b4\.run\//)
    }
  })

  it("prefers a post's explicit social image", () => {
    const post = authoredPosts()[0]
    if (!post) throw new Error("Expected an authored blog post")

    const entity = blogPostingJsonLd(resolveBlogSeoPage({ ...post, ogImage: "/brand/card.png" }))
    expect(entity.image).toBe("https://b4.run/brand/card.png")
  })

  it("keeps a custom social card's size and alt text in both sets of tags", () => {
    const post = authoredPosts()[0]
    if (!post) throw new Error("Expected an authored blog post")

    const metadata = toMetadata(resolveBlogSeoPage({ ...post, ogImage: "/brand/card.png" }))
    const card = { url: "/brand/card.png", width: 1200, height: 630, alt: post.title }
    expect(metadata.openGraph?.images).toEqual([card])
    expect(metadata.twitter?.images).toEqual([card])
  })

  it("dates a corrected post by its `updated` day, and any other by its publication", () => {
    const post = authoredPosts()[0]
    if (!post) throw new Error("Expected an authored blog post")

    const { updated: _updated, ...original } = post
    const plain = resolveBlogSeoPage(original)
    expect(plain.lastModified).toBe(`${post.date}T00:00:00.000Z`)
    expect(toMetadata(plain).openGraph).not.toHaveProperty("modifiedTime")

    const corrected = resolveBlogSeoPage({ ...original, updated: "2027-01-05" })
    expect(blogPostingJsonLd(corrected).dateModified).toBe("2027-01-05T00:00:00.000Z")
    expect(blogPostingJsonLd(corrected).datePublished).toBe(blogPostingJsonLd(plain).datePublished)
    expect(toMetadata(corrected).openGraph).toHaveProperty(
      "modifiedTime",
      "2027-01-05T00:00:00.000Z",
    )
  })

  it("identifies every TechArticle and credits the site organization", () => {
    for (const page of Object.values(DOCS_SEO_PAGES)) {
      const entity = techArticleJsonLd(page)

      expect(entity["@id"]).toBe(`${page.canonical}#article`)
      expect(entity.author).toEqual({ "@id": "https://b4.run/#organization" })
      expect(entity.publisher).toEqual({
        "@id": "https://b4.run/#organization",
      })
      expect(entity.isPartOf).toEqual({ "@id": "https://b4.run/#website" })
      expect(entity.image).toBe(`https://b4.run/og${page.path}`)
    }
    expect(siteJsonLd()["@graph"][0]["@id"]).toBe("https://b4.run/#organization")
  })
})

it("qualifies API exports by import path in metadata and structured breadcrumbs", () => {
  const symbol = index.symbols.find((item) => item.href.includes("/~/"))
  if (!symbol) throw new Error("Expected a public subpath export")
  const entry = index.entries.find((entry) => entry.importPath === symbol.importPath)
  const page = seoResolvers.resolveApiSeoPage(symbol.href)
  if (!page || !entry) throw new Error("Missing generated API metadata")
  expect(page.canonical).toBe(`https://b4.run${symbol.href}`)
  expect(page.title).toBe(`${symbol.name} · ${symbol.importPath}`)
  expect(toMetadata(page).openGraph?.title).toBe(page.title)
  expect(techArticleJsonLd(page).headline).toBe(page.title)
  expect(
    breadcrumbJsonLd(page)
      .itemListElement.slice(-3)
      .map(({ name, item }) => [name, item]),
  ).toEqual([
    [entry.packageName, `https://b4.run${entry.href.split("/~/")[0]}`],
    [entry.importPath, `https://b4.run${entry.href}`],
    [symbol.name, undefined],
  ])
  expect(seoResolvers.resolveApiSeoPage(`${symbol.href}/unknown`)).toBeUndefined()
  expect(seoResolvers.resolveApiSeoPage("/docs/routes")).toBeUndefined()
})
