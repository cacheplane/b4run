import Link from "next/link"
import { breadcrumbsFor, type DocsCrumb } from "./nav"

interface Props {
  readonly href: string
  readonly crumbs?: readonly DocsCrumb[]
}

/**
 * One line at every width. Below 1024px a deep trail drops the page's own name,
 * which the h1 below repeats; a phone shows only the two levels above it. A label
 * that still does not fit ends in an ellipsis.
 */
export function DocsBreadcrumb({ href, crumbs = breadcrumbsFor(href) }: Props) {
  const deep = crumbs.length > 2
  // The first level a phone shows.
  const first = deep ? Math.max(1, crumbs.length - 3) : 0
  const hiddenBelow = (i: number) => {
    if (i >= first) return ""
    // A tablet has room for three levels beside the page actions.
    return crumbs.length > 4 && i === 0 ? "max-lg:hidden" : "max-md:hidden"
  }
  return (
    <nav aria-label="Breadcrumb" className="min-w-0 text-small text-ink-muted">
      <ol className="flex items-center gap-2">
        {crumbs.map((c, i) => (
          <li
            key={c.href ?? c.label}
            className={`flex items-center gap-2 ${i < crumbs.length - 2 && !c.label.startsWith("@") ? "shrink-0" : "min-w-0"} ${deep && i === crumbs.length - 1 ? "max-lg:hidden" : ""} ${hiddenBelow(i)}`}
          >
            {i > 0 && (
              <span aria-hidden className={deep ? hiddenBelow(i - 1) : ""}>
                /
              </span>
            )}
            {c.href ? (
              <Link
                href={c.href}
                // The pseudo-element widens short names to a 44px target.
                className="relative inline-flex min-h-11 min-w-0 items-center rounded-control transition-colors after:absolute after:-inset-x-2.5 after:inset-y-0 hover:text-ink lg:min-h-0 lg:after:hidden"
              >
                <span className="truncate">{c.label}</span>
              </Link>
            ) : (
              <span
                className="truncate"
                {...(i === crumbs.length - 1 ? { "aria-current": "page" as const } : {})}
              >
                {c.label}
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  )
}
