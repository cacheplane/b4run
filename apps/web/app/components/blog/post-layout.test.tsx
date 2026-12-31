// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, describe, expect, it, vi } from "vitest"
import BlogPostPage from "../../blog/[slug]/page"
import { MobileDocsTOC } from "../docs/MobileDocsTOC"
import { leadFigures } from "./figures/lead-figures"
import { PostContents } from "./PostContents"
import { PostHeader } from "./PostHeader"
import type { Post } from "./post-index"

vi.mock("next/navigation", () => ({
  usePathname: () => "/blog/a-post",
  notFound: () => {
    throw new Error("not found")
  },
}))

// Every real post has H2s, and none has a lead figure yet: these slugs are the
// newest one, as if it had no H2s, or opened with a figure.
vi.mock("./post-index", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./post-index")>()
  return {
    ...actual,
    getPost: (slug: string) => {
      const post = actual.getPost("b4-0-15-give-each-step-a-contract")
      if (slug === "no-sections") return post && { ...post, sections: [] }
      if (slug === "lead-figure") return post && { ...post, leadFigure: "test-lead" }
      return actual.getPost(slug)
    },
  }
})

const post: Post = {
  slug: "a-post",
  title: "Give each step a contract",
  description: "What changes for tool steps.",
  date: "2026-10-22",
  tags: ["sandbox"],
  type: "release",
  kind: "release",
  version: "0.15.0",
  author: "brian",
  sections: [],
  draft: false,
  readingTimeMinutes: 6,
  sourceFile: "2026-10-22-a-post.mdx",
}

const roots: ReturnType<typeof createRoot>[] = []
afterEach(async () => {
  for (const root of roots) await act(async () => root.unmount())
  roots.length = 0
  document.body.innerHTML = ""
})

function setArticle(html: string) {
  const article = document.createElement("article")
  article.className = "prose-b4"
  article.innerHTML = html
  document.body.append(article)
}

async function mount(element: React.ReactNode, container = document.createElement("div")) {
  document.body.append(container)
  const root = createRoot(container)
  roots.push(root)
  await act(async () => root.render(element))
  return container
}

const linkTexts = (root: ParentNode) =>
  Array.from(root.querySelectorAll("a")).map((a) => a.textContent)

/** Gives every element a zero box except the ones `boxes` answers for. */
async function withBoxes(
  boxes: (element: HTMLElement) => Partial<DOMRect> | undefined,
  run: () => Promise<void>,
) {
  const rect = HTMLElement.prototype.getBoundingClientRect
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    return { top: 0, bottom: 0, height: 0, ...boxes(this) } as DOMRect
  }
  try {
    await run()
  } finally {
    HTMLElement.prototype.getBoundingClientRect = rect
  }
}

describe("PostHeader", () => {
  it("reads from the way back to the author, in order", () => {
    document.body.innerHTML = renderToStaticMarkup(<PostHeader post={post} />)
    const text = document.body.textContent ?? ""
    const parts = [
      "All posts",
      "Release 0.15.0",
      "Oct 22, 2026",
      "6 min read",
      post.title,
      post.description,
      "Brian Love",
      "Founder, B4.run",
    ]
    const positions = parts.map((part) => text.indexOf(part))
    expect(positions).not.toContain(-1)
    expect(positions).toEqual([...positions].sort((a, b) => a - b))
    expect(document.querySelector("a")?.getAttribute("href")).toBe("/blog")
    expect(document.querySelector("h1")?.textContent).toBe(post.title)
  })

  it("lists no tags", () => {
    const html = renderToStaticMarkup(<PostHeader post={post} />)
    expect(html).not.toContain("/blog/tags/")
    expect(html).not.toContain("<ul")
  })

  it("says when a post was updated", () => {
    expect(renderToStaticMarkup(<PostHeader post={post} />)).not.toContain("Updated")
    const html = renderToStaticMarkup(<PostHeader post={{ ...post, updated: "2026-11-02" }} />)
    expect(html).toContain('Updated <time dateTime="2026-11-02">Nov 2, 2026</time>')
  })
})

const SECTIONS = [
  { id: "one", text: "One" },
  { id: "two", text: "Two" },
]

