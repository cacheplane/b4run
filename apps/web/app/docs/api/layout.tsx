import type { ReactNode } from "react"
import { ApiPageNav } from "../../components/docs/api/ApiPageNav"

/** Scopes styles/api-reference.css to the package index and package pages. */
export default function ApiReferenceLayout({ children }: { readonly children: ReactNode }) {
  return (
    <div data-api-reference>
      {children}
      <ApiPageNav />
    </div>
  )
}
