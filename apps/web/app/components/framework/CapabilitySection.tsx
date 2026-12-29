import Image from "next/image"
import type { ReactNode } from "react"
import { SiteLink } from "../ui/SiteLink"
import { ClipFilm } from "./ClipFilm"
import type { Capability, Shot } from "./capabilities"
import styles from "./framework.module.css"
import { InlineCopy } from "./InlineCopy"

const SHOT_SIZE = { width: 2080, height: 1320 } as const

/** The app and the code in one place. Radios, so the choice works without JavaScript. */
function ShotOrCode({
  id,
  title,
  shot,
  code,
}: {
  readonly id: string
  readonly title: string
  readonly shot: Shot
  readonly code: ReactNode
}) {
  const name = `${id}-view`
  return (
    <div className={styles.views}>
      <fieldset className={styles.viewPicker}>
        <legend className="sr-only">{`What to show for ${title.replace(/\.$/, "")}`}</legend>
        <label>
          <input type="radio" name={name} value="shot" defaultChecked />
          In Agent Workspace
        </label>
        <label>
          <input type="radio" name={name} value="code" />
          Code
        </label>
      </fieldset>
      <div className={styles.viewPanes}>
        <figure data-view="shot">
          <Image
            src={`/media/framework/${shot.file}`}
            alt={shot.alt}
            {...SHOT_SIZE}
            sizes="(min-width: 1180px) 618px, (min-width: 1024px) 54vw, 92vw"
          />
          <figcaption>{shot.caption}</figcaption>
        </figure>
        <div data-view="code">{code}</div>
      </div>
    </div>
  )
}

/**
 * One capability: what it is, then its proof. The film leads when it exists;
 * until then the code, or the app, takes the film's place at full width.
 */
export function CapabilitySection({
  capability: { id, title, copy, film, shot, links },
  code,
  filmReady,
}: {
  readonly capability: Capability
  readonly code: ReactNode
  readonly filmReady: boolean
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
      <div className={styles.media}>
        {filmReady && film ? <ClipFilm name={id} alt={film} /> : null}
        {/* On a phone the proof waits behind this: code is cut off there, and the
            app too small to read. A checkbox, so it opens without JavaScript. */}
        <label className={styles.reveal}>
          <input type="checkbox" />
          {shot ? "Code and screenshot" : "Code"}
          <span className="sr-only">{` for ${title.replace(/\.$/, "")}`}</span>
        </label>
        <div className={styles.proofPane}>
          {shot ? <ShotOrCode id={id} title={title} shot={shot} code={code} /> : code}
        </div>
      </div>
    </article>
  )
}
