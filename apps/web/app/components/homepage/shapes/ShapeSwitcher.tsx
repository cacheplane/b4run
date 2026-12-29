"use client"
import { useId, useLayoutEffect, useRef, useState } from "react"
import { hangForHtml } from "../code-hang"
import { DemoSignal } from "../DemoSignal"
import demo from "../demo.module.css"
import { play } from "../motion/animate"
import { routeShapes, SHAPE_PATH, type ShapeId, TOOL_PATH } from "./route-shapes"
import styles from "./shapes.module.css"

const SIGNALS = routeShapes.map(({ id }) => ({
  id,
  subject: SHAPE_PATH,
  outcome: `is ${id === "agent" ? "an" : "a"} ${id} route.`,
}))

/** What the live region says after the visitor picks a shape. */
export function describeShape(id: ShapeId): string {
  const shape = routeShapes.find((candidate) => candidate.id === id)
  return `Showing ${SHAPE_PATH} as ${id === "agent" ? "an" : "a"} ${id}. ${shape?.strip ?? ""}`
}

/** One highlighted file under its name. */
function SourceFile({ path, lines }: { readonly path: string; readonly lines: readonly string[] }) {
  return (
    <>
      <p data-code-header className={demo.path}>
        {path}
      </p>
      <pre className={demo.code}>
        <code>
          {lines.map((html, index) => {
            const lineKey = `${path}:${index}`
            return (
              <span
                key={lineKey}
                className={demo.line}
                data-hang={hangForHtml(html)}
                // biome-ignore lint/security/noDangerouslySetInnerHtml: Only server-produced Shiki tokens; highlightCode escapes all source text.
                dangerouslySetInnerHTML={{ __html: html }}
              />
            )
          })}
        </code>
      </pre>
    </>
  )
}

/**
 * The route-shape switcher: one radio per shape, and the same hello route
 * written in that shape. The agent also shows the tool its prompt names. Every
 * variant stays mounted in one cell, so the panel keeps one height.
 */
export function ShapeSwitcher({
  code,
  tool,
}: {
  readonly code: Readonly<Record<ShapeId, readonly string[]>>
  /** The hello route's tools/greet.ts, highlighted. */
  readonly tool: readonly string[]
}) {
  const name = useId()
  const rootRef = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState<ShapeId>("agent")
  const [changes, setChanges] = useState(0)
  const [announcement, setAnnouncement] = useState("")

  // The state is already final when this runs; the fade only moves pixels, and
  // the next pick stops it.
  useLayoutEffect(() => {
    if (changes === 0) return
    return play([
      {
        targets: rootRef.current?.querySelectorAll(`[data-shape="${active}"]`) ?? [],
        from: { opacity: 0 },
        to: { opacity: 1 },
        duration: 200,
      },
    ])
  }, [changes, active])

  function choose(id: ShapeId) {
    setActive(id)
    setChanges((count) => count + 1)
    setAnnouncement(describeShape(id))
  }

  return (
    <div ref={rootRef} className={styles.switcher}>
      <div className={`${demo.split} ${styles.split}`}>
        <div className={`${demo.side} ${styles.side}`}>
          <fieldset className={demo.picker}>
            <legend className="sr-only">Route shape</legend>
            {routeShapes.map((shape) => (
              <label key={shape.id} className={demo.option}>
                <input
                  type="radio"
                  name={name}
                  value={shape.id}
                  checked={shape.id === active}
                  onChange={() => choose(shape.id)}
                />
                <span>{shape.id}</span>
              </label>
            ))}
          </fieldset>
          <div className={demo.stage}>
            {routeShapes.map((shape) => {
              const on = shape.id === active
              return (
                <div
                  key={shape.id}
                  className={styles.note}
                  data-shape={shape.id}
                  data-active={on}
                  aria-hidden={on ? undefined : true}
                  inert={on ? undefined : true}
                >
                  <code>{shape.export}</code>
                  <p>{shape.strip}</p>
                  <a data-ui="text-link" href={shape.docsHref}>
                    {shape.docsLabel}
                  </a>
                </div>
              )
            })}
          </div>
        </div>
        <div data-code-frame className={demo.dark}>
          <div className={demo.stage}>
            {routeShapes.map((shape) => {
              const on = shape.id === active
              return (
                <div
                  key={shape.id}
                  className={styles.files}
                  data-shape={shape.id}
                  data-active={on}
                  aria-hidden={on ? undefined : true}
                  inert={on ? undefined : true}
                >
                  <SourceFile path={SHAPE_PATH} lines={code[shape.id]} />
                  {shape.id === "agent" ? <SourceFile path={TOOL_PATH} lines={tool} /> : null}
                </div>
              )
            })}
          </div>
        </div>
      </div>
      <DemoSignal signals={SIGNALS} active={active} />
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>
    </div>
  )
}
