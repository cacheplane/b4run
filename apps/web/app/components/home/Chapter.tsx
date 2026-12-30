import type { ReactNode } from "react"
import type { CtaId } from "../../lib/analytics/events"
import { SiteLink } from "../ui/SiteLink"
import styles from "./home.module.css"

/** One of the chapters under the hero: a heading, a lead and what follows them. */
export function Chapter({
  id,
  title,
  lead,
  note,
  children,
}: {
  readonly id: string
  readonly title: string
  readonly lead: string
  readonly note?: ReactNode
  readonly children: ReactNode
}) {
  return (
    <section data-ui="section" aria-labelledby={`${id}-title`}>
      <div data-ui="container">
        <div
          data-ui="section-heading"
          data-align="center"
          className={`${styles.centred} ${styles.intro}`}
        >
          <h2 id={`${id}-title`}>{title}</h2>
          <p>{lead}</p>
          {note ? <p className={styles.note}>{note}</p> : null}
        </div>
        {children}
      </div>
    </section>
  )
}

/** The cards of a chapter: words and a picture, which change sides from one to the next. */
export function ChapterCards({ children }: { readonly children: ReactNode }) {
  return <div className={styles.capabilities}>{children}</div>
}

interface CardLink {
  readonly href: string
  readonly label: string
  readonly ctaId?: CtaId
}

/** Without a picture, the words have the card. */
export function ChapterCard({
  id,
  title,
  lead,
  copy,
  detail,
  link = [],
  children,
}: {
  readonly id: string
  readonly title: string
  readonly lead?: string
  readonly copy: ReactNode
  /** A second paragraph. */
  readonly detail?: ReactNode
  readonly link?: CardLink | readonly CardLink[]
  readonly children: ReactNode
}) {
  return (
    <article className={styles.capability} aria-labelledby={id}>
      <div className={styles.capabilityCopy}>
        <h3 id={id}>{title}</h3>
        <p>
          {lead ? <strong>{lead}</strong> : null}
          {copy}
        </p>
        {detail ? <p>{detail}</p> : null}
        {[link].flat().map(({ href, label, ctaId }) => (
          <SiteLink
            key={href}
            href={href}
            data-ui="text-link"
            {...(ctaId ? { "data-cta-id": ctaId } : {})}
          >
            {label}
          </SiteLink>
        ))}
      </div>
      {children}
    </article>
  )
}
