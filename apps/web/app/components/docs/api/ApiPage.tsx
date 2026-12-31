import { notFound } from "next/navigation"
import legacy from "../../../../content/api/legacy.json"
import example from "../../../../generated/api/routes.json"
import { index, packageVersion, readDetail } from "../../../../lib/api/read.mjs"
import { ApiCode } from "./ApiCode"
import { ApiFilters } from "./ApiFilters"
import { ApiSymbol } from "./ApiSymbol"
import { GENERATED_ROUTES_ENTRY, ORDERED_API_PAGES } from "./api-groups"

const headings: Record<string, string[]> = legacy
const packages = ORDERED_API_PAGES.flatMap(({ href, surfaceName }) => {
  const pkg = index.entries.find((e) => e.href === href)
  return pkg
    ? [
        {
          href,
          name: surfaceName,
          version: packageVersion(surfaceName),
          purpose: pkg.purpose,
          audience: pkg.audience,
          guide: pkg.guide,
        },
      ]
    : []
})

// The entire row links to the symbol. Keep just the label of inline links
// before shortening the summary so a URL never gets cut in half.
function rowSummary(summary: string) {
  const text = summary.replace(/\[([^\]\n]+)\]\((?:https:\/\/|\/docs\/)[^\s)]+\)/g, "$1")
  return text.length > 145 ? `${text.slice(0, 142)}…` : text
}

const groups = index.entries.map((entry) => ({
  href: entry.href,
  importPath: entry.importPath,
  packageName: entry.packageName,
  audience: entry.audience,
  runtime: entry.runtime,
  stability: entry.stability,
  symbols: index.symbols
    .filter((s) => s.importPath === entry.importPath)
    .sort((a, b) => a.name.localeCompare(b.name, "en"))
    .map(({ name, href, summary, kind }) => ({
      name,
      href,
      kind,
      summary: rowSummary(summary),
    })),
}))

/** Only the hub receives the global listing. Symbol pages render entirely on the server. */
export function ApiPage({ href }: { href: string }) {
  const id = headings[href.slice(1)]?.[0]
  if (href === "/docs/api")
    return (
      <>
        <h1 id={id}>API Reference</h1>
        <p>Browse packages or search for a function, interface, or type.</p>
        <ApiFilters packages={packages} groups={groups} />
      </>
    )
  if (href === GENERATED_ROUTES_ENTRY.href)
    return (
      <>
        <h1 id={id}>{GENERATED_ROUTES_ENTRY.name}</h1>
        <p>{GENERATED_ROUTES_ENTRY.purpose}</p>
        <details>
          <summary>Example generated declarations for a route with a tenant parameter</summary>
          <ApiCode code={example.declarations} title="b4:routes" />
        </details>
      </>
    )
  const pkg = packages.find((p) => href === p.href || href.startsWith(`${p.href}/`))
  if (!pkg) notFound()
  const group = groups.find((e) => e.href === href)
  if (href === pkg.href || group)
    return (
      <>
        <h1 id={id}>{group?.importPath ?? pkg.name}</h1>
        <p>{pkg.purpose}</p>
        <div className="api-meta">
          <span className="api-tag">{group?.audience ?? pkg.audience}</span> v{pkg.version}
          {href === pkg.href && <a href="#api-notes">Usage and compatibility</a>}
          <a className="ml-auto" href={pkg.guide}>
            Read the guide →
          </a>
        </div>
        <ApiFilters
          key={href}
          groups={groups.filter((g) =>
            href === pkg.href ? g.packageName === pkg.name : g.href === href,
          )}
        />
        {href === pkg.href && (
          <div
            id="api-notes"
            className="mt-12 border-t border-rule pt-6 font-semibold text-ink-muted"
          >
            Usage and compatibility
          </div>
        )}
      </>
    )
  const detail = readDetail(href)
  const entry = groups.find((e) => e.importPath === detail?.importPath)
  if (!detail || !entry) notFound()
  return (
    <ApiSymbol detail={detail} entryHref={entry.href} version={pkg.version} guide={pkg.guide} />
  )
}
