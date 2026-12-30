import { C, Text } from "../../kit"
import { Glyph, StateMark, StepTick } from "./marks"

/** The open thread on the Mac: TranscriptRow, TurnLineRow and ComposerView, in points. */

/** The owner's message: 15 pt on `surface`, at the column's right edge. `width` holds its words. */
export function Bubble({
  right,
  y,
  width,
  lines,
}: {
  right: number
  y: number
  width: number
  lines: readonly string[]
}) {
  return (
    <g transform={`translate(${right - width} ${y})`}>
      <rect width={width} height={lines.length * 20 + 24} rx={16} fill={C.surface} />
      {lines.map((line, i) => (
        <Text key={line} x={16} y={27 + i * 20} size={15}>
          {line}
        </Text>
      ))}
    </g>
  )
}

/** The answer's words, 15 pt; `shown` is how many characters have come. */
export function Reply({
  x,
  y,
  lines,
  shown = Number.POSITIVE_INFINITY,
}: {
  x: number
  y: number
  lines: readonly string[]
  shown?: number
}) {
  let left = shown
  return (
    <g>
      {lines.map((line, i) => {
        const words = line.slice(0, Math.max(0, left))
        left -= line.length
        return (
          <Text key={line} x={x} y={y + 16 + i * 22} size={15}>
            {words}
          </Text>
        )
      })}
    </g>
  )
}

/** An ended turn's line under its reply: "1 step · 8s", and an arrow. */
export function TurnLine({
  x,
  y,
  words,
  width,
  opacity = 1,
}: {
  x: number
  y: number
  words: string
  /** How wide the words are, for the arrow after them. */
  width: number
  opacity?: number
}) {
  return (
    <g opacity={opacity}>
      <StepTick x={x + 6} y={y + 14} />
      <Text x={x + 22} y={y + 18.5} size={13} weight={500} fill={C.muted}>
        {words}
      </Text>
      <Glyph x={x + 22 + width + 9} y={y + 14} name="forward" />
    </g>
  )
}

/** ComposerField with FieldPickers: the words, the two choices, and one button that is Send or Stop. */
export function Field({
  x,
  y,
  width,
  text,
  button,
}: {
  x: number
  y: number
  width: number
  text: string
  /** Send is off with nothing to send; Stop takes its place while a turn runs. */
  button: "off" | "send" | "stop"
}) {
  // FieldFit: the permission is its shield alone where the words leave too little room.
  const words = width > 480
  const at = x + width - 22
  const permissions = words ? at - 128 : at - 56
  return (
    <g>
      <rect x={x} y={y} width={width} height={44} rx={22} fill={C.surface} stroke={C.rule} />
      <Text x={x + 16} y={y + 27} size={15} fill={text ? C.ink : "#8a8a8e"}>
        {text || "Message"}
      </Text>
      <Text x={permissions - 101} y={y + 26.5} size={13} fill={C.muted}>
        Default model
      </Text>
      <Glyph x={permissions - 10} y={y + 22.5} name="down" scale={0.8} />
      <Glyph x={permissions + 12} y={y + 22} name="shield" />
      {words ? (
        <Text x={permissions + 23} y={y + 26.5} size={13} fill={C.muted}>
          Permissions
        </Text>
      ) : null}
      <Glyph x={words ? at - 28 : permissions + 28} y={y + 22.5} name="down" scale={0.8} />
      <circle cx={at} cy={y + 22} r={16} fill={button === "off" ? C.raised : C.ink} />
      {button === "stop" ? (
        <rect x={at - 4.5} y={y + 17.5} width={9} height={9} rx={1.5} fill={C.page} />
      ) : (
        <Glyph
          x={at}
          y={y + 22}
          name="up"
          stroke={button === "send" ? C.page : "#b8b8bc"}
          width={1.7}
        />
      )}
    </g>
  )
}

