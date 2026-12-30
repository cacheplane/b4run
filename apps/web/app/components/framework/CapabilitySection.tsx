import Image from "next/image"
import type { ReactNode } from "react"
import { SiteLink } from "../ui/SiteLink"
import { ClipFilm } from "./ClipFilm"
import type { Capability, Shot } from "./capabilities"
import { FileTree } from "./FileTree"
import styles from "./framework.module.css"
import { InlineCopy } from "./InlineCopy"
import { shotSize } from "./shots"

interface View {
  readonly id: "film" | "code" | "shot"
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

function AppCapture({ shot }: { readonly shot: Shot }) {
  const { natural, ...size } = shotSize(shot.file)
  return (
    <figure style={{ maxWidth: natural }}>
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
  )
}

/** One capability: what it is, then its proof, as a film, the code or the app. */
export function CapabilitySection({
  capability: { id, title, copy, film, shot, files, links },
  code,
  filmReady,
}: {
  readonly capability: Capability
  readonly code: ReactNode
  readonly filmReady: boolean
}) {
  const tree = files ? <FileTree list={files.list} /> : null
  const views: View[] = [
    ...(filmReady
      ? [{ id: "film" as const, label: "Film", content: <ClipFilm name={id} alt={film} /> }]
      : []),
    {
      id: "code",
      label: "Code",
      content: (
        <div className={styles.codeView}>
          {files?.place === "above" ? tree : null}
          {code}
          {files?.place === "below" ? tree : null}
        </div>
      ),
    },
    ...(shot
      ? [
          {
            id: "shot" as const,
            // "In" gives way on the narrowest phones, and is still read.
            label: (
              <>
                <span className={styles.viewIn}>In </span>Agent Workspace
              </>
            ),
            content: <AppCapture shot={shot} />,
          },
        ]
      : []),
  ]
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
        <Views id={id} title={title} views={views} />
      </div>
    </article>
  )
}
