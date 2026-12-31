import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { compile } from "@mdx-js/mdx"
import matter from "gray-matter"
import rehypeSlug from "rehype-slug"
import remarkGfm from "remark-gfm"
import { describe, expect, it, vi } from "vitest"

import { WEB_CONTENT_ROOT_ENV, webContentRoot } from "../../../lib/content-root"
import { postAuthor, postKind } from "./post-format"
import {
  AUTHORS,
  collectPostTags,
  getAuthoredPosts,
  loadPostsFromDir,
  type Post,
  postSections,
  selectVisiblePosts,
} from "./post-index"

const FIXTURE_CONTENT_ROOT = fileURLToPath(new URL("./__fixtures__/content", import.meta.url))

function withFixture(files: Record<string, string>, run: (dir: string) => void) {
  const dir = join(tmpdir(), `blog-fixture-${Date.now()}-${Math.random().toString(36).slice(2)}`)
  mkdirSync(dir, { recursive: true })
  try {
    for (const [name, content] of Object.entries(files)) {
      writeFileSync(join(dir, name), content, "utf8")
    }
    run(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const samplePost = `---
title: Why we built B4.run
description: Origin essay about the framework.
date: 2026-05-12
tags: [philosophy]
type: post
author: brian
---

# Why we built B4.run

Words here. ${"word ".repeat(200)}
`

const sampleRelease = `---
title: B4.run 0.4
description: Release notes.
date: 2026-05-18
tags: []
type: release
version: 0.4.0
author: brian
---

Release body.
`

function withFrontmatter(raw: string, line: string): string {
  return raw.replace("author: brian", `author: brian\n${line}`)
}

function loadOne(raw: string, filename = "2026-05-12-source-post.mdx"): Post {
  let post: Post | undefined
  withFixture({ [filename]: raw }, (dir) => {
    post = loadPostsFromDir(dir, { includeDrafts: true })[0]
  })
  if (!post) throw new Error(`${filename} did not load`)
  return post
}

function withFrontmatterSlug(slug: unknown): string {
  return samplePost.replace(
    "tags: [philosophy]",
    `tags: [philosophy]\nslug: ${JSON.stringify(slug)}`,
  )
}

function expectInvalidSlug(filename: string, raw: string): void {
  withFixture({ [filename]: raw }, (dir) => {
    let caught: unknown
    try {
      loadPostsFromDir(dir, { includeDrafts: false })
    } catch (error) {
      caught = error
    }

    expect(caught).toBeInstanceOf(Error)
    expect((caught as Error).message).toBe(`Post ${filename} has an invalid slug`)
  })
}

const invalidFrontmatterSlugs = [
  ["protocol-like text", "https://evil.example/post"],
  ["network-path text", "//evil.example/post"],
  ["a single quote", "single'quote"],
  ["a double quote", 'double"quote'],
  ["a backslash", "path\\segment"],
  ["a current-directory dot segment", "."],
  ["a parent-directory dot segment", ".."],
  ["a control character", "line\nbreak"],
  ["uppercase text", "Uppercase"],
  ["a leading hyphen", "-leading"],
  ["a trailing hyphen", "trailing-"],
  ["repeated hyphens", "repeated--hyphens"],
] as const

const invalidFilenameSlugs = [
  ["protocol-like text", "https:evil.example.mdx"],
  ["an encoded network path", "%2F%2Fevil.example.mdx"],
  ["a single quote", "single'quote.mdx"],
  ["a double quote", 'double"quote.mdx'],
  ["a backslash", "path\\segment.mdx"],
  ["a current-directory dot segment", "..mdx"],
  ["a parent-directory dot segment", "...mdx"],
  ["a control character", "line\nbreak.mdx"],
  ["uppercase text", "Uppercase.mdx"],
  ["a leading hyphen", "-leading.mdx"],
  ["a trailing hyphen", "trailing-.mdx"],
  ["repeated hyphens", "repeated--hyphens.mdx"],
] as const

describe("loadPostsFromDir", () => {
  it("selects scheduled posts on their UTC publication date while always excluding drafts", () => {
    const scheduled = `---
title: Scheduled post
description: A scheduled article with a unique production description for visibility testing.
date: 2026-09-01
tags: [scheduled]
type: post
author: brian
---

Scheduled body.
`
    const draft = scheduled
      .replace("title: Scheduled post", "title: Scheduled draft")
      .replace("date: 2026-09-01", "date: 2026-08-01\ndraft: true")
    withFixture(
      {
        "2026-09-01-scheduled-post.mdx": scheduled,
        "2026-08-01-scheduled-draft.mdx": draft,
      },
      (dir) => {
        const authored = loadPostsFromDir(dir, { includeDrafts: true })
        expect(selectVisiblePosts(authored, "2026-08-31").map(({ slug }) => slug)).toEqual([])
        expect(selectVisiblePosts(authored, "2026-09-01").map(({ slug }) => slug)).toEqual([
          "scheduled-post",
        ])
        expect(selectVisiblePosts(authored, "2026-09-02").map(({ slug }) => slug)).toEqual([
          "scheduled-post",
        ])
      },
    )
  })

  it("publishes a tag only when a post visible on the selected date owns it", () => {
    const scheduled: Post = {
      slug: "scheduled-post",
      title: "Scheduled post",
      description:
        "A scheduled article with a unique production description for visibility testing.",
      date: "2026-09-01",
      tags: ["scheduled"],
      type: "post",
      kind: "explainer",
      author: "brian",
      sections: [],
      draft: false,
      readingTimeMinutes: 1,
      sourceFile: "2026-09-01-scheduled-post.mdx",
    }
    const draft: Post = {
      ...scheduled,
      slug: "scheduled-draft",
      title: "Scheduled draft",
      tags: ["draft-only"],
      draft: true,
      sourceFile: "2026-09-01-scheduled-draft.mdx",
    }
    expect(collectPostTags(selectVisiblePosts([scheduled, draft], "2026-08-31"))).toEqual([])
    expect(collectPostTags(selectVisiblePosts([scheduled, draft], "2026-09-01"))).toEqual([
      "scheduled",
    ])
    expect(collectPostTags(selectVisiblePosts([scheduled, draft], "2026-09-02"))).toEqual([
      "scheduled",
    ])
  })

  it("exposes authored posts independently of the production route cache", async () => {
    vi.resetModules()
    vi.stubEnv("NODE_ENV", "production")
    // A synthetic content root keeps a real draft and a scheduled post in play
    // without shipping either in the production blog folder.
    vi.stubEnv(WEB_CONTENT_ROOT_ENV, FIXTURE_CONTENT_ROOT)

    try {
      const { getAllPosts, getAuthoredPosts } = await import("./post-index")
      const authored = getAuthoredPosts()
      const production = getAllPosts()

      expect(authored.map((post) => post.slug)).toEqual([
        "fixture-scheduled-post",
        "fixture-draft-post",
        "fixture-published-post",
      ])
      expect(authored.some((post) => post.draft)).toBe(true)
      expect(production.map((post) => post.slug)).toEqual(["fixture-published-post"])
      expect(production.every((post) => !post.draft)).toBe(true)
      expect(authored.length).toBeGreaterThan(production.length)
    } finally {
      vi.unstubAllEnvs()
      vi.resetModules()
    }
  })

  it("parses frontmatter and returns sorted posts (newest first)", () => {
    withFixture(
      {
        "2026-05-12-why-we-built-b4.mdx": samplePost,
        "2026-06-02-b4-0-4.mdx": sampleRelease,
      },
      (dir) => {
        const posts = loadPostsFromDir(dir, { includeDrafts: false })
        expect(posts).toHaveLength(2)
        expect(posts[0]?.slug).toBe("b4-0-4")
        expect(posts[1]?.slug).toBe("why-we-built-b4")
      },
    )
  })

  it("derives slug from filename by stripping leading date prefix", () => {
    withFixture({ "2026-05-12-why-we-built-b4.mdx": samplePost }, (dir) => {
      const [p] = loadPostsFromDir(dir, { includeDrafts: false })
      expect(p?.slug).toBe("why-we-built-b4")
    })
  })

  it.each([
    [
      "frontmatter",
      "2026-05-12-source-post.mdx",
      withFrontmatterSlug("valid-explicit-123"),
      "valid-explicit-123",
    ],
    ["filename", "2026-05-12-valid-derived-123.mdx", samplePost, "valid-derived-123"],
  ])("round-trips a valid lowercase %s slug", (_source, filename, raw, expectedSlug) => {
    withFixture({ [filename]: raw }, (dir) => {
      const [post] = loadPostsFromDir(dir, { includeDrafts: false })
      expect(post?.slug).toBe(expectedSlug)
    })
  })

  it.each(invalidFrontmatterSlugs)(
    "rejects frontmatter slugs containing %s without echoing the value",
    (_description, slug) => {
      expectInvalidSlug("2026-05-12-source-post.mdx", withFrontmatterSlug(slug))
    },
  )

  it.each([
    ["null", null],
    ["a number", 123],
  ])("rejects %s as a non-string frontmatter slug", (_description, slug) => {
    expectInvalidSlug("2026-05-12-source-post.mdx", withFrontmatterSlug(slug))
  })

  it.each(invalidFilenameSlugs)(
    "rejects filename-derived slugs containing %s",
    (_description, filename) => {
      expectInvalidSlug(filename, samplePost)
    },
  )

  it("preserves the on-disk filename as sourceFile", () => {
    withFixture({ "2026-05-12-why-we-built-b4.mdx": samplePost }, (dir) => {
      const [p] = loadPostsFromDir(dir, { includeDrafts: false })
      expect(p?.sourceFile).toBe("2026-05-12-why-we-built-b4.mdx")
    })
  })

  it("takes the post's picture from `image`, else its first image, else none", () => {
    const withImage = samplePost.replace(
      "author: brian",
      "author: brian\nimage: /blog/why-we-built-b4/cover.png",
    )
    const withBodyImage = samplePost.replace(
      "# Why we built B4.run",
      '# Why we built B4.run\n\n![The route tree](/blog/why-we-built-b4/routes.png)\n\n<img src="/blog/x/second.png" alt="" />',
    )
    const withImgTag = samplePost.replace(
      "# Why we built B4.run",
      '# Why we built B4.run\n\n<img alt="" src="/blog/x/tag.png" />',
    )
    withFixture(
      {
        "2026-05-12-a.mdx": withImage.replace("title: Why we built B4.run", "title: A"),
        "2026-05-13-b.mdx": withBodyImage.replace("title: Why we built B4.run", "title: B"),
        "2026-05-14-c.mdx": withImgTag.replace("title: Why we built B4.run", "title: C"),
        "2026-05-15-d.mdx": samplePost.replace("title: Why we built B4.run", "title: D"),
      },
      (dir) => {
        const byTitle = Object.fromEntries(
          loadPostsFromDir(dir, { includeDrafts: true }).map((p) => [p.title, p]),
        )
        expect(byTitle.A?.image).toBe("/blog/why-we-built-b4/cover.png")
        expect(byTitle.B?.image).toBe("/blog/why-we-built-b4/routes.png")
        expect(byTitle.C?.image).toBe("/blog/x/tag.png")
        expect(byTitle.D).not.toHaveProperty("image")
      },
    )
  })

  it("computes reading time from body word count", () => {
    withFixture({ "2026-05-12-why-we-built-b4.mdx": samplePost }, (dir) => {
      const [p] = loadPostsFromDir(dir, { includeDrafts: false })
      expect(p?.readingTimeMinutes).toBeGreaterThanOrEqual(1)
    })
  })

  it("auto-tags releases with 'releases' when missing", () => {
    withFixture({ "2026-06-02-b4-0-4.mdx": sampleRelease }, (dir) => {
      const [p] = loadPostsFromDir(dir, { includeDrafts: false })
      expect(p?.tags).toContain("releases")
      expect(p?.type).toBe("release")
      expect(p?.version).toBe("0.4.0")
    })
  })

  it("excludes drafts when includeDrafts is false", () => {
    const draft = `---
title: Draft
description: x
date: 2026-05-01
tags: []
type: post
author: brian
draft: true
---

Body
`
    withFixture({ "2026-05-01-draft.mdx": draft }, (dir) => {
      expect(loadPostsFromDir(dir, { includeDrafts: false })).toHaveLength(0)
      expect(loadPostsFromDir(dir, { includeDrafts: true })).toHaveLength(1)
    })
  })

  it("excludes future-dated posts when includeDrafts is false", () => {
    const future = `---
title: Future post
description: Not published yet.
date: 2026-06-02
tags: []
type: post
author: brian
---

Body
`
    withFixture({ "2026-06-02-future.mdx": future }, (dir) => {
      expect(
        loadPostsFromDir(dir, {
          currentDate: "2026-05-18",
          includeDrafts: false,
        }),
      ).toHaveLength(0)
      expect(
        loadPostsFromDir(dir, {
          currentDate: "2026-05-18",
          includeDrafts: true,
        }),
      ).toHaveLength(1)
    })
  })

  it.each([
    ["kind: tutorial", withFrontmatter(samplePost, "kind: tutorial"), "tutorial", "Tutorial"],
    ["a release with no kind", sampleRelease, "release", "Release 0.4.0"],
    ["a plain post", samplePost, "explainer", "Explainer"],
  ])("reads the kind of %s and labels it", (_name, raw, kind, label) => {
    const post = loadOne(raw)
    expect(post.kind).toBe(kind)
    expect(postKind(post)).toBe(label)
  })

  it.each([
    ["an unknown kind", "kind: essay"],
    ["kind: release without a version", "kind: release"],
    ["an unknown cover", "cover: nope"],
    ["a next step with no href", 'next: { label: "x" }'],
    ["a next step with no label", 'next: { href: "/docs" }'],
    ["an empty next step", "next:"],
    ["a lead figure that is not a string", "leadFigure: 3"],
    ["an empty lead figure", "leadFigure:"],
  ])("rejects %s, naming the file", (_name, line) => {
    expect(() => loadOne(withFrontmatter(samplePost, line))).toThrow("2026-05-12-source-post.mdx")
  })

  it("round-trips cover, next and leadFigure, and omits them when unset", () => {
    const post = loadOne(
      withFrontmatter(
        samplePost,
        'cover: orbit\nnext: { label: "Read the docs", href: "/docs" }\nleadFigure: route-tree',
      ),
    )
    expect(post.cover).toBe("orbit")
    expect(post.next).toEqual({ label: "Read the docs", href: "/docs" })
    expect(post.leadFigure).toBe("route-tree")

    const plain = loadOne(samplePost)
    for (const key of ["cover", "next", "leadFigure"]) expect(plain).not.toHaveProperty(key)
  })

  it("gives the author a role, a bio and profile links, and falls back to Brian", () => {
    const author = postAuthor(loadOne(samplePost))
    expect(author.role).toBe("Founder, B4.run")
    expect(author.bio).not.toBe("")
    expect(author.links).toEqual([
      { label: "GitHub", href: "https://github.com/blove" },
      { label: "LinkedIn", href: "https://www.linkedin.com/in/blove" },
      { label: "X", href: "https://x.com/blovedev" },
    ])
    expect(postAuthor({ ...loadOne(samplePost), author: "unknown" })).toBe(AUTHORS.brian)
  })
})

interface HastNode {
  readonly tagName?: string
  readonly value?: string
  readonly properties?: { readonly id?: string }
  readonly children?: readonly HastNode[]
}

/** The H2s of a body as the site's own Markdown pipeline renders them. */
async function renderedSections(body: string) {
  const textOf = ({ value = "", children = [] }: HastNode): string =>
    value + children.map(textOf).join("")
  let found: { id: string | undefined; text: string }[] = []
  await compile(body, {
    remarkPlugins: [remarkGfm],
    rehypePlugins: [
      rehypeSlug,
      () => (tree: unknown) => {
        found = ((tree as HastNode).children ?? [])
          .filter(({ tagName }) => tagName === "h2")
          .map((node) => ({ id: node.properties?.id, text: textOf(node) }))
      },
    ],
  })
  return found
}

describe("postSections", () => {
  it.each(getAuthoredPosts().map((post) => [post.slug, post] as const))(
    "gives %s the section ids and texts its page has",
    async (_slug, { sections, sourceFile }) => {
      const raw = readFileSync(join(webContentRoot(), "blog", sourceFile), "utf8")
      expect(sections.length).toBeGreaterThan(0)
      expect(sections).toEqual(await renderedSections(matter(raw).content))
    },
  )

  it.each([
    ["an H3 alone", "Intro\n\n### Detail\n", []],
    ["a comment in a code block", "```bash\n## not a heading\n```\n\n## One\n", ["one"]],
    ["repeated headings", "## One\n\n## One\n", ["one", "one-1"]],
    ["an H3 before an H2 with the same words", "### One\n\n## One\n", ["one-1"]],
    [
      "inline Markdown",
      "## Run `my_tool` on **every** [route](/docs)\n",
      ["run-my_tool-on-every-route"],
    ],
    ["snake_case and a closing mark", "## Set max_tokens ##\n", ["set-max_tokens"]],
  ])("matches the page for %s", async (_name, body, ids) => {
    const sections = postSections(body)
    expect(sections.map(({ id }) => id)).toEqual(ids)
    expect(sections).toEqual(await renderedSections(body))
  })
})
