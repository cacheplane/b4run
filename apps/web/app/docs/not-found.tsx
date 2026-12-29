import type { Metadata } from "next"
import { RelatedCards } from "../components/docs/RelatedCards"

export const metadata: Metadata = {
  title: "Page not found",
  robots: { index: false },
}

export default function DocsNotFound() {
  return (
    <div data-docs-not-found className="prose-b4">
      <h1>We couldn't find that page.</h1>
      <p>It may have moved when the docs were reorganized. Search the docs, or start here.</p>
      <RelatedCards
        items={[
          {
            href: "/docs/app",
            title: "Use the app",
            subtitle: "Guides for Agent Workspace on your Mac.",
          },
          {
            href: "/docs/getting-started",
            title: "Getting Started",
            subtitle: "Build your first agent with the framework.",
          },
        ]}
      />
    </div>
  )
}
