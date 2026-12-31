export interface Entry {
  packageName: string
  purpose: string
  guide: string
  source: string
  importPath: string
  href: string
  audience: string
  runtime: string
  stability: string
  purity: string
}
export interface Listing {
  id: string
  typeOnly: boolean
  name: string
  importPath: string
  kind: string
  summary: string
  href: string
  file: string
  deprecated?: string
}
export interface ApiIndex {
  schemaVersion: number
  entries: Entry[]
  symbols: Listing[]
}
export interface ApiMember {
  name: string
  signature: string
  description: string
  anchor: string
}
export interface Detail extends Listing {
  source?: string
  importStatement: string
  signatures: string[]
  links: Record<string, string>
  remarks?: string
  usage?: string
  examples: string[]
  parameters: { name: string; type: string; description: string; optional: boolean }[]
  returns?: string
  throws?: string[]
  members: ApiMember[]
  aliases?: string[]
}

// Components cannot contain "__" after escaping, so subpaths have one
// unambiguous spelling even for underscore and non-ASCII export names.
export function segment(name: string) {
  return Array.from(new TextEncoder().encode(name), (byte) => {
    const char = String.fromCharCode(byte)
    return /[a-zA-Z0-9-]/.test(char) ? char : `_${byte.toString(16).padStart(2, "0")}`
  }).join("")
}
export function entryHref(importPath: string) {
  const [pkg, ...parts] = importPath.replace(/^@b4run\//, "").split("/")
  if (!pkg) throw new Error("Invalid API import path")
  return `/docs/api/${segment(pkg)}${parts.length ? `/~/${parts.map(segment).join("__")}` : ""}`
}
// Reviewed pairs whose type and value names collide on case-insensitive disks.
const qualifiedTypes = new Set([
  "@b4run/ag-ui/react#SummaryLine",
  "@b4run/ag-ui/view#ApprovalPrompt",
  "@b4run/ag-ui/view#StepDetailView",
  "@b4run/ag-ui/view#SummaryLine",
  "@b4run/core#ToolOrigin",
  "@b4run/memory-pgvector#PgvectorMemoryStore",
  "@b4run/sdk#OwnedThreadsOptions",
  "@b4run/sdk#ToolDenial",
])
export function symbolHref(importPath: string, name: string) {
  return `${entryHref(importPath)}/${segment(name)}${qualifiedTypes.has(`${importPath}#${name}`) ? "-type" : ""}`
}
export function validateHrefs(hrefs: string[]) {
  const seen = new Set<string>()
  for (const href of hrefs) {
    if (seen.has(href.toLowerCase())) throw new Error(`API URL collision at ${href}`)
    seen.add(href.toLowerCase())
  }
}
export function lookupApi<T extends { href: string }>(
  parts: readonly string[],
  records: readonly T[],
) {
  if (parts.some((part) => !/^([a-zA-Z0-9_-]+|~)$/.test(part))) return null
  return records.find((x) => x.href === `/docs/api/${parts.join("/")}`) ?? null
}
