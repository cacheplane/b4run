import Link from "next/link"
import type { ReactNode } from "react"
import { API_GROUPS, GENERATED_ROUTES_ENTRY } from "./api-groups"
import { hrefOf, linesOf, type TableParts, textOf } from "./table-parts"

export const CATALOG_COLUMNS =
  "Package|Purpose|Audience|Stability|Surfaces|Artifact boundaries|README|Reference|Guide"

interface CatalogRow {
  readonly name: string
  /** The cell itself: it carries the anchor for packages without their own page. */
  readonly label: ReactNode
  readonly purpose: ReactNode
  readonly audience: string
  readonly stability: string
  readonly surfaces: readonly ReactNode[]
  readonly boundaries: readonly ReactNode[]
  readonly readme: string | undefined
  readonly reference: string | undefined
  readonly guide: string | undefined
}

function toRow(cells: readonly ReactNode[]): CatalogRow {
  return {
    name: textOf(cells[0]).trim(),
    label: cells[0],
    purpose: cells[1],
    audience: textOf(cells[2]).trim(),
    stability: textOf(cells[3]).trim(),
    surfaces: linesOf(cells[4]),
    boundaries: linesOf(cells[5]),
    readme: hrefOf(cells[6]),
    reference: hrefOf(cells[7]),
    guide: hrefOf(cells[8]),
  }
}

/** The package table on `/docs/api`, grouped into linked rows. */
export function ApiCatalog({ rows }: Pick<TableParts, "rows">) {
  const byName = new Map(rows.map(toRow).map((row) => [row.name, row]))
  return (
    <div data-api-catalog>
      {API_GROUPS.map(({ id, label, names }) => (
        <section key={id} aria-labelledby={id}>
          <h3 id={id}>{label}</h3>
          {/* biome-ignore lint/a11y/noRedundantRoles: opts out of the prose list style; Safari drops unstyled list semantics */}
          <ul role="list">
            {names.map((name) => {
              const row = byName.get(name)
              if (row) return <PackageRow key={name} row={row} />
              return name === GENERATED_ROUTES_ENTRY.name ? <GeneratedRow key={name} /> : null
            })}
          </ul>
        </section>
      ))}
    </div>
  )
}

function GeneratedRow() {
  return (
    <li data-api-package>
      <div data-api-package-main>
        <Link href={GENERATED_ROUTES_ENTRY.href} data-ui="api-package-link">
          <code>{GENERATED_ROUTES_ENTRY.name}</code>
        </Link>
        <p>{GENERATED_ROUTES_ENTRY.purpose}</p>
      </div>
    </li>
  )
}

function PackageRow({ row }: { readonly row: CatalogRow }) {
  // A package without a focused page has its "reference" here, on this row.
  const page = row.reference?.startsWith("/docs/api/") ? row.reference : undefined
  const count = row.surfaces.length
  return (
    <li data-api-package>
      <div data-api-package-main>
        {page ? (
          <Link href={page} data-ui="api-package-link">
            {row.label}
          </Link>
        ) : (
          <span data-api-package-name>{row.label}</span>
        )}
        <p>{row.purpose}</p>
      </div>
      <details>
        <summary>
          {count === 1 ? "1 surface" : `${count} surfaces`}
          <span className="sr-only"> of {row.name}</span>
        </summary>
        <dl>
          {row.surfaces.map((surface, index) => (
            <div key={textOf(surface)}>
              <dt>{surface}</dt>
              <dd>{row.boundaries[index]}</dd>
            </div>
          ))}
        </dl>
        <p data-api-package-meta>
          <span>
            Audience: {row.audience}. Stability: {row.stability}.
          </span>
          {row.guide ? <Link href={row.guide}>Guide</Link> : null}
          {row.readme ? <a href={row.readme}>README</a> : null}
        </p>
      </details>
    </li>
  )
}
