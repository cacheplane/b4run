import Link from "next/link"
import { breadcrumbsFor } from "./nav"

interface Props {
  readonly href: string
}

/**
 * One line at every width. Below 1024px a deep trail keeps only its links: the
 * page's own name repeats the h1 below it, and a nav section has no page to
 * link to. A phone also drops "Docs" from a trail that is still long after that
 * (the API packages).
 */
export function DocsBreadcrumb({ href }: Props) {
  const crumbs = breadcrumbsFor(href)
  const deep = crumbs.length > 2
  const dropsRoot = crumbs.filter((c) => c.href).length > 2
  return (
    <nav aria-label="Breadcrumb" className="min-w-0 text-small text-ink-muted">
      <ol className="flex items-center gap-2 whitespace-nowrap">
        {crumbs.map((c, i) => (
          <li
            key={c.href ?? c.label}
            className={`flex items-center gap-2 ${deep && !c.href ? "max-lg:hidden" : ""} ${dropsRoot && i === 0 ? "max-md:hidden" : ""}`}
          >
            {i > 0 && (
              <span aria-hidden className={dropsRoot && i === 1 ? "max-md:hidden" : ""}>
                /
              </span>
            )}
            {c.href ? (
              <Link
                href={c.href}
                // The pseudo-element widens short names to a 44px target.
                className="relative inline-flex min-h-11 items-center rounded-control transition-colors after:absolute after:-inset-x-2.5 after:inset-y-0 hover:text-ink lg:min-h-0 lg:after:hidden"
              >
                {c.label}
              </Link>
            ) : (
              <span {...(i === crumbs.length - 1 ? { "aria-current": "page" as const } : {})}>
                {c.label}
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  )
}
