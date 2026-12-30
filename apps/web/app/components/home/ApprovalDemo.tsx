"use client"
import { type ReactNode, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react"
import { play } from "../homepage/motion/animate"
import { Button } from "../ui/Button"
import { APPROVAL, ApprovalCard, CountTiles, ThreadRow } from "./app-parts"
import ui from "./app-ui.module.css"
import { DemoFoot } from "./DemoFoot"
import v from "./visuals.module.css"

type State = "asking" | "allowed" | "denied" | "hidden"

/* What b4app does with each answer. Allow once and Deny both end the wait: the
   card leaves and the thread goes back to working, since a denial is told to the
   agent, which carries on. Hide puts the card away and answers nothing. */
/** Read out after a press, for a visitor who cannot see the card go. */
const STATUS: Record<State, string> = {
  asking: "",
  allowed: "Allowed once. The agent runs the command.",
  denied: "Denied. The agent is told and carries on.",
  hidden: "Card hidden. The thread still needs you.",
}

const LAYERS = ["asking", "working", "hidden"] as const
type Layer = (typeof LAYERS)[number]
const layerOf = (state: State): Layer =>
  state === "allowed" || state === "denied" ? "working" : state

/** The threads under the tiles: what needs you, failed or finished, what is working, the rest. */
function Rows({ layer }: { readonly layer: Layer }) {
  return (
    <div className={v.rows}>
      <span className={v.group}>
        {layer === "hidden" ? <ThreadRow title={APPROVAL.thread} state="approve" /> : null}
        <ThreadRow title="Hub retention question" state="finished" />
      </span>
      <span className={v.group}>
        {layer === "working" ? <ThreadRow title={APPROVAL.thread} state="working" /> : null}
        <ThreadRow title="Release checklist" state="working" selected />
        <ThreadRow title="Pricing page research" state="working" />
      </span>
      {layer === "asking" ? null : (
        <span className={`${v.group} ${v.below}`} data-below="">
          <ThreadRow title="Flaky test triage" />
          <ThreadRow title="Landing copy pass" />
        </span>
      )}
    </div>
  )
}

function Answer({
  id,
  tone,
  quiet,
  ready,
  onPress,
  children,
}: {
  readonly id: string
  readonly tone?: "ink"
  readonly quiet?: boolean
  readonly ready: boolean
  readonly onPress: () => void
  readonly children: ReactNode
}) {
  return (
    <button
      type="button"
      className={`${ui.pill} ${v.answer}`}
      data-answer={id}
      disabled={!ready}
      onClick={onPress}
      {...(tone ? { "data-tone": tone } : {})}
      {...(quiet ? { "data-quiet": "" } : {})}
    >
      {children}
    </button>
  )
}

const never = () => () => undefined

/**
 * The sidebar with a request that can be answered. Every state is in the page and
 * shares one cell, so nothing below moves; a press shows the next state at once,
 * and the motion only carries the eye from one to the other.
 *
 * The buttons are disabled in the server's HTML, where nothing would answer.
 */
export function ApprovalDemo() {
  const rootRef = useRef<HTMLDivElement>(null)
  const ready = useSyncExternalStore(
    never,
    () => true,
    () => false,
  )
  const [state, setState] = useState<State>("asking")
  // The layer the last press left; null until there has been one.
  const [from, setFrom] = useState<Layer | null>(null)
  const layer = layerOf(state)

  function show(next: State) {
    setFrom(layer)
    setState(next)
  }

  // The pressed button is gone, so focus goes to the one that undoes it, or back.
  useLayoutEffect(() => {
    if (from === null) return
    const next = layer === "asking" ? '[data-answer="allow"]' : '[data-action="again"]'
    rootRef.current?.querySelector<HTMLElement>(next)?.focus({ preventScroll: true })
  }, [from, layer])

  // Each thread slides from where it was; the card and any new row fade.
  useLayoutEffect(() => {
    const root = rootRef.current
    if (!root || from === null) return
    const part = (name: Layer) => root.querySelector(`[data-layer="${name}"]`)
    const old = part(from)
    const now = part(layer)
    if (!old || !now) return
    // How far the threads above moved; those past the frame's edge follow them in.
    let travel = 0
    const rows = [...now.querySelectorAll<HTMLElement>("[data-thread]")].map((row) => {
      const before = old.querySelector(`[data-thread="${row.dataset.thread}"]`)
      const shift = before
        ? before.getBoundingClientRect().top - row.getBoundingClientRect().top
        : row.closest("[data-below]")
          ? travel
          : null
      travel = shift ?? travel
      return {
        targets: [row],
        from: shift === null ? { opacity: 0 } : { transform: `translateY(${shift}px)` },
        to: shift === null ? { opacity: 1 } : { transform: "none" },
        duration: 240,
        delay: shift === null ? 200 : 80,
      }
    })
    const leaving = layer !== "asking"
    // The layer that left is hidden already; the card stays in view to fade.
    const shown = { visibility: "visible" } as const
    return play([
      {
        targets: (leaving ? old : now).querySelectorAll("[data-card]"),
        from: { opacity: leaving ? 1 : 0, ...shown },
        to: { opacity: leaving ? 0 : 1, ...shown },
        duration: leaving ? 160 : 240,
        delay: leaving ? 0 : 80,
      },
      ...rows,
    ])
  }, [from, layer])

  return (
    <div ref={rootRef} className={v.demo}>
      {/* biome-ignore lint/a11y/useSemanticElements: A fieldset would bring its own box and legend; this is a labelled picture with three working buttons. */}
      <div
        role="group"
        aria-label="The Agent Workspace sidebar, with a sample request you can answer"
        className={`${ui.app} ${v.visual}`}
      >
        <div className={`${v.inner} ${v.attention}`}>
          <div className={v.sidebar}>
            <CountTiles
              needYou={layer === "working" ? 0 : 1}
              working={layer === "working" ? 3 : 2}
            />
            <div className={v.states}>
              {LAYERS.map((name) => {
                const on = name === layer
                return (
                  <div
                    key={name}
                    className={v.askLayer}
                    data-layer={name}
                    data-active={on}
                    aria-hidden={on ? undefined : true}
                    inert={on ? undefined : true}
                  >
                    {name === "asking" ? (
                      <ApprovalCard
                        actions={
                          <>
                            <Answer
                              id="allow"
                              tone="ink"
                              ready={ready}
                              onPress={() => show("allowed")}
                            >
                              Allow once
                            </Answer>
                            <Answer id="deny" ready={ready} onPress={() => show("denied")}>
                              Deny
                            </Answer>
                            <Answer id="hide" quiet ready={ready} onPress={() => show("hidden")}>
                              Hide
                            </Answer>
                          </>
                        }
                      />
                    ) : null}
                    <Rows layer={name} />
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      </div>
      <p className="sr-only" role="status">
        {STATUS[state]}
      </p>
      <DemoFoot>
        <Button
          variant="secondary"
          size="sm"
          data-action="again"
          onClick={() => show("asking")}
          {...(layer === "asking" ? { "data-idle": "" } : {})}
        >
          Ask again
        </Button>
      </DemoFoot>
    </div>
  )
}
