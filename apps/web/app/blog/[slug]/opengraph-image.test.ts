import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { renderToStaticMarkup } from "react-dom/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { COLOR } from "../../../lib/design-tokens"
import { COVERS } from "../../components/blog/post-covers"
import type { Post } from "../../components/blog/post-index"

type ImageModule = typeof import("./opengraph-image")

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const CURRENT_PRODUCTION_SLUGS = [
  "b4-0-15-give-each-step-a-contract",
  "first-class-copilotkit",
  "20-questions-on-ai-engineering",
  "how-we-built-navlog",
  "b4-0-14-show-your-work",
  "b4-0-13-a-sandbox-per-thread",
  "b4-0-12-the-answer-the-user-sees",
  "what-is-a-software-factory",
  "build-a-code-fixing-agent-you-can-read",
  "b4-0-8-framework-around-the-agent",
  "b4-at-the-edge",
  "eve-validates-the-shape",
  "b4-0-4-release",
  "app-router-for-ai-agents",
  "why-we-built-b4",
] as const
// Production content ships no drafts, so a synthetic draft from the test
// fixtures folder (which the production loader never reads) is merged into the
// authored posts. It is dated before every boundary below, so only its draft
// flag can hide it.
const FIXTURE_DRAFT_SLUG = "fixture-draft-post"
const FIXTURE_DRAFT_DATE = "2026-05-05"

vi.mock("../../components/blog/post-index", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../components/blog/post-index")>()
  const fixtureDir = fileURLToPath(
    new URL("../../components/blog/__fixtures__/content/blog", import.meta.url),
  )
  const fixtureDrafts = actual
    .loadPostsFromDir(fixtureDir, { includeDrafts: true })
    .filter((post) => post.draft)
  const authored = [...actual.getAuthoredPosts(), ...fixtureDrafts].sort((left, right) =>
    left.date < right.date ? 1 : left.date > right.date ? -1 : 0,
  )
  return { ...actual, getAuthoredPosts: () => authored }
})

const nativeFetch = globalThis.fetch
const remoteUrls: string[] = []
let imageModule: ImageModule

function requestUrl(input: Parameters<typeof fetch>[0]): string {
  return typeof input === "string" ? input : input instanceof URL ? input.href : input.url
}

beforeAll(async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>((input, init) => {
      const url = requestUrl(input)
      if (/^https?:\/\//.test(url)) {
        remoteUrls.push(url)
        return Promise.reject(new Error("OG images must render offline"))
      }
      return nativeFetch(input, init)
    }),
  )
  imageModule = await import("./opengraph-image")
})

afterAll(() => {
  vi.unstubAllGlobals()
})

