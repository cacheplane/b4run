"use client"
import { type KeyboardEvent, useEffect, useId, useLayoutEffect, useRef, useState } from "react"
import { Button } from "../../ui/Button"
import { hangFor, hangForHtml, withPathBreaks } from "../code-hang"
import demo from "../demo.module.css"
import { gsap, withMotion } from "../motion/gsap"
import {
  BASH_COMMAND,
  boardFor,
  type ConfigFileId,
  type Decision,
  describeBoard,
  GATES,
  gateBoards,
  gateScenarios,
  pausesFor,
  type ScenarioId,
  STATE_GLYPH,
  STATE_LABEL,
} from "./gate-scenarios"
import styles from "./gates.module.css"
import type { GatesData } from "./prepare"

/**
 * Where focus goes once React has committed a change: the new board's
 * Allow once, its Ask again, or the checked radio.
 */
type FocusTarget = "decision" | "again" | "radio" | null

interface Trace {
  readonly timeline: ReturnType<typeof gsap.timeline>
  readonly targets: readonly Element[]
}

/** Stops a running trace and drops the inline styles it left behind. */
function stopTrace(trace: { current: Trace | null }) {
  const running = trace.current
  trace.current = null
  if (!running) return
  running.timeline.kill()
  gsap.set(running.targets, { clearProps: "opacity,transform" })
}

const FILE_IDS: readonly ConfigFileId[] = ["route", "config"]

/**
 * The four-gate call tracer. Picking a call sets every label, attribute and
 * the announcement at once; the GSAP timeline only walks the eye across the
 * gates, and the next pick kills it. Every board and file stays mounted in one
 * cell, so the panel keeps one height; only the active ones are visible.
 */
