// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, describe, expect, it, vi } from "vitest"
import { DocsTOC } from "./DocsTOC"
import { MobileDocsTOC } from "./MobileDocsTOC"

const location = vi.hoisted(() => ({ pathname: "/docs/getting-started" }))
vi.mock("next/navigation", () => ({ usePathname: () => location.pathname }))

const roots: ReturnType<typeof createRoot>[] = []
afterEach(async () => {
  for (const root of roots) await act(async () => root.unmount())
  roots.length = 0
  document.body.innerHTML = ""
})

function setArticle(html: string) {
  document.querySelector("article.prose-b4")?.remove()
  const article = document.createElement("article")
  article.className = "prose-b4"
  article.innerHTML = html
  document.body.append(article)
}

const tocLinks = (root: ParentNode) =>
  Array.from(root.querySelectorAll("a")).map((a) => a.textContent)

describe("docs on-this-page", () => {
  it("re-reads the headings when the pathname changes (persistent layout TOC)", async () => {
    location.pathname = "/docs/getting-started"
    setArticle('<h2 id="install">Install</h2><h3>First run</h3>')
    const container = document.createElement("div")
    document.body.append(container)
    const root = createRoot(container)
    roots.push(root)
    await act(async () => root.render(<DocsTOC />))
    expect(tocLinks(container)).toEqual(["Install", "First run"])
    expect(container.querySelector('a[href="#first-run"]')).not.toBeNull()

    // Client-side navigation: the layout (and this TOC) stays mounted.
    location.pathname = "/docs/tools"
    setArticle('<h2 id="a-minimal-tool">A minimal tool</h2>')
    await act(async () => root.render(<DocsTOC />))
    expect(tocLinks(container)).toEqual(["A minimal tool"])
  })

  // The docs wrap the outline in an <aside>, a blog post in a <div>.
  it.each(["aside", "div"])(
    "keeps the current entry in view in a rail that is an <%s>",
    async (tag) => {
      location.pathname = "/docs/tools"
      setArticle('<h2 id="one">One</h2><h2 id="two">Two</h2>')
      const rail = document.createElement(tag)
      rail.dataset.rail = "toc"
      document.body.append(rail)
      const root = createRoot(rail)
      roots.push(root)
      const rect = HTMLElement.prototype.getBoundingClientRect
      HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
        if (this === rail) return { top: 0, bottom: 300, height: 300 } as DOMRect
        if (this.getAttribute("aria-current")) return { top: 900, bottom: 932 } as DOMRect
        return { top: 0, bottom: 0 } as DOMRect
      }
      try {
        await act(async () => root.render(<DocsTOC />))
        expect(rail.querySelector('[aria-current="location"]')?.textContent).toBe("Two")
        expect(rail.scrollTop).toBe(800)
      } finally {
        HTMLElement.prototype.getBoundingClientRect = rect
      }
    },
  )

  it("keeps an entry's weight when it becomes current, so its text never rewraps", async () => {
    location.pathname = "/docs/tools"
    setArticle('<h2 id="one">One</h2>')
    const container = document.createElement("div")
    document.body.append(container)
    const root = createRoot(container)
    roots.push(root)
    await act(async () => root.render(<DocsTOC />))
    expect(container.querySelector("a")?.className).toContain("font-normal")
  })

  it("renders a collapsible mobile outline hidden once the desktop outline shows at xl", async () => {
    location.pathname = "/docs/tools"
    setArticle('<h2 id="shared-tools">Shared tools</h2>')
    const container = document.createElement("div")
    document.body.append(container)
    const root = createRoot(container)
    roots.push(root)
    await act(async () => root.render(<MobileDocsTOC />))
    const details = container.querySelector("details")
    expect(details?.className).toContain("xl:hidden")
    expect(details?.querySelector("summary")?.textContent).toContain("On this page")
    expect(tocLinks(container)).toEqual(["Shared tools"])
    details?.setAttribute("open", "")
    await act(async () => container.querySelector("a")?.click())
    expect(details?.open).toBe(false)
  })

  it("reads heading text without the copy-link affordance", async () => {
    location.pathname = "/docs/tools"
    setArticle(
      '<div data-heading-row="2"><h2 id="install">Install</h2><span data-heading-anchor><a href="#install">#</a><span role="status">Link copied</span></span></div>',
    )
    const container = document.createElement("div")
    document.body.append(container)
    const root = createRoot(container)
    roots.push(root)
    await act(async () => root.render(<DocsTOC />))
    expect(tocLinks(container)).toEqual(["Install"])
  })

  it("marks the section at the reading line after a jump, and the target one at the bottom", async () => {
    location.pathname = "/docs/tools"
    setArticle('<h2 id="one">One</h2><h2 id="two">Two</h2><h2 id="three">Three</h2>')
    const container = document.createElement("div")
    document.body.append(container)
    const root = createRoot(container)
    roots.push(root)
    const tops: Record<string, number> = { one: 200, two: 900, three: 1000 }
    let scrolled = 0
    for (const el of document.querySelectorAll("h2"))
      vi.spyOn(el, "getBoundingClientRect").mockImplementation(
        () => ({ top: (tops[el.id] ?? 0) - scrolled }) as DOMRect,
      )
    vi.spyOn(document.documentElement, "scrollHeight", "get").mockReturnValue(1300)
    vi.stubGlobal("innerHeight", 600)
    const scrollTo = async (y: number, hash = "") => {
      scrolled = y
      vi.stubGlobal("scrollY", y)
      history.replaceState(null, "", `/docs/tools${hash}`)
      await act(async () => {
        window.dispatchEvent(new Event("scroll"))
        await new Promise((done) => requestAnimationFrame(done))
      })
      return container.querySelector('[aria-current="location"]')?.textContent
    }
    await act(async () => root.render(<DocsTOC />))
    expect(await scrollTo(0)).toBeUndefined()
    expect(await scrollTo(120)).toBe("One")
    // The page ends before "Two" can reach the top.
    expect(await scrollTo(700, "#two")).toBe("Two")
    expect(await scrollTo(700)).toBe("Three")
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    history.replaceState(null, "", "/")
  })
})
