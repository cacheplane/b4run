import Link from "next/link"
import { breadcrumbsFor } from "./nav"

interface Props {
  readonly href: string
}

export function DocsBreadcrumb({ href }: Props) {
  const crumbs = breadcrumbsFor(href)
  // The page's own crumb repeats the h1 below it, so narrow columns drop it.
  const dropsLast = crumbs.length > 2
  return (
    <nav aria-label="Breadcrumb" className="text-small text-ink-muted">
      <ol className="flex items-center gap-2 flex-wrap">
        {crumbs.map((c, i) => (
          <li
            key={c.href ?? c.label}
            className={`flex items-center gap-2 ${dropsLast && i === crumbs.length - 1 ? "max-lg:hidden" : ""}`}
          >
            {c.href ? (
              <Link
                href={c.href}
                className="inline-flex min-h-11 items-center lg:min-h-0 hover:text-ink transition-colors"
              >
                {c.label}
              </Link>
            ) : (
              <span
                className="text-ink-muted"
                {...(i === crumbs.length - 1 ? { "aria-current": "page" as const } : {})}
              >
                {c.label}
              </span>
            )}
            {i < crumbs.length - 1 && (
              <span
                aria-hidden
                className={dropsLast && i === crumbs.length - 2 ? "max-lg:hidden" : ""}
              >
                /
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  )
}
