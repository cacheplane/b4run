// Cache the public count separately so GitHub never blocks a page render.
export async function GET() {
  try {
    const response = await fetch("https://api.github.com/repos/cacheplane/b4run", {
      next: { revalidate: 3600 },
      signal: AbortSignal.timeout(3000),
    })
    if (response.ok) {
      const stars = (await response.json()).stargazers_count
      if (Number.isSafeInteger(stars) && stars >= 0)
        return Response.json(
          { stars },
          {
            headers: {
              "Cache-Control": "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400",
            },
          },
        )
    }
  } catch {
    // Network failures and rate limits leave the repository link intact.
  }
  return Response.json({ stars: null }, { headers: { "Cache-Control": "public, max-age=60" } })
}
