"use client"
import { type MouseEvent, useLayoutEffect, useRef, useState } from "react"
import { Button } from "../../ui/Button"
import { Icon } from "../../ui/Icon"
import { hangFor, keepContinuation, keepFlags, withPathBreaks } from "../code-hang"
import { DemoSignal } from "../DemoSignal"
import demo from "../demo.module.css"
import { play, type StopMotion } from "../motion/animate"
import styles from "./ship.module.css"
import { describeReplay, REPLAY_LABEL, type ReplayId, replaySummary, testReplay } from "./ship-data"

const SIGNALS = testReplay.runs.map((run) => ({
  id: run.id,
  subject: REPLAY_LABEL[run.id],
  outcome: replaySummary(run),
}))

/**
 * Safari doesn't focus a clicked button: WebKit moves focus on mousedown to
 * the nearest focusable ancestor (<main tabindex="-1"> or <body>). Put it on
 * the button, so the next Tab continues from here.
 */
function keepFocus(event: MouseEvent<HTMLButtonElement>) {
  const button = event.currentTarget
  const focused = document.activeElement
  if (focused === null || (focused !== button && focused.contains(button))) button.focus()
}

/**
 * The scaffold's recorded `npm test` and `b4 eval`. Every line is in the page
 * from the start, so the terminal is its final height and a screen reader can
 * read the whole log. Replaying sets the announcement at once and only fades
 * the lines in, the `$ command` line first, 80ms apart; Skip, the next replay, or
 * reduced motion shows them all at once.
 */
export function TestReplay() {
  const rootRef = useRef<HTMLDivElement>(null)
  /** Shows every line at once. */
  const stopRef = useRef<StopMotion>(() => undefined)
  const [replaying, setReplaying] = useState<ReplayId | null>(null)
  const [replays, setReplays] = useState(0)
  const [announcement, setAnnouncement] = useState("")

  // The log is already complete when this runs; the stream only moves pixels,
  // and the next action stops it.
  useLayoutEffect(() => {
    if (replays === 0 || replaying === null) return
    const lines = rootRef.current?.querySelectorAll(`[data-run="${replaying}"] [data-replay-line]`)
    const stop = play(
      [...(lines ?? [])].map((line, index) => ({
        targets: [line],
        from: { opacity: 0 },
        to: { opacity: 1 },
        duration: 10,
        delay: index * 80,
      })),
    )
    stopRef.current = stop
    return stop
  }, [replays, replaying])

  function replay(id: ReplayId) {
    const run = testReplay.runs.find((candidate) => candidate.id === id)
    if (!run) return
    setReplaying(id)
    setReplays((count) => count + 1)
    setAnnouncement((current) =>
      current === describeReplay(run, false)
        ? describeReplay(run, true)
        : describeReplay(run, false),
    )
  }

  return (
    <div ref={rootRef} className={styles.island}>
      <div className={styles.controls}>
        {testReplay.runs.map((run) => (
          <Button
            key={run.id}
            variant="secondary"
            size="md"
            data-replay={run.id}
            onClick={(event) => {
              keepFocus(event)
              replay(run.id)
            }}
          >
            <Icon name="play" />
            Replay {REPLAY_LABEL[run.id]}
          </Button>
        ))}
        <Button
          variant="ghost"
          size="md"
          data-action="skip"
          onClick={(event) => {
            keepFocus(event)
            stopRef.current()
          }}
        >
          Skip
        </Button>
      </div>
      <div data-code-frame className={`${demo.dark} ${styles.dark}`}>
        <p data-code-header className={demo.path}>
          {testReplay.app}
        </p>
        <pre
          className={`${demo.code} ${styles.log}`}
          role="log"
          aria-live="off"
          aria-label={`Recorded output in ${testReplay.app}`}
        >
          <code>
            {testReplay.runs.map((run) => (
              <span key={run.id} className={styles.run} data-run={run.id}>
                <span className={`${demo.line} ${styles.prompted}`} data-replay-line="">
                  <span className={styles.prompt} aria-hidden="true">
                    ${" "}
                  </span>
                  <span data-hang={hangFor(run.command)}>
                    {withPathBreaks(keepContinuation(run.command))}
                  </span>
                </span>
                {run.lines.map((line, index) => {
                  const lineKey = `${run.id}:${index}`
                  return (
                    <span
                      key={lineKey}
                      className={demo.line}
                      data-replay-line=""
                      data-hang={hangFor(line)}
                    >
                      {keepFlags(line || " ")}
                    </span>
                  )
                })}
              </span>
            ))}
          </code>
        </pre>
        <div className={styles.note}>
          <DemoSignal signals={SIGNALS} active={replaying ?? "test"} />
          <p className={styles.noteRow}>
            <span>Both runs answer from a scripted reply in the scaffold.</span>
            <a data-ui="text-link" href="/docs/testing-agents#fixture-script">
              script() fixtures
            </a>
          </p>
        </div>
      </div>
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>
    </div>
  )
}
