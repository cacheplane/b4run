import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { webContentRoot } from "../../../lib/content-root"
import { getAuthoredPosts } from "./post-index"

const HEADING = "### Which post owns which idea"

/** The idea table's rows, as [slug, idea]. The guide has other tables, so read only its section. */
function ideaRows(): (readonly [string, string])[] {
  const guide = readFileSync(join(webContentRoot(), "blog/AGENTS.md"), "utf8")
  const section = guide.split(`${HEADING}\n`)[1]?.split(/^#{2,3} /m)[0] ?? ""
  return [...section.matchAll(/^\| `([^`]+)` \|(.*)\|$/gm)].map(
    ([, slug = "", idea = ""]) => [slug, idea.trim()] as const,
  )
}

describe("the blog guide's idea table", () => {
  it("has one row for every post, and none for a post that does not exist", () => {
    const slugs = getAuthoredPosts().map(({ slug }) => slug)
    expect(slugs.length).toBeGreaterThan(0)
    expect(
      ideaRows()
        .map(([slug]) => slug)
        .sort(),
    ).toEqual([...slugs].sort())
  })

  it("gives every post an idea", () => {
    const rows = ideaRows()
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.filter(([, idea]) => idea === "")).toEqual([])
  })
})
