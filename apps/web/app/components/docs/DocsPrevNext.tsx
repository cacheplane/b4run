import Link from "next/link"
import { Icon } from "../ui/Icon"
import { siblingsFor } from "./nav"

interface Props {
  readonly href: string
}

/** Two cards, previous on the left and next on the right; stacked on phones. */
export function DocsPrevNext({ href }: Props) {
  const { prev, next } = siblingsFor(href)
  if (!prev && !next) return null

  return (
    <nav aria-label="Pagination" className="mt-16 grid grid-cols-1 gap-4 md:grid-cols-2">
      {prev ? (
        <Link href={prev.href} data-ui="card" data-pager-card="prev">
          <span data-pager-label>
            <Icon name="arrowLeft" />
            Previous
          </span>
          <strong>{prev.label}</strong>
        </Link>
      ) : null}
      {next ? (
        <Link href={next.href} data-ui="card" data-pager-card="next">
          <span data-pager-label>
            Next
            <Icon name="arrowRight" />
          </span>
          <strong>{next.label}</strong>
        </Link>
      ) : null}
    </nav>
  )
}
