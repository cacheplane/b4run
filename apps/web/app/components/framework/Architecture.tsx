import type { ReactNode } from "react"
import { Icon } from "../ui/Icon"
import styles from "./framework.module.css"

interface Layer {
  readonly title: string
  readonly copy: string
  /** Drawn on the home page's 128 by 88 grid, in its strokes. */
  readonly art: ReactNode
  readonly own?: true
}

const layers: readonly Layer[] = [
  {
    title: "Your clients",
    copy: "A web app, CopilotKit, Agent Workspace or curl.",
    art: (
      <>
        <rect x="8" y="12" width="84" height="60" rx="8" />
        <path d="M8 28h84" />
        <path d="M20 40h30M20 50h22" data-soft="" />
        <rect x="80" y="26" width="38" height="58" rx="8" />
        <path d="M90 40h18M90 50h12" data-soft="" />
        <rect x="88" y="62" width="22" height="10" rx="5" data-fill="" />
      </>
    ),
  },
  {
    title: "Agent Protocol and AG-UI",
    copy: "Threads and runs for any client. Live events for a chat in the browser.",
    art: (
      <>
        <rect x="8" y="16" width="26" height="56" rx="8" />
        <rect x="94" y="16" width="26" height="56" rx="8" />
        <path d="M42 34h42M78 28l6 6-6 6M86 56H44M50 50l-6 6 6 6" />
        <circle cx="21" cy="44" r="4" data-fill="" />
        <circle cx="107" cy="44" r="4" data-fill="" />
      </>
    ),
  },
  {
    title: "B4",
    copy: "Routes, tools, approvals, sandbox, memory and storage.",
    own: true,
    art: (
      <>
        <path d="M14 24a8 8 0 0 1 8-8h22l10 10h52a8 8 0 0 1 8 8v36a8 8 0 0 1-8 8H22a8 8 0 0 1-8-8Z" />
        <path d="M46 42h34M46 53h46M46 64h26" data-soft="" />
        <circle cx="33" cy="42" r="4" data-fill="" />
        <circle cx="33" cy="53" r="4" data-fill="" />
        <circle cx="33" cy="64" r="4" data-fill="" />
      </>
    ),
  },
  {
    title: "LangGraph.js and the model",
    copy: "The graph runs here, on the model you choose.",
    art: (
      <>
        <path d="M36 44 56 24M36 44l20 20M72 22l20 18M72 66l20-18" />
        <circle cx="28" cy="44" r="12" />
        <circle cx="64" cy="18" r="12" />
        <circle cx="64" cy="70" r="12" />
        <circle cx="100" cy="44" r="12" />
        <circle cx="100" cy="44" r="5" data-fill="" />
      </>
    ),
  },
]

export function Architecture() {
  return (
    <section data-ui="section" aria-labelledby="architecture-title">
      <div data-ui="container">
        <div data-ui="section-heading">
          <h2 id="architecture-title">Where it sits.</h2>
          <p>LangGraph.js runs the graph. B4 adds the conventions around it.</p>
        </div>
        <ol className={styles.layers}>
          {layers.map(({ title, copy, art, own }, index) => (
            <li key={title} {...(own ? { "data-own": "" } : {})}>
              {index > 0 ? (
                <span className={styles.arrow} aria-hidden="true">
                  <Icon name="arrowRight" />
                </span>
              ) : null}
              <svg viewBox="0 0 128 88" aria-hidden="true">
                {art}
              </svg>
              <h3>{title}</h3>
              <p>{copy}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  )
}
