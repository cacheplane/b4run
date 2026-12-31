import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { PostCover } from "./PostCover"
import { COVERS, coverFor } from "./post-covers"

const ALLOWED = new Set(["ink", "panel", "surface", "relay", "relay-tint"])

describe("PostCover", () => {
  it.each(COVERS)("draws %s as a decorative svg in the cover colours", (cover) => {
    const html = renderToStaticMarkup(<PostCover post={{ slug: "a-post", cover }} />)
    expect(html).toMatch(/^<svg [^>]*aria-hidden="true"/)
    expect(html).toContain(`data-cover="${cover}"`)
    expect(html).not.toContain("<title")
    const colours = [...html.matchAll(/var\(--color-([\w-]+)\)/g)].map((m) => m[1] as string)
    expect(colours.length).toBeGreaterThan(0)
    expect(colours.filter((name) => !ALLOWED.has(name))).toEqual([])
  })

  it("draws a different picture for each cover", () => {
    const drawings = COVERS.map((cover) =>
      renderToStaticMarkup(<PostCover post={{ slug: "a-post", cover }} />).replace(
        /^<svg [^>]*>/,
        "",
      ),
    )
    expect(new Set(drawings).size).toBe(COVERS.length)
  })

  it("falls back to the slug's cover and passes a class through", () => {
    const post = { slug: "a-post" }
    const html = renderToStaticMarkup(<PostCover post={post} className="wide" />)
    expect(html).toContain(`data-cover="${coverFor(post)}"`)
    expect(html).toContain('class="wide"')
  })
})
