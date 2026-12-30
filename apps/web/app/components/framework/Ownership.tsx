import type { ReactNode } from "react"
import { REPOSITORY_URL } from "../site-links"
import { Button } from "../ui/Button"
import { SiteLink } from "../ui/SiteLink"
import styles from "./framework.module.css"
import { NPM_URL } from "./Hero"

const points = [
  { title: "MIT licensed.", copy: "Every package. Read it, change it and ship it." },
  {
    title: "Not a hosted platform.",
    copy: "You run what it builds, on your own infrastructure or a host you pick.",
  },
  {
    title: "Your code.",
    copy: "Your agent is TypeScript in your repository, reviewed like the rest of it.",
  },
] as const

/** What belongs to the reader: a heading and its links (`children`), then the points. */
export function OwnershipPanel({
  title,
  lead,
  points,
  children,
}: {
  readonly title: string
  readonly lead: string
  readonly points: readonly { readonly title: string; readonly copy: string }[]
  readonly children: ReactNode
}) {
  return (
    <section data-ui="section" aria-labelledby="ownership-title">
      <div data-ui="container">
        <div data-ui="panel" className={styles.split}>
          <div data-ui="section-heading">
            <h2 id="ownership-title">{title}</h2>
            <p>{lead}</p>
            <div className={styles.actions}>{children}</div>
          </div>
          <ul data-ui="rows" className={styles.points}>
            {points.map((point) => (
              <li key={point.title}>
                <h3>{point.title}</h3>
                <p>{point.copy}</p>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  )
}

export function Ownership() {
  return (
    <OwnershipPanel
      title="Read all of it."
      lead="The source is on GitHub, and the packages are on npm."
      points={points}
    >
      {/* A plain anchor: Button draws the pill, and ui.css the off-site arrow. */}
      <Button
        href={REPOSITORY_URL}
        variant="secondary"
        target="_blank"
        rel="noopener noreferrer"
        data-cta-id="framework_source_github"
      >
        Read it on GitHub
        <span className="sr-only"> (opens in a new tab)</span>
      </Button>
      <SiteLink href={NPM_URL} data-ui="text-link" data-cta-id="framework_source_npm">
        npm
      </SiteLink>
    </OwnershipPanel>
  )
}
