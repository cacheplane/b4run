import Image from "next/image"
import type { ReactNode } from "react"
import type { CtaId } from "../../lib/analytics/events"
import { SiteLink } from "../ui/SiteLink"
import styles from "./framework.module.css"
import { InlineCopy } from "./InlineCopy"
import type { ShotSize } from "./shots"

export interface View {
  readonly id: "film" | "code" | "shot" | "demo"
  readonly label: ReactNode
  readonly content: ReactNode
}

/**
 * One place for the proof, with a choice of what fills it. Radios, so the choice
 * works without JavaScript. A view that is not chosen is `display: none`: its film
 * never nears the viewport, so it neither loads nor plays, and lazy images wait too.
 */
function Views({
  id,
  title,
  views,
}: {
  readonly id: string
  readonly title: string
  readonly views: readonly View[]
}) {
  if (views.length === 1) return views[0]?.content
  return (
    <div className={styles.views}>
      <fieldset className={styles.viewPicker}>
        <legend className="sr-only">{`What to show for ${title.replace(/\.$/, "")}`}</legend>
        {views.map((view, index) => (
          <label key={view.id}>
            <input type="radio" name={`${id}-view`} value={view.id} defaultChecked={index === 0} />
            <span>{view.label}</span>
          </label>
        ))}
      </fieldset>
      {views.map((view) => (
        <div key={view.id} data-view={view.id}>
          {view.content}
        </div>
      ))}
    </div>
  )
}

/** A real capture of Agent Workspace, never wider than the window it shows. */
export function AppCapture({
  src,
  alt,
  caption,
  size: { natural, ...size },
}: {
  readonly src: string
  readonly alt: string
  readonly caption: string
  readonly size: ShotSize
}) {
  return (
    <figure style={{ maxWidth: natural }}>
      {/* A phone shows the window at a size you can read, and it scrolls sideways. */}
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: keyboard users scroll this named region */}
      <section className={styles.shot} aria-label={`${caption} Screenshot`} tabIndex={0}>
        <Image src={src} alt={alt} {...size} sizes={`(max-width: 767px) 440px, ${natural}px`} />
      </section>
      <figcaption>{caption}</figcaption>
    </figure>
  )
}

/** One capability: what it is, then its proof. With nothing to show, the copy has the card. */
export function CapabilityCard({
  id,
  title,
  copy,
  links,
  views,
}: {
  readonly id: string
  readonly title: string
  /** `x` is code. */
  readonly copy: string
  readonly links: readonly {
    readonly label: string
    readonly href: string
    readonly ctaId: CtaId
  }[]
  readonly views: readonly View[]
}) {
  return (
    <article data-ui="panel" className={styles.capability} aria-labelledby={`capability-${id}`}>
      <div className={styles.capabilityCopy}>
        <h3 id={`capability-${id}`}>{title}</h3>
        <p>
          <InlineCopy text={copy} />
        </p>
        <ul>
          {links.map(({ label, href, ctaId }) => (
            <li key={href}>
              <SiteLink href={href} data-ui="text-link" data-cta-id={ctaId}>
                {label}
              </SiteLink>
            </li>
          ))}
        </ul>
      </div>
      {views.length > 0 ? (
        <div className={styles.media}>
          <Views id={id} title={title} views={views} />
        </div>
      ) : null}
    </article>
  )
}