describe("blog Open Graph images", () => {
  it("merges the synthetic draft fixture into the authored posts", async () => {
    const { getAuthoredPosts } = await import("../../components/blog/post-index")
    const drafts = getAuthoredPosts().filter((post) => post.draft)

    expect(drafts.map(({ slug, date }) => ({ slug, date }))).toEqual([
      { slug: FIXTURE_DRAFT_SLUG, date: FIXTURE_DRAFT_DATE },
    ])
  })

  it("enumerates every current production-visible post and no drafts", () => {
    expect(imageModule.generateImageParams()).toEqual(
      CURRENT_PRODUCTION_SLUGS.map((slug) => ({ slug })),
    )
  })

  it("uses an injected UTC date for before, on, and after publication boundaries", () => {
    const generateForDate = (
      imageModule as ImageModule & {
        generateImageParamsForDate?: (currentDate: string) => readonly { slug: string }[]
      }
    ).generateImageParamsForDate

    expect(generateForDate).toBeTypeOf("function")
    if (!generateForDate) return

    expect(generateForDate("2026-05-11")).toEqual([])
    expect(generateForDate("2026-05-12")).toEqual([{ slug: "why-we-built-b4" }])
    expect(generateForDate("2026-06-17").map(({ slug }) => slug)).not.toContain(
      "eve-validates-the-shape",
    )
    expect(generateForDate("2026-06-18").map(({ slug }) => slug)).toContain(
      "eve-validates-the-shape",
    )
    expect(generateForDate("2026-06-19").map(({ slug }) => slug)).toContain(
      "eve-validates-the-shape",
    )
    for (const date of [FIXTURE_DRAFT_DATE, "2026-08-26", "9999-12-31"]) {
      expect(generateForDate(date).map(({ slug }) => slug)).not.toContain(FIXTURE_DRAFT_SLUG)
    }
    expect(generateForDate("2026-09-14").map(({ slug }) => slug)).not.toContain(
      "build-a-code-fixing-agent-you-can-read",
    )
    expect(generateForDate("2026-09-15").map(({ slug }) => slug)).toContain(
      "build-a-code-fixing-agent-you-can-read",
    )
  })

  it("derives image params from visibility without depending on tags", () => {
    const generateForDate = (
      imageModule as ImageModule & {
        generateImageParamsForDate: (
          currentDate: string,
          posts?: readonly Post[],
        ) => readonly { slug: string }[]
      }
    ).generateImageParamsForDate
    const basePost: Post = {
      slug: "tag-independent-post",
      title: "Tag-independent post",
      description: "A synthetic post proving image parameters do not depend on tag inventory.",
      date: "2026-08-26",
      tags: [],
      type: "post",
      kind: "explainer",
      author: "brian",
      sections: [],
      draft: false,
      readingTimeMinutes: 1,
      sourceFile: "2026-08-26-tag-independent-post.mdx",
    }
    const posts: readonly Post[] = [
      basePost,
      { ...basePost, slug: "future-post", date: "2026-08-27" },
      { ...basePost, slug: "draft-post", draft: true },
    ]

    expect(generateForDate("2026-08-26", posts)).toEqual([{ slug: "tag-independent-post" }])
  })

  it("renders every production image as a fully consumable 1200 by 630 PNG without remote fetch", async () => {
    for (const params of imageModule.generateImageParams()) {
      const response = await imageModule.default({ params: Promise.resolve(params) })
      const bytes = new Uint8Array(await response.arrayBuffer())
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

      expect(response.status, params.slug).toBe(200)
      expect(response.headers.get("content-type"), params.slug).toMatch(/^image\/png(?:;|$)/)
      expect(response.headers.get("cache-control"), params.slug).toMatch(/^public, /)
      expect(bytes.length, params.slug).toBeGreaterThan(PNG_SIGNATURE.length)
      expect([...bytes.slice(0, PNG_SIGNATURE.length)], params.slug).toEqual(PNG_SIGNATURE)
      expect(view.getUint32(16), params.slug).toBe(imageModule.size.width)
      expect(view.getUint32(20), params.slug).toBe(imageModule.size.height)
    }

    expect(remoteUrls).toEqual([])
  })

  it.each([
    ["draft", FIXTURE_DRAFT_SLUG],
    ["unknown", "not-a-b4-blog-post"],
  ])("rejects a %s slug with real 404 semantics", async (_kind, slug) => {
    await expect(imageModule.default({ params: Promise.resolve({ slug }) })).rejects.toMatchObject({
      digest: "NEXT_HTTP_ERROR_FALLBACK;404",
    })
  })

  it.each(COVERS)("draws the post's %s cover in literal colours", async (cover) => {
    const post = { slug: "a-post", title: "A post", date: "2026-08-26", author: "brian" } as const
    const html = renderToStaticMarkup(
      imageModule.blogImageCard({ ...post, kind: "tutorial", cover }),
    )
    expect(html).toContain(`data-cover="${cover}"`)
    expect(html).toContain(COLOR.relay)
    expect(html).not.toContain("var(")

    const response = imageModule.renderBlogImage({ ...post, kind: "tutorial", cover })
    expect(new Uint8Array(await response.arrayBuffer()).length).toBeGreaterThan(0)
  })

  it("names the author, the kind and the date", () => {
    const post = { slug: "a-post", title: "A post", date: "2026-10-22", author: "brian" } as const
    const release = renderToStaticMarkup(
      imageModule.blogImageCard({ ...post, kind: "release", version: "0.15.0" }),
    )
    for (const text of ["Brian Love", "Founder, B4.run", "Release 0.15.0 · Oct 22, 2026"]) {
      expect(release).toContain(text)
    }
    expect(release).toContain("data:image/jpeg;base64,")
    const explainer = renderToStaticMarkup(
      imageModule.blogImageCard({ ...post, kind: "explainer" }),
    )
    expect(explainer).toContain("Explainer · Oct 22, 2026")
    expect(explainer).not.toContain("Essay")
  })

  it("exports factual alt metadata for social-image discovery", () => {
    const { alt } = imageModule as ImageModule & { alt?: string }
    expect(alt).toBe("B4.run blog post title, author, type, and publication date")
  })

  it("bounds and fully renders a pathological long title", async () => {
    const { renderBlogImage, titleFontSize } = imageModule as ImageModule & {
      renderBlogImage?: (
        post: Pick<Post, "slug" | "title" | "date" | "kind" | "author">,
      ) => Response
      titleFontSize?: (title: string) => number
    }

    expect(renderBlogImage).toBeTypeOf("function")
    expect(titleFontSize).toBeTypeOf("function")
    if (!renderBlogImage || !titleFontSize) return

    const title = `A practical guide to ${"pneumonoultramicroscopicsilicovolcanoconiosis".repeat(6)}`
    expect(titleFontSize("A short title")).toBe(84)
    expect(titleFontSize(title)).toBeGreaterThanOrEqual(54)
    expect(titleFontSize(title)).toBeLessThan(84)

    const response = renderBlogImage({
      slug: "a-post",
      title,
      date: "2026-08-26",
      kind: "explainer",
      author: "brian",
    })
    const bytes = new Uint8Array(await response.arrayBuffer())
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

    expect(response.status).toBe(200)
    expect(response.headers.get("content-type")).toMatch(/^image\/png(?:;|$)/)
    expect([...bytes.slice(0, PNG_SIGNATURE.length)]).toEqual(PNG_SIGNATURE)
    expect(view.getUint32(16)).toBe(imageModule.size.width)
    expect(view.getUint32(20)).toBe(imageModule.size.height)
  })

  it("contains no request-time network or remote-font loading source", () => {
    const source = readFileSync(
      fileURLToPath(new URL("./opengraph-image.tsx", import.meta.url)),
      "utf8",
    )

    expect(source).not.toMatch(/\bfetch\s*\(/)
    expect(source).not.toMatch(/https?:\/\//)
    expect(remoteUrls).toEqual([])
  })
})
