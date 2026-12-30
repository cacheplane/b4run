import { afterEach, expect, it, vi } from "vitest"
import { GET } from "./route"

afterEach(() => {
  vi.unstubAllGlobals()
})

it.each([0, 1234])("caches a valid count of %i stars", async (stars) => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ stargazers_count: stars }))
  vi.stubGlobal("fetch", fetch)
  const result = await GET()
  expect(fetch).toHaveBeenCalledWith(
    "https://api.github.com/repos/cacheplane/b4run",
    expect.objectContaining({ next: { revalidate: 3600 } }),
  )
  expect(await result.json()).toEqual({ stars })
  expect(result.headers.get("cache-control")).toContain("s-maxage=3600")
})

it.each([
  new Response(null, { status: 403 }),
  Response.json({ stargazers_count: -1 }),
  Response.json({ stargazers_count: "0" }),
  null,
])("falls back without inventing a count", async (response) => {
  vi.stubGlobal(
    "fetch",
    response
      ? vi.fn().mockResolvedValue(response)
      : vi.fn().mockRejectedValue(new Error("offline")),
  )
  expect(await (await GET()).json()).toEqual({ stars: null })
})
