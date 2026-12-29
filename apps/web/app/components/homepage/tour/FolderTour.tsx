import { CodePanel } from "../CodePanel"
import { SchemaPlayground } from "../playground/SchemaPlayground"
import type { FolderTourData } from "./prepare"
import { TourClient } from "./TourClient"
import styles from "./tour.module.css"
import { type TourStop, type TourTab, tourStops } from "./tour-stops"

const tabs: readonly TourTab[] = tourStops.map(({ id, file, state }) => ({
  id,
  file,
  state,
}))

/** Where the file came from, beside its name in the code header. */
const badge = (state: TourStop["state"]) => (
  <span className={styles.badge} data-state={state}>
    {state === "added" ? "+ added" : "scaffolded"}
  </span>
)

/**
 * "Your first agent": the scaffolded hello agent, one file per stop. Every stop
 * renders here in full, stacked, so the page reads the same without
 * JavaScript; TourClient adds the chip bar's marker, the pinned tree and the
 * motion.
 */
export function FolderTour({ code, variants }: FolderTourData) {
  return (
    <section id="first-agent" data-ui="section" aria-labelledby="first-agent-title">
      <div data-ui="container">
        <TourClient
          stops={tabs}
          heading={
            <div data-ui="section-heading">
              <h2 id="first-agent-title">An agent is a folder.</h2>
              <p>
                Every file in src/app/hello/ is a feature. The scaffold starts you with three. Add a
                file and the agent gets the tools that come with it.
              </p>
            </div>
          }
        >
          {tourStops.map((stop, index) => (
            <article
              key={stop.id}
              id={`tour-${stop.id}`}
              data-stop={index}
              className={styles.card}
              aria-labelledby={`tour-title-${stop.id}`}
              tabIndex={-1}
            >
              <div className={styles.cardCopy}>
                <h3 id={`tour-title-${stop.id}`} className="text-h3">
                  {stop.title}
                </h3>
                <p>{stop.copy}</p>
                <a data-ui="text-link" href={stop.docsHref}>
                  {stop.docsLabel}
                </a>
              </div>
              <div className={styles.cardPanel}>
                {stop.id === "greet" ? (
                  <SchemaPlayground variants={variants} badge={badge(stop.state)} />
                ) : (
                  <CodePanel code={code[stop.id]} badge={badge(stop.state)} />
                )}
              </div>
            </article>
          ))}
        </TourClient>
      </div>
    </section>
  )
}
