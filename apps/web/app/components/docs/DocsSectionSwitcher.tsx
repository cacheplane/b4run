import Link from "next/link"
import { DOCS_AREAS, docsArea } from "./doc-sections"

/** App | Framework: one pill track, the current audience raised on it. */
export function DocsSectionSwitcher({
  pathname,
  onNavigate,
}: {
  readonly pathname: string
  readonly onNavigate?: () => void
}) {
  const active = docsArea(pathname)
  return (
    <nav aria-label="Documentation audience" data-ui="segmented" className="mb-4">
      {DOCS_AREAS.map((area) => (
        <Link
          key={area.id}
          href={area.href}
          {...(onNavigate ? { onClick: onNavigate } : {})}
          {...(active === area.id ? { "aria-current": "true" as const } : {})}
        >
          {area.label}
        </Link>
      ))}
    </nav>
  )
}
