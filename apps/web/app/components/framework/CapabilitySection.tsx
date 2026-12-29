import Image from "next/image"
import type { ReactNode } from "react"
import { SiteLink } from "../ui/SiteLink"
import { ClipFilm } from "./ClipFilm"
import type { Capability, Shot } from "./capabilities"
import { FileTree } from "./FileTree"
import styles from "./framework.module.css"
import { InlineCopy } from "./InlineCopy"
import { shotSize } from "./shots"

/** The app and the code in one place. Radios, so the choice works without JavaScript. */
function ShotOrCode({
  id,
  title,
  shot,
  first,
  code,
}: {
  readonly id: string
  readonly title: string
  readonly shot: Shot
  readonly first: "shot" | "code"
  readonly code: ReactNode
}) {
  const name = `${id}-view`
  const { natural, ...size } = shotSize(shot.file)
  return (
    <div className={styles.views}>
      <fieldset className={styles.viewPicker}>
        <legend className="sr-only">{`What to show for ${title.replace(/\.$/, "")}`}</legend>
        <label>
          <input type="radio" name={name} value="shot" defaultChecked={first === "shot"} />
          In Agent Workspace
        </label>
        <label>
          <input type="radio" name={name} value="code" defaultChecked={first === "code"} />
          Code
        </label>
      </fieldset>
      <div>
        <figure data-view="shot" style={{ maxWidth: natural }}>
          {/* A phone shows the window at a size you can read, and it scrolls sideways. */}
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: keyboard users scroll this named region */}
          <section className={styles.shot} aria-label={`${shot.caption} Screenshot`} tabIndex={0}>
            <Image
              src={`/media/framework/${shot.file}`}
              alt={shot.alt}
              {...size}
              sizes={`(max-width: 767px) 440px, ${natural}px`}
            />
          </section>
          <figcaption>{shot.caption}</figcaption>
        </figure>
        <div data-view="code">{code}</div>
      </div>
    </div>
  )
}

/**
 * One capability: what it is, then its proof: a film when it has one, then the
 * code, with a list of files or the app beside it.
 */
export function CapabilitySection({
  capability: { id, title, copy, film, shot, files, links },
  code,
  filmReady,
}: {
  readonly capability: Capability
  readonly code: ReactNode
  readonly filmReady: boolean
}) {
  const hasFilm = filmReady && film !== undefined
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
        {hasFilm ? <ClipFilm name={id} alt={film} /> : null}
        {files?.place === "above" ? <FileTree list={files.list} /> : null}
        {shot ? (
          // The film already shows the app, so the code leads under it.
          <ShotOrCode
            id={id}
            title={title}
            shot={shot}
            first={film === undefined ? "shot" : "code"}
            code={code}
          />
        ) : (
          code
        )}
        {files?.place === "below" ? <FileTree list={files.list} /> : null}
      </div>
    </article>
  )
}
