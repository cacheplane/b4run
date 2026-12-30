import { C, Lights, Text } from "../../kit"
import { APP, Glyph, StateMark } from "./marks"

/** Settings, Connections: WorkspaceSettingsView, ConnectionsView and ConnectionCardView, in points. */
export interface Connection {
  readonly name: string
  readonly detail: string
  readonly note: string
  readonly checking: boolean
}
/** WorkspaceSettingsView's least width. */
export const SETTINGS = { width: 760, height: 560 }
const PAGES = ["Account", "Connections", "B4 projects", "Remote access", "Diagnostics"] as const
const LEFT = 225
const WIDTH = SETTINGS.width - LEFT - 24

export function Settings({
  connections,
  spin,
}: {
  connections: readonly Connection[]
  spin: number
}) {
  return (
    <g>
      <rect width={200} height={SETTINGS.height} fill={C.surface} />
      <path d={`M200.500 0V${SETTINGS.height}`} stroke={C.rule} />
      <Lights x={20} y={18} />
      {PAGES.map((page, i) => (
        <g key={page} transform={`translate(10 ${46 + i * 32})`}>
          {page === "Connections" ? <rect width={180} height={30} rx={8} fill={C.raised} /> : null}
          <Text x={12} y={19.5} size={13} weight={page === "Connections" ? 500 : 400}>
            {page}
          </Text>
        </g>
      ))}
      <Text x={LEFT} y={82} size={26} weight={600}>
        Connections
      </Text>
      <circle cx={LEFT + WIDTH - 15} cy={73} r={14.5} fill={C.surface} stroke={C.rule} />
      <Glyph x={LEFT + WIDTH - 15} y={73} name="plus" stroke={C.ink} width={1.6} />
      {connections.map(({ name, detail, note, checking }, i) => (
        <g key={name} transform={`translate(${LEFT} ${114 + i * 112})`}>
          <rect width={WIDTH} height={100} rx={16} fill={C.surface} stroke={C.rule} />
          <Text x={16} y={31} size={15} weight={600}>
            {name}
          </Text>
          <Text x={16} y={51.5} size={13} fill={C.muted}>
            {checking ? "Checking…" : detail}
          </Text>
          <Text x={16} y={80} size={13} fill={C.muted}>
            {note}
          </Text>
          <StateMark
            x={WIDTH - 62}
            y={36}
            state={checking ? "working" : "finished"}
            spin={spin}
            size={16}
          />
          <Glyph x={WIDTH - 31} y={36} name="dots" width={2.6} stroke={APP.subtle} />
        </g>
      ))}
    </g>
  )
}
