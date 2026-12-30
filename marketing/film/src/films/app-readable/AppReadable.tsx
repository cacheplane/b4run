import { useCurrentFrame, useVideoConfig } from "remotion"
import film from "../../../films/app-readable/film.json"
import { settle } from "../../motion"
import { Stage } from "../../Stage"
import {
  Bubble,
  CARD,
  detailHeight,
  Field,
  Reply,
  type Step,
  TurnLine,
  WorkCard,
} from "../app/thread"
import { Loop } from "../app/Workspace"
import {
  AppPointer,
  AppWindow,
  MARGIN,
  type Place,
  type Size,
  ThreadTopRow,
  TOP,
} from "../app/window"
import type { Clip } from "../clip"

const T = film.beats

/** A Claude Code command: its input is the call's own JSON, and its output what the command printed. */
const step: Step = {
  title: "Bash: npm test",
  time: "3s",
  input: ["{", '  "command" : "npm test"', "}"],
  output: [" Test Files  4 passed (4)", "      Tests  31 passed (31)"],
}
const ANSWER = "Yes. All 31 tests pass, in 4 files."

/** The wide window is at its least width, 740 pt; a phone's is narrower, so that its words can be read. */
const cuts: Record<Clip["id"], { place: Place; size: Size }> = {
  wide: { place: { x: 16, y: 16, scale: 0.8216 }, size: { width: 740, height: 448 } },
  tall: { place: { x: 16, y: 16, scale: 1 }, size: { width: 368, height: 468 } },
}

export function AppReadable({ l }: { l: Clip }) {
  const t = useCurrentFrame() / useVideoConfig().fps
  const { place, size } = cuts[l.id]
  const x = MARGIN
  const width = size.width - MARGIN * 2
  const field = size.height - 16 - 44
  const bottom = field - 8
  const top = TOP + 6
  const opened = CARD.closed + CARD.row
  const whole = opened + detailHeight(step)
  const stops = [
    { at: 0, x: x + 150, y: field - 60 },
    { at: T.done + 0.3, x: x + 60, y: bottom - CARD.closed + 28, press: T.open },
    { at: T.open + 0.5, x: x + 150, y: bottom - opened + 56, press: T.detail },
    { at: T.detail + 0.5, x: x + width * 0.6, y: bottom - whole + 14 },
    { at: T.shut - 0.8, x: x + 60, y: bottom - whole + 28, press: T.shut },
  ]
  const scene = (id: string, at: number) => (
    <AppWindow id={id} place={place} size={size}>
      <ThreadTopRow x={0} width={size.width} sidebar={false} />
      <Bubble right={size.width - MARGIN} y={top} width={154} lines={["Do the tests pass?"]} />
      <Reply
        x={x}
        y={top + 44 + 20}
        lines={[ANSWER]}
        shown={Math.floor(Math.max(0, at - T.answer) * 32)}
      />
      <TurnLine
        x={x}
        y={top + 44 + 20 + 34}
        words="1 step · 9s"
        width={68}
        opacity={settle(at, T.end + 0.5, 0.06)}
      />
      <WorkCard
        x={x}
        bottom={bottom}
        width={width}
        spin={t}
        clock={at < T.done ? `${Math.floor(at + 1)}s` : step.time}
        step={step}
        done={at >= T.done}
        listed={settle(at, T.open, 0.08) - settle(at, T.shut, 0.08)}
        detail={settle(at, T.detail, 0.08) - settle(at, T.shut, 0.08)}
        hover={at > T.done + 0.5 && at < T.shut + 0.7}
        settled={at >= T.end}
        opacity={1 - settle(at, T.end + 0.5, 0.06)}
      />
      <Field x={x} y={field} width={width} text="" button={at < T.end ? "stop" : "off"} />
    </AppWindow>
  )
  return (
    <Stage {...l.frame}>
      {scene("window", t)}
      <AppPointer t={t} place={place} stops={stops} from={T.done - 0.2} to={T.shut + 0.3} />
      <Loop id="loop" t={t} back={T.back} first={scene("first", 0)} />
    </Stage>
  )
}