/** What a step was given and gave: StepOutputBlock's captions and blocks. */
export interface Step {
  readonly title: string
  readonly time: string
  readonly input: readonly string[]
  readonly output: readonly string[]
}
/** WorkCard and CardMetrics: the card over the field while a turn runs. */
export const CARD = { closed: 74, row: 28, padding: 16 }
const block = (lines: readonly string[]) => lines.length * 16 + 16
export const detailHeight = ({ input, output }: Step) =>
  18 + block(input) + 8 + 18 + block(output) + 8

export function WorkCard({
  x,
  bottom,
  width,
  spin,
  clock,
  step,
  done,
  listed,
  detail,
  hover,
  settled,
  opacity,
}: {
  x: number
  bottom: number
  width: number
  spin: number
  /** The command's clock, then the time it took. */
  clock: string
  step: Step
  /** The step has ended, so there is work to open. */
  done: boolean
  /** How far the turn's steps, and the step itself, have opened: 0 to 1. */
  listed: number
  detail: number
  /** The pointer is on the first row, so its arrow shows. */
  hover: boolean
  /** The turn has ended: the words under it go and their line stays. */
  settled: boolean
  opacity: number
}) {
  if (opacity <= 0) return null
  const inside = CARD.row + detailHeight(step) * detail
  const height = CARD.closed + inside * listed
  const right = width - CARD.padding
  const input = 28 + 18
  const output = input + block(step.input) + 8 + 18
  return (
    <g opacity={opacity} transform={`translate(${x} ${bottom - height})`}>
      <rect width={width} height={height} rx={22} fill={C.page} stroke={C.rule} />
      <g transform="translate(16 10)">
        {settled ? (
          <StepTick x={6} y={14} stroke={C.ink} />
        ) : (
          <StateMark x={6} y={14} state="working" spin={spin} />
        )}
        <Text x={22} y={18.5} size={13} weight={600}>
          Working
        </Text>
        {done && (hover || listed > 0.5) ? (
          <Glyph x={86} y={14.5} name={listed > 0.5 ? "down" : "forward"} />
        ) : null}
        <clipPath id="work-steps">
          <rect x={0} y={28} width={right} height={inside * listed} />
        </clipPath>
        {listed > 0 ? (
          <g clipPath="url(#work-steps)" opacity={listed}>
            <path d={`M6.500 30V${26 + inside}`} stroke={C.rule} />
            <g transform="translate(21 28)">
              <StepTick x={6} y={14} />
              <Glyph x={25} y={14} name="command" />
              <Text x={39} y={18} size={12} mono fill={detail > 0.5 ? C.ink : C.muted}>
                {step.title}
              </Text>
              <Text x={right - 37} y={18.5} size={13} fill={C.muted} anchor="end">
                {step.time}
              </Text>
              {detail > 0 ? (
                <g opacity={detail}>
                  {[
                    { name: "Input", lines: step.input, y: input },
                    { name: "Output", lines: step.output, y: output },
                  ].map(({ name, lines, y }) => (
                    <g key={name} transform={`translate(18 ${y})`}>
                      <Text x={0} y={-6} size={12} fill={C.muted}>
                        {name}
                      </Text>
                      <rect width={right - 55} height={block(lines)} rx={8} fill={C.raised} />
                      {lines.map((line, i) => (
                        <Text key={line} x={12} y={20 + i * 16} size={12} mono>
                          {line}
                        </Text>
                      ))}
                    </g>
                  ))}
                </g>
              ) : null}
            </g>
          </g>
        ) : null}
        {settled ? null : (
          <g transform={`translate(0 ${28 + inside * listed})`}>
            <Text x={22} y={14} size={12} mono fill={C.muted}>
              {step.input[1]?.split('"')[3] ?? ""}
            </Text>
            <Text x={right - 16} y={14} size={13} fill={C.muted} anchor="end">
              {clock}
            </Text>
          </g>
        )}
      </g>
    </g>
  )
}