describe("PostContents", () => {
  it("links each section", async () => {
    setArticle('<h2 id="one">One</h2><h3 id="detail">Detail</h3><h2 id="two">Two</h2>')
    const container = await mount(<PostContents sections={SECTIONS} />)
    const nav = container.querySelector('nav[aria-label="In this article"]')
    expect(nav?.querySelector("p")?.textContent).toBe("In this article")
    expect(linkTexts(container)).toEqual(["One", "Two"])
    expect(container.querySelectorAll('a[data-ui="nav-item"]')).toHaveLength(2)
    expect(container.querySelector("a")?.getAttribute("href")).toBe("#one")
  })

  it("lists the sections in the server's HTML, with none marked", () => {
    document.body.innerHTML = renderToStaticMarkup(<PostContents sections={SECTIONS} />)
    expect(linkTexts(document)).toEqual(["One", "Two"])
    expect(document.querySelector("[aria-current]")).toBeNull()
  })

  it("marks the section that holds the H3 being read", async () => {
    setArticle('<h2 id="one">One</h2><h3 id="detail">Detail</h3><h2 id="two">Two</h2>')
    await withBoxes(
      (element) => (element.id === "two" ? { top: 2000 } : undefined),
      async () => {
        const container = await mount(<PostContents sections={SECTIONS} />)
        expect(container.querySelector('[aria-current="location"]')?.textContent).toBe("One")
      },
    )
  })

  it("keeps the current entry in view in its rail", async () => {
    setArticle('<h2 id="one">One</h2><h2 id="two">Two</h2>')
    const rail = document.createElement("div")
    rail.dataset.rail = "toc"
    await withBoxes(
      (element) => {
        if (element === rail) return { bottom: 300, height: 300 }
        return element.getAttribute("aria-current") ? { top: 900, bottom: 932 } : undefined
      },
      async () => {
        await mount(<PostContents sections={SECTIONS} />, rail)
        expect(rail.scrollTop).toBe(800)
      },
    )
  })
})

describe("the contents disclosure on a post", () => {
  it("lists the post's sections from the server on, and the docs outline without them", async () => {
    setArticle('<h2 id="one">One</h2><h3 id="detail">Detail</h3>')
    const element = <MobileDocsTOC sections={[{ id: "one", text: "One" }]} />
    const server = document.createElement("div")
    server.innerHTML = renderToStaticMarkup(element)
    expect(linkTexts(server)).toEqual(["One"])
    expect(linkTexts(await mount(element))).toEqual(["One"])
    expect(linkTexts(await mount(<MobileDocsTOC />))).toEqual(["One", "Detail"])
  })
})

describe("post page", () => {
  it("is one column, with no contents, for a post without sections", async () => {
    const params = Promise.resolve({ slug: "no-sections" })
    document.body.innerHTML = renderToStaticMarkup(await BlogPostPage({ params }))
    const rails = [...document.querySelectorAll<HTMLElement>("[data-rail]")]
    expect(rails.map((rail) => rail.dataset.rail)).toEqual(["none"])
    expect(rails[0]?.querySelector("article.prose-b4")).not.toBeNull()
    expect(document.querySelector("[data-mobile-docs-toc]")).toBeNull()
  })

  it("puts the header above the columns, and the contents before the article", async () => {
    const params = Promise.resolve({ slug: "b4-0-15-give-each-step-a-contract" })
    document.body.innerHTML = renderToStaticMarkup(await BlogPostPage({ params }))
    const article = document.querySelector("article.prose-b4") as Element
    expect(article.querySelector("header, h1")).toBeNull()
    const header = document.querySelector("header") as Element
    const rail = document.querySelector('[data-rail="toc"]') as Element
    const { DOCUMENT_POSITION_FOLLOWING: following } = Node
    expect(header.compareDocumentPosition(rail) & following).toBeTruthy()
    expect(rail.compareDocumentPosition(article) & following).toBeTruthy()
    expect(article.querySelector("[data-mobile-docs-toc]")).not.toBeNull()
  })

  it("puts a lead figure between the header and the columns", async () => {
    leadFigures["test-lead"] = () => <figure id="lead" />
    try {
      const params = Promise.resolve({ slug: "lead-figure" })
      document.body.innerHTML = renderToStaticMarkup(await BlogPostPage({ params }))
    } finally {
      delete leadFigures["test-lead"]
    }
    const lead = document.querySelector("#lead") as Element
    const { DOCUMENT_POSITION_FOLLOWING: following } = Node
    const header = document.querySelector("header") as Element
    const rail = document.querySelector('[data-rail="toc"]') as Element
    expect(header.compareDocumentPosition(lead) & following).toBeTruthy()
    expect(lead.compareDocumentPosition(rail) & following).toBeTruthy()
  })
})
