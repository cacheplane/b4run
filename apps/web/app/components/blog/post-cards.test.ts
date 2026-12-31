import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { FeaturedPostCard } from "./FeaturedPostCard"
import { PostCard } from "./PostCard"
import { PostPrevNext } from "./PostPrevNext"
import { coverFor } from "./post-covers"
import type { Post } from "./post-index"

const validPost: Post = {
  slug: "valid-slug",
  title: "A valid post",
  description: "A post used to exercise blog card links.",
  date: "2026-08-24",
  tags: ["patterns"],
  type: "post",
  kind: "explainer",
  author: "brian",
  hasSections: true,
  draft: false,
  readingTimeMinutes: 2,
  sourceFile: "2026-08-24-valid-slug.mdx",
}

const cardCases = [
  ["standard", PostCard],
  ["featured", FeaturedPostCard],
] as const

function renderCard(Card: (props: { readonly post: Post }) => React.ReactNode, post: Post): string {
  return renderToStaticMarkup(createElement(Card, { post }))
}

describe("blog post cards", () => {
  it.each(cardCases)("renders a valid slug in the %s card href", (_name, Card) => {
    const markup = renderCard(Card, validPost)

    expect(markup).toContain('href="/blog/valid-slug"')
  })

  it.each(cardCases)("encodes an adversarial slug as one %s card route segment", (_name, Card) => {
    const adversarialPost: Post = {
      ...validPost,
      slug: '//evil.example/extra/../segment?next="javascript:alert(1)"\\target',
    }
    const markup = renderCard(Card, adversarialPost)
    const href = markup.match(/href="([^"]+)"/)?.[1]

    expect(href).toBe(`/blog/${encodeURIComponent(adversarialPost.slug)}`)
    expect(href?.match(/\//g)).toHaveLength(2)
  })

  it.each(cardCases)("titles the %s card with an h2 and puts the date below it", (_name, Card) => {
    const markup = renderCard(Card, validPost)
    expect(markup).toContain("<h2>A valid post</h2>")
    expect(markup.indexOf("Aug 24, 2026")).toBeGreaterThan(markup.indexOf("</h2>"))
    expect(markup).not.toContain("eyebrow")
  })

  it.each(cardCases)("puts the cover, then the kind, above the %s card's title", (_name, Card) => {
    const markup = renderCard(Card, validPost)
    const order = [
      `data-cover="${coverFor(validPost)}"`,
      "Explainer",
      validPost.title,
      validPost.description,
      "Aug 24, 2026",
      "2 min read",
    ].map((text) => markup.indexOf(text))
    expect(order).not.toContain(-1)
    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(markup.match(/Explainer/g)).toHaveLength(1)
  })

  it("names the author on the featured card only", () => {
    expect(renderCard(FeaturedPostCard, validPost)).toContain("Brian Love")
    expect(renderCard(PostCard, validPost)).not.toContain("Brian Love")
  })

  it("titles a card with an h3 under a section heading", () => {
    const markup = renderToStaticMarkup(createElement(PostCard, { post: validPost, heading: "h3" }))
    expect(markup).toContain("<h3>A valid post</h3>")
  })

  it("links the older post as previous and the newer as next", () => {
    const posts = ["new", "mid", "old"].map((slug) => ({ ...validPost, slug, title: slug }))
    const nav = (slug: string) => renderToStaticMarkup(createElement(PostPrevNext, { slug, posts }))
    expect(nav("mid")).toMatch(/href="\/blog\/old".*Previous.*href="\/blog\/new".*Next/)
    expect(nav("new")).not.toContain("Next")
    expect(nav("old")).not.toContain("Previous")
    expect(nav("missing")).toBe("")
  })
})
