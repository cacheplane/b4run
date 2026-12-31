import { describe, expect, it } from "vitest"
import { COVERS, coverFor } from "./post-covers"
import { getAuthoredPosts } from "./post-index"

describe("coverFor", () => {
  it.each(COVERS)("returns the frontmatter cover %s when set", (cover) => {
    expect(coverFor({ slug: "why-we-built-b4", cover })).toBe(cover)
  })

  it("returns the same cover for the same slug on repeated calls", () => {
    const first = coverFor({ slug: "why-we-built-b4" })
    expect(coverFor({ slug: "why-we-built-b4" })).toBe(first)
    expect(coverFor({ slug: "why-we-built-b4" })).toBe(first)
  })

  it("gives every real post a cover its neighbours by date do not have", () => {
    const covers = getAuthoredPosts().map(coverFor)
    expect(covers.filter((cover, index) => cover === covers[index + 1])).toEqual([])
    for (const cover of COVERS) {
      expect(covers.filter((used) => used === cover).length, cover).toBeGreaterThanOrEqual(2)
    }
  })

  it("maps every real slug to a known cover, with at least four in use", () => {
    const slugs = getAuthoredPosts().map(({ slug }) => slug)
    expect(slugs.length).toBeGreaterThanOrEqual(15)

    const covers = slugs.map((slug) => coverFor({ slug }))
    for (const cover of covers) expect(COVERS).toContain(cover)
    expect(new Set(covers).size).toBeGreaterThanOrEqual(4)
  })
})
