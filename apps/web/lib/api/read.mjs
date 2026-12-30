import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import snapshot from "../../generated/api/index.json" with { type: "json" }

export const index = snapshot
const listings = new Map(index.symbols.map((item) => [item.href, item]))
// The CLI and standalone validation scripts import this module directly.
// Next runs with the website as its project root.
const web = process.env.B4_WEB_CONTENT_ROOT
  ? dirname(process.env.B4_WEB_CONTENT_ROOT)
  : process.env.NEXT_RUNTIME
    ? process.cwd()
    : join(import.meta.dirname, "../..")

export function readDetail(href) {
  const item = listings.get(href)
  if (!item) return undefined
  const record = JSON.parse(readFileSync(join(web, "generated/api", item.file), "utf8"))
  if (record.href !== href) throw new Error(`Mismatched API record for ${href}`)
  return record
}

const versions = new Map()
export function packageVersion(packageName) {
  if (!versions.has(packageName)) {
    if (!index.entries.some((e) => e.packageName === packageName))
      throw new Error(`Unknown package ${packageName}`)
    const file = join(web, "../../packages", packageName.slice("@b4run/".length), "package.json")
    versions.set(packageName, JSON.parse(readFileSync(file, "utf8")).version)
  }
  return versions.get(packageName)
}