export function GateTracer({ files, whyLines }: GatesData) {
  const name = useId()
  const rootRef = useRef<HTMLDivElement>(null)
  const callsRef = useRef<HTMLFieldSetElement>(null)
  const motionRef = useRef(false)
  const traceRef = useRef<Trace | null>(null)
  // Arrow keys move through a radio group and check as they go; they must not
  // pull focus out of the group. Only a click, or Space, moves focus on.
  const arrowRef = useRef(false)
  const [scenario, setScenario] = useState<ScenarioId>("read")
  const [decision, setDecision] = useState<Decision | null>(null)
  const [runs, setRuns] = useState(0)
  const [focusTarget, setFocusTarget] = useState<FocusTarget>(null)
  const [announcement, setAnnouncement] = useState("")
  const active = boardFor(scenario, decision)
  const file = gateScenarios.find((candidate) => candidate.id === scenario)?.file ?? "route"

  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    const stop = withMotion(root, {
      reduce: () => {
        motionRef.current = false
        stopTrace(traceRef)
        return undefined
      },
      full: () => {
        motionRef.current = true
        return () => {
          motionRef.current = false
        }
      },
    })
    return () => {
      stop()
      stopTrace(traceRef)
    }
  }, [])

  // Walk the new board's gates, 180ms each. The board is already final.
  useLayoutEffect(() => {
    if (runs === 0) return
    stopTrace(traceRef)
    if (!motionRef.current) return
    const board = rootRef.current?.querySelector(`[data-board="${active}"]`)
    if (!board) return
    const gates = [...board.querySelectorAll("[data-gate]")]
    const result = [...board.querySelectorAll("[data-result]")]
    const timeline = gsap.timeline()
    for (const gate of gates) {
      timeline.fromTo(
        gate,
        { opacity: 0.25, y: 6 },
        { opacity: 1, y: 0, duration: 0.18, ease: "power2.out" },
      )
    }
    timeline.fromTo(result, { opacity: 0 }, { opacity: 1, duration: 0.18 })
    const trace: Trace = { timeline, targets: [...gates, ...result] }
    timeline.eventCallback("onComplete", () => {
      if (traceRef.current === trace) stopTrace(traceRef)
    })
    traceRef.current = trace
  }, [runs, active])

  // Focus moves once React commits, when the target is no longer inert, and
  // before paint.
  useLayoutEffect(() => {
    if (focusTarget === null) return
    const selector =
      focusTarget === "decision"
        ? `[data-board="${active}"] [data-decision="once"]`
        : focusTarget === "again"
          ? `[data-board="${active}"] [data-action="again"]`
          : `input[type="radio"][value="${scenario}"]`
    rootRef.current?.querySelector<HTMLElement>(selector)?.focus()
    setFocusTarget(null)
  }, [focusTarget, active, scenario])

  function show(next: ScenarioId, answer: Decision | null, focus: FocusTarget) {
    const board = gateBoards.find((candidate) => candidate.id === boardFor(next, answer))
    setScenario(next)
    setDecision(answer)
    setRuns((count) => count + 1)
    setFocusTarget(focus)
    if (board) setAnnouncement(describeBoard(board))
  }

  function pick(next: ScenarioId) {
    const viaArrow = arrowRef.current
    arrowRef.current = false
    if (pausesFor(next) && !viaArrow) return show(next, null, "decision")
    // Clicking a label doesn't focus its radio in Safari or Firefox on macOS.
    // Focus can still be on a button or link in the board or caption this
    // pick makes inert, or WebKit has already moved it on mousedown to an
    // ancestor (the page's <main tabindex="-1">, or <body>). Give it to the
    // newly checked radio instead.
    const root = rootRef.current
    const focused = document.activeElement
    const stranded =
      root !== null &&
      (focused === null ||
        ((root.contains(focused) || focused.contains(root)) &&
          callsRef.current?.contains(focused) !== true))
    show(next, null, stranded ? "radio" : null)
  }

  function trackArrows(event: KeyboardEvent) {
    arrowRef.current = event.type === "keydown" && event.key.startsWith("Arrow")
  }

  return (
    <div ref={rootRef} className={styles.tracer}>
      <div className={`${demo.split} ${styles.split}`}>
        <div className={demo.side}>
          <fieldset
            ref={callsRef}
            className={styles.calls}
            onKeyDown={trackArrows}
            onKeyUp={trackArrows}
          >
            <legend className={styles.legend}>Pick a call the support agent makes</legend>
            <div className={demo.picker}>
              {gateScenarios.map((candidate) => (
                <label key={candidate.id} className={demo.option}>
                  <input
                    type="radio"
                    name={name}
                    value={candidate.id}
                    checked={candidate.id === scenario}
                    onChange={() => pick(candidate.id)}
                  />
                  <code>{candidate.call}</code>
                </label>
              ))}
            </div>
          </fieldset>
          <div className={demo.stage}>
            {gateBoards.map((board) => {
              const on = board.id === active
              const call = gateScenarios.find((candidate) => candidate.id === board.scenario)?.call
              return (
                <div
                  key={board.id}
                  className={styles.board}
                  data-board={board.id}
                  data-active={on}
                  aria-hidden={on ? undefined : true}
                  inert={on ? undefined : true}
                >
                  <ol className={styles.gates} aria-label={`The four checks for ${call}`}>
                    {board.steps.map((step, index) => (
                      <li
                        key={step.gate}
                        className={styles.gate}
                        data-gate={step.gate}
                        data-state={step.state}
                      >
                        <span className={styles.gateName}>{GATES[index]?.label}</span>
                        <span className={styles.gateState}>
                          <span aria-hidden="true">{STATE_GLYPH[step.state]}</span>{" "}
                          {STATE_LABEL[step.state]}
                        </span>
                        <span className={styles.gateNote}>{step.note}</span>
                      </li>
                    ))}
                  </ol>
                  <p className={styles.result} data-result="">
                    {board.result}
                  </p>
                  {pausesFor(board.scenario) && board.id === board.scenario && (
                    <div className={styles.actions}>
                      <Button
                        size="md"
                        data-decision="once"
                        onClick={() => show(board.scenario, "once", "again")}
                      >
                        Allow once
                      </Button>
                      <Button
                        variant="secondary"
                        size="md"
                        data-decision="deny"
                        onClick={() => show(board.scenario, "deny", "again")}
                      >
                        Deny
                      </Button>
                    </div>
                  )}
                  {pausesFor(board.scenario) && board.id !== board.scenario && (
                    <div className={styles.actions}>
                      <Button
                        variant="secondary"
                        size="md"
                        data-action="again"
                        onClick={() => show(board.scenario, null, "decision")}
                      >
                        Ask again
                      </Button>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>
        <div data-code-frame className={demo.dark}>
          <div className={demo.stage}>
            {FILE_IDS.map((id) => {
              const on = id === file
              return (
                <div
                  key={id}
                  className={styles.file}
                  data-file={id}
                  data-active={on}
                  aria-hidden={on ? undefined : true}
                  inert={on ? undefined : true}
                >
                  <p data-code-header className={demo.path}>
                    {files[id].path}
                  </p>
                  <pre className={`${demo.code} ${styles.code}`}>
                    <code>
                      {files[id].lines.map((html, index) => {
                        const lineKey = `${id}:${index}`
                        const why = on && whyLines[scenario].includes(index)
                        return (
                          <span key={lineKey} className={styles.line} data-why={why}>
                            <span className={styles.gutter} aria-hidden="true">
                              {why ? "›" : " "}
                            </span>
                            <span
                              data-hang={hangForHtml(html)}
                              // biome-ignore lint/security/noDangerouslySetInnerHtml: Only server-produced Shiki tokens; highlightCode escapes all source text.
                              dangerouslySetInnerHTML={{ __html: html }}
                            />
                          </span>
                        )
                      })}
                    </code>
                  </pre>
                  {id === "config" ? (
                    // The pill shortens the command; this is the whole of it.
                    <>
                      <p data-code-header className={demo.path}>
                        The command runBash gets
                      </p>
                      <pre className={demo.code}>
                        <code>
                          <span className={demo.line} data-hang={hangFor(BASH_COMMAND)}>
                            {withPathBreaks(BASH_COMMAND)}
                          </span>
                        </code>
                      </pre>
                    </>
                  ) : null}
                  <div className={demo.stage}>
                    {gateScenarios
                      .filter((candidate) => candidate.file === id)
                      .map((candidate) => {
                        const chosen = candidate.id === scenario
                        return (
                          <p
                            key={candidate.id}
                            className={styles.explain}
                            data-scenario={candidate.id}
                            data-active={chosen}
                            aria-hidden={chosen ? undefined : true}
                            inert={chosen ? undefined : true}
                          >
                            <span>{candidate.explain}</span>
                            <a data-ui="text-link" href={candidate.docsHref}>
                              {candidate.docsLabel}
                            </a>
                          </p>
                        )
                      })}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </div>
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>
    </div>
  )
}
