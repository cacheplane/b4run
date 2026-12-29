import { readdirSync, readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { describe, expect, it } from "vitest"

const repo = resolve(import.meta.dirname, "../../../../..")
const docs = join(repo, "apps/web/content/docs")

/** Every specifier a published `@b4run/*` package lets an app import. */
const published = new Set(
  readdirSync(join(repo, "packages")).flatMap((folder) => {
    const manifest = JSON.parse(
      readFileSync(join(repo, "packages", folder, "package.json"), "utf8"),
    ) as { name: string; exports?: Record<string, unknown> | string }
    const entries = typeof manifest.exports === "object" ? Object.keys(manifest.exports) : ["."]
    return entries.map((entry) => `${manifest.name}${entry.slice(1)}`)
  }),
)

describe("code samples in the docs", () => {
  it("import only what the published packages export", () => {
    const missing: string[] = []
    let count = 0
    for (const file of readdirSync(docs, { recursive: true, encoding: "utf8" })) {
      if (!file.endsWith(".mdx")) continue
      const source = readFileSync(join(docs, file), "utf8")
      for (const [, specifier = ""] of source.matchAll(
        /(?:from|import|import\()\s*["'](@b4run\/[^"']+)["']/g,
      )) {
        count++
        if (!published.has(specifier)) missing.push(`${file}: ${specifier}`)
      }
    }
    expect(count).toBeGreaterThan(50)
    expect(missing).toEqual([])
  })
})
