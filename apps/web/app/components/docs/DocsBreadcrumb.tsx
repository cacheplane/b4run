import Link from "next/link"
import { breadcrumbsFor, type DocsCrumb } from "./nav"

interface Props {
  readonly href: string
  readonly crumbs?: readonly DocsCrumb[]
}

/** Keep the current page in the accessible trail without repeating the title visually. */
export function DocsBreadcrumb({ href, crumbs }: Props) {
  const trail = crumbs ?? breadcrumbsFor(href)
  const visibleCount = trail.length > 2 ? trail.length - 1 : trail.length
  const hiddenBelow = (i: number) => {
    if (i < visibleCount - 3) return "max-lg:hidden"
    if (i < visibleCount - 2) return "max-md:hidden"
    return ""
  }
  return (
    <nav aria-label="Breadcrumb" className="min-w-0 text-small text-ink-muted">
      <ol className="flex items-center gap-2">
        {trail.map((c, i) => (
          <li
            key={c.href ?? c.label}
            className={
              i === visibleCount
                ? "sr-only"
                : `flex items-center gap-2 ${i < visibleCount - 1 && !c.label.startsWith("@") ? "shrink-0" : "min-w-0"} ${hiddenBelow(i)}`
            }
          >
            {i > 0 && (
              <span aria-hidden className={hiddenBelow(i - 1)}>
                ›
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
                {...(i === trail.length - 1 ? { "aria-current": "page" as const } : {})}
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
