import { describe, expect, it } from "vitest"
import { API_REFERENCE_PAGES } from "./api-reference-pages"
import { pageUrl, sourceSlug } from "./page-actions"

const FINAL_PR2_API_HREFS = [
  "/docs/api/permissions",
  "/docs/api/workspace",
  "/docs/api/sandbox",
  "/docs/api/langgraph",
  "/docs/api/langchain",
  "/docs/api/sqlite-storage",
] as const

describe("page action URLs", () => {
  it("builds canonical public documentation URLs", () => {
    expect(pageUrl("memory/retrieval")).toBe("https://b4.run/docs/memory/retrieval")
    expect(pageUrl("api/sdk")).toBe("https://b4.run/docs/api/sdk")
    expect(pageUrl("thread-access")).toBe("https://b4.run/docs/thread-access")
  })

  it("maps only section landing pages to their source index", () => {
    expect(sourceSlug("recipes")).toBe("recipes/index")
    expect(sourceSlug("app")).toBe("app/index")
    expect(sourceSlug("app/install")).toBe("app/install")
    expect(sourceSlug("memory/retrieval")).toBe("memory/retrieval")
    expect(sourceSlug("api/sdk")).toBe("api/sdk")
  })

  it("builds page and source URLs for every nested API leaf", () => {
    expect(API_REFERENCE_PAGES.map(({ href }) => href)).toEqual(
      expect.arrayContaining([...FINAL_PR2_API_HREFS]),
    )
    for (const page of API_REFERENCE_PAGES) {
      const slug = page.href.slice("/docs/".length)
      expect(pageUrl(slug)).toBe(`https://b4.run${page.href}`)
      expect(sourceSlug(slug)).toBe(slug)
    }
  })
})
