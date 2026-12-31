// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, describe, expect, it, vi } from "vitest"
import BlogPostPage from "../../blog/[slug]/page"
import { PostEnd } from "./PostEnd"
import { coverFor } from "./post-covers"
import { AUTHORS, getRelatedPosts, type Post } from "./post-index"

vi.mock("next/navigation", () => ({
  usePathname: () => "/blog/a-post",
  notFound: () => {
    throw new Error("not found")
  },
}))

const post: Post = {
  slug: "a-post",
  title: "Give each step a contract",
  description: "What changes for tool steps.",
  date: "2026-10-22",
  tags: ["typescript", "agents"],
  type: "post",
  kind: "explainer",
  author: "brian",
  hasSections: true,
  draft: false,
  readingTimeMinutes: 6,
  sourceFile: "2026-10-22-a-post.mdx",
}
const next = { label: "Upgrade to 0.15", href: "/docs/upgrading" }
const related: readonly Post[] = [
  { ...post, slug: "one", title: "One", date: "2026-10-19", cover: "stack" },
  { ...post, slug: "two", title: "Two", date: "2026-10-10" },
  { ...post, slug: "three", title: "Three", date: "2026-10-09" },
]

afterEach(() => {
  document.body.innerHTML = ""
})

function render(props: { readonly post: Post; readonly related: readonly Post[] }): HTMLElement {
  document.body.innerHTML = renderToStaticMarkup(<PostEnd {...props} />)
  return document.querySelector("footer") as HTMLElement
}

const hrefs = (root: ParentNode) =>
  [...root.querySelectorAll("a")].map((a) => a.getAttribute("href"))
const headings = (root: ParentNode) =>
  [...root.querySelectorAll("h2")].map((heading) => heading.textContent)

describe("PostEnd", () => {
  it("introduces the author, with links to their profiles", () => {
    const end = render({ post, related })
    const section = end.querySelector("section") as HTMLElement
    expect(section.querySelector("h2")?.textContent).toBe("About the author")
    expect(section.querySelector("h2")?.className).toBe("sr-only")
    expect(section.querySelector("img")?.getAttribute("src")).toContain("brian.jpg")
    for (const text of [AUTHORS.brian.name, AUTHORS.brian.role, AUTHORS.brian.bio]) {
      expect(section.textContent).toContain(text)
    }
    const links = [...section.querySelectorAll("a")]
    expect(hrefs(section)).toEqual(AUTHORS.brian.links.map((link) => link.href))
    expect(links.map((a) => a.getAttribute("rel"))).toEqual(links.map(() => "me noopener"))
  })

  it("puts the next step beside the author when the post has one", () => {
    const end = render({ post: { ...post, next }, related })
    const row = end.querySelector("[data-has-next]") as HTMLElement
    expect(row.textContent).toContain("About the author")
    const link = row.querySelector(`a[href="${next.href}"]`)
    expect(link?.textContent).toContain("Next step")
    expect(link?.textContent).toContain(next.label)
    expect(link?.querySelector("svg")).not.toBeNull()
  })

  it("leaves the next step out when the post has none", () => {
    const end = render({ post, related })
    expect(end.textContent).not.toContain("Next step")
    expect(end.querySelector("[data-has-next]")).toBeNull()
    expect(end.textContent).toContain("About the author")
  })

  it("links each tag to its page, and has no empty list for a post without tags", () => {
    const tags = render({ post, related }).querySelector('[aria-label="Tags"]') as HTMLElement
    expect(hrefs(tags)).toEqual(["/blog/tags/typescript", "/blog/tags/agents"])
    expect(
      render({ post: { ...post, tags: [] }, related }).querySelector('[aria-label="Tags"]'),
    ).toBeNull()
  })

  it("lists the related posts by cover, date and title", () => {
    const end = render({ post, related })
    expect(headings(end)).toEqual(["About the author", "Keep reading"])
    const cards = [...end.querySelectorAll('a[data-ui="card"]')]
    expect(cards.map((card) => card.getAttribute("href"))).toEqual([
      "/blog/one",
      "/blog/two",
      "/blog/three",
    ])
    expect(cards.map((card) => card.textContent)).toEqual([
      "Oct 19, 2026One",
      "Oct 10, 2026Two",
      "Oct 9, 2026Three",
    ])
    expect(cards.map((card) => card.querySelector("svg")?.getAttribute("data-cover"))).toEqual(
      related.map(coverFor),
    )
  })

  it("has no Keep reading without related posts", () => {
    expect(headings(render({ post, related: [] }))).toEqual(["About the author"])
  })
})

describe("post page ending", () => {
  it("ends the article column with the three most related posts, and no pager", async () => {
    const slug = "b4-0-15-give-each-step-a-contract"
    document.body.innerHTML = renderToStaticMarkup(
      await BlogPostPage({ params: Promise.resolve({ slug }) }),
    )
    const keep = document.querySelector(
      'article.prose-b4 + footer section[aria-labelledby="keep-reading-title"]',
    ) as HTMLElement
    expect(
      [...keep.querySelectorAll('a[data-ui="card"]')].map((card) => card.getAttribute("href")),
    ).toEqual(getRelatedPosts(slug, 3).map((related) => `/blog/${related.slug}`))
    expect(document.querySelector("[data-pager]")).toBeNull()
    expect(document.body.textContent).not.toContain("Related posts")
  })
})
