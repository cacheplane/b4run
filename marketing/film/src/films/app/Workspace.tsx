import type { ReactNode } from "react"
import { C } from "../../kit"
import { follow, settle } from "../../motion"
import { type Moment, type Peek, Peeks, Sidebar } from "./sidebar"
import { Reply, TurnLine } from "./thread"
import {
  AppPointer,
  AppWindow,
  MARGIN,
  type Place,
  SIDEBAR,
  type Stop,
  ThreadTopRow,
  TOP,
} from "./window"

/** The window's width and height at rest: WindowColumns' floor of 740 pt, and a little. */
export const WINDOW = { width: 760, height: 620 }

/** The conversation that stays open: its answer's end, in lines short enough to read at the crop. */
const ANSWER = [
  "Three checks are left:",
  "1. Update the changelog",
  "2. Test on a clean Mac",
  "3. Tag the release",
] as const
/** The thread that is open: quiet, because it has been read. */
export const OPEN = { id: "release", title: "Release checklist", state: "quiet" } as const
/** Another that has been read. */
export const READ = { id: "pricing", title: "Pricing page research", state: "quiet" } as const

/**
 * The window with its thread list at the left of the frame and "Release checklist" open. It runs
 * off the right and the bottom, so the list is large enough to read.
 */
export function Workspace({
  id,
  t,
  spin = t,
  place,
  pan,
  moments,
  press,
  peeks,
  close = 0,
  stops,
  pointer,
}: {
  id: string
  t: number
  spin?: number
  place: Place
  /** How far the view moves along, on the grid, and when: a phone's cut follows the pop-over. */
  pan?: readonly (readonly [number, number])[]
  moments: readonly Moment[]
  press?: number
  peeks?: readonly { readonly at: number; readonly rowY: number; readonly peek: Peek }[]
  close?: number
  stops: readonly Stop[]
  pointer: { readonly from: number; readonly to: number }
}) {
  const at = { ...place, x: place.x + (pan ? follow(t, pan, 0.16) : 0) }
  const column = SIDEBAR + MARGIN
  return (
    <g>
      <AppWindow
        id={id}
        place={at}
        size={WINDOW}
        over={peeks ? <Peeks t={t} spin={spin} peeks={peeks} close={close} /> : null}
      >
        <ThreadTopRow x={SIDEBAR} width={WINDOW.width - SIDEBAR} />
        <Reply x={column} y={TOP + 24} lines={ANSWER} />
        <TurnLine x={column} y={TOP + 24 + 98} words="2 steps · 14s" width={82} />
        <Sidebar
          t={t}
          spin={spin}
          moments={moments}
          selected={OPEN.id}
          height={WINDOW.height}
          {...(press === undefined ? {} : { press })}
        />
      </AppWindow>
      <AppPointer t={t} place={at} stops={stops} {...pointer} />
    </g>
  )
}

/** The scene's first frame, uncovered from the top over its last, so that the film runs on into its start. */
export function Loop({
  id,
  t,
  back,
  first,
}: {
  id: string
  t: number
  back: number
  first: ReactNode
}) {
  const p = settle(t, back, 0.12)
  if (p <= 0) return null
  return (
    <>
      <clipPath id={id}>
        <rect x={-20} y={-20} width={700} height={560 * p} />
      </clipPath>
      <g clipPath={`url(#${id})`}>
        <rect x={-20} y={-20} width={700} height={560} fill={C.surface} />
        {first}
      </g>
    </>
  )
}
