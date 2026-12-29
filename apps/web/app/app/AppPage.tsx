import type { ReactNode } from "react"
import { TextPage } from "../components/TextPage"

/** The site's reading column for the Agent Workspace pages. */
export function AppPage({ children }: { readonly children: ReactNode }) {
  return (
    <TextPage>
      <article className="prose-b4">{children}</article>
    </TextPage>
  )
}

/** Marks a page whose copy the owner has not written or reviewed yet. */
export function DraftBanner() {
  return (
    <div className="mb-8">
      <p role="note" data-draft-banner data-callout-type="warn" className="text-warn">
        <strong>Draft: not yet reviewed</strong>
      </p>
    </div>
  )
}
