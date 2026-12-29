"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { Icon } from "../../ui/Icon"
import { API_REFERENCE_PARENT } from "../api-reference-pages"
import { apiSiblingsFor } from "./api-groups"

/** Previous and next package, ending at the index on either side. The generic
 *  docs pagination follows the reading journey, which these pages are not in. */
export function ApiPageNav() {
  const { prev, next } = apiSiblingsFor(usePathname().replace(/\/+$/, ""))
  if (!prev && !next) return null
  const before = prev ?? API_REFERENCE_PARENT
  const after = next ?? API_REFERENCE_PARENT
  return (
    <nav
      aria-label="API packages"
      data-api-page-nav
      className="mt-16 grid grid-cols-1 gap-4 md:grid-cols-2"
    >
      <Link href={before.href} data-ui="card" data-pager-card="prev">
        <span data-pager-label>
          <Icon name="arrowLeft" />
          {prev ? "Previous" : "Back to"}
        </span>
        <strong>{before.label}</strong>
      </Link>
      <Link href={after.href} data-ui="card" data-pager-card="next">
        <span data-pager-label>
          {next ? "Next" : "Back to"}
          <Icon name="arrowRight" />
        </span>
        <strong>{after.label}</strong>
      </Link>
    </nav>
  )
}
