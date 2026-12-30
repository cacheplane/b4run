import { C, Lights, Text } from "../../kit"
import { settle } from "../../motion"

export interface Line {
  readonly text: string
  readonly at: number
  readonly fill?: string
  /** When a lime mark runs under it. */
  readonly mark?: number
}

/** A terminal that types a command and prints its lines at their times. */
export function Terminal({
  t,
  width,
  height,
  size,
  title,
  command,
  typeAt,
  runAt,
  lines,
  step = size * 1.6,
}: {
  t: number
  width: number
  height: number
  size: number
  title: string
  command: string
  typeAt: number
  runAt: number
  lines: readonly Line[]
  step?: number
}) {
  const char = size * 0.6
  const typed = Math.floor(
    Math.min(1, Math.max(0, (t - typeAt) / (runAt - 0.25 - typeAt))) * command.length,
  )
  const top = 78
  return (
    <g>
      <rect width={width} height={height} rx={16} fill={C.ink} />
      <Lights x={24} y={24} />
      <Text x={width / 2} y={29} size={15} weight={500} anchor="middle" fill={C.panelDim}>
        {title}
      </Text>
      <path d={`M0 48H${width}`} stroke={C.panelRule} />
      <Text x={16} y={top} size={size} mono fill={C.panelInk}>
        {`$ ${command.slice(0, typed)}`}
      </Text>
      {t < runAt ? (
        <rect
          x={16 + (2 + typed) * char}
          y={top - size * 0.9}
          width={char}
          height={size * 1.2}
          fill={C.lime}
        />
      ) : null}
      {lines.map(({ text, at, fill = C.panelMuted, mark }, i) => {
        if (t < at || !text) return null
        const y = top + (i + 1) * step
        const lit = mark === undefined ? 0 : settle(t, mark, 0.08)
        const indent = text.length - text.trimStart().length
        return (
          <g key={text}>
            {lit ? (
              <rect
                x={10 + indent * char}
                y={y - size * 1.12}
                width={((text.length - indent) * char + 12) * lit}
                height={size * 1.55}
                rx={5}
                fill={C.lime}
              />
            ) : null}
            <Text x={16} y={y} size={size} mono fill={lit > 0.4 ? C.ink : fill}>
              {text}
            </Text>
          </g>
        )
      })}
    </g>
  )
}
