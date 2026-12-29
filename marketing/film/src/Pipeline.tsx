import { C, paint, Text, Tick } from "./kit"
import { editedLine } from "./Editor"
import { type Layout, ZOOM } from "./layout"
import { approach, clamp, during, mix, settle } from "./motion"
import { T } from "./timing"

const TILE = 72

const rounded = (x: number, y: number, width: number, height: number, r: number) => ({
  x: x - width / 2,
  y: y - height / 2,
  width,
  height,
  rx: r,
})

/** Two lines under or beside a drawing; the second reports what happens there. */
function Label({ at, title, line, state, own }: {
  at: { x: number; y: number }
  title: string
  line: string
  state?: string | undefined
  own: boolean
}) {
  return (
    <g>
      <Text x={at.x} y={at.y} size={20} weight={600}>
        {title}
      </Text>
      <Text x={at.x} y={at.y + 26} size={17} fill={C.muted}>
        {state && !own ? `${line} · ${state}` : line}
      </Text>
      {state && own ? (
        <Text x={at.x} y={at.y + 50} size={17} fill={C.muted}>
          {state}
        </Text>
      ) : null}
    </g>
  )
}

/** How far along a leg the snapshot is, eased at both ends. */
const leg = (t: number, at: number) => settle(t, at, 0.15)

export function Tracks({ t, l }: { t: number; l: Layout }) {
  const back = settle(t, T.signal, 0.16)
  return (
    <g>
      {l.track.map(([from, to], i) => {
        const out = clamp(leg(t, i === 0 ? T.toHub : T.toPreview) * 1.2 - 0.1)
        // The result comes back along the same way and takes the line with it.
        const left = i === 1 ? clamp(1 - back * 2) : clamp(2 - back * 2)
        const end = mix(Math.min(out, left), from, to)
        if (end - from < 4) return null
        const d =
          l.id === "wide"
            ? `M${from} ${l.mac.y}H${end}`
            : `M${l.mac.x} ${from}V${end}`
        return (
          <path key={from} d={d} fill="none" stroke={C.ink} strokeWidth={2} strokeLinecap="round" />
        )
      })}
    </g>
  )
}

export function Mac({ l }: { l: Layout }) {
  return <Label at={l.mac.label} title="Your Mac" line="support-bot" own={l.stateOnOwnLine} />
}

export function Hub({ t, l }: { t: number; l: Layout }) {
  const { x, y, label } = l.hub
  const full = l.sheet
  // Eleven steps back when twelve lands, and the oldest slips out of sight.
  const landed = settle(t, T.hub - 0.08, 0.07)
  const sheet = (depth: number, n?: number) => {
    const size = full - depth * 12
    return (
      <g opacity={clamp(3 - depth)}>
        <rect
          {...rounded(x, y - depth * 14 - (full - size) / 2, size, size, 16)}
          fill={C.page}
          stroke={C.edge}
        />
        {n ? (
          <Text x={x} y={y + full * 0.14 - depth * 6} size={full * 0.4} weight={600} anchor="middle" fill={C.muted}>
            {n}
          </Text>
        ) : null}
      </g>
    )
  }
  return (
    <g>
      {sheet(2 + landed)}
      {sheet(1 + landed)}
      {sheet(landed, 11)}
      <Label
        at={label}
        title="Your hub"
        line={`Generation ${t < T.hub ? 11 : 12}`}
        own={l.stateOnOwnLine}
      />
    </g>
  )
}

function Block({ t, l }: { t: number; l: Layout }) {
  const { x, y } = l.preview
  const { width, height, columns, rows } = l.block
  const gap = 4
  const cell = 24
  const ready = settle(t, T.ready, 0.08)
  const origin = {
    x: x - (columns * cell + (columns - 1) * gap) / 2,
    y: y - (rows * cell + (rows - 1) * gap) / 2,
  }
  const count = columns * rows
  return (
    <g>
      {/* An empty place until a server is built in it. */}
      <rect
        {...rounded(x, y, width, height, 16)}
        fill={paint(ready, C.surface, C.ink)}
        stroke={paint(ready, C.strong, C.ink)}
        strokeWidth={1.5}
        strokeDasharray={ready > 0.5 ? undefined : "6 6"}
      />
      {t >= T.split
        ? Array.from({ length: count }, (_, i) => {
            const column = i % columns
            const row = Math.floor(i / columns)
            const apart = settle(t, T.split, 0.08)
            const w = TILE / columns
            const h = TILE / rows
            const from = { x: x - TILE / 2 + column * w, y: y - TILE / 2 + row * h }
            const built = settle(t, T.build + ((column * rows + row) / count) * (T.ready - T.build - 0.15), 0.05)
            return (
              <rect
                key={`${column}-${row}`}
                x={mix(apart, from.x, origin.x + column * (cell + gap))}
                y={mix(apart, from.y, origin.y + row * (cell + gap))}
                width={mix(apart, w + 0.3, cell)}
                height={mix(apart, h + 0.3, cell)}
                rx={mix(apart, 0, 6)}
                fill={paint(ready, paint(built, C.lime, C.ink), C.panelRule)}
              />
            )
          })
        : null}
      {ready > 0 ? (
        <g transform={`translate(${x} ${y}) scale(${settle(t, T.ready + 0.05, 0.08)})`}>
          <circle r={26} fill={C.lime} />
          <Tick x={0} y={0} size={26} p={settle(t, T.ready + 0.14, 0.08)} width={2.200} />
        </g>
      ) : null}
    </g>
  )
}

export function Preview({ t, l }: { t: number; l: Layout }) {
  const state =
    t >= T.ready + 0.05 ? "ready" : t >= T.split ? "building" : t >= T.hub + 0.1 ? "queued" : undefined
  return (
    <g>
      <Block t={t} l={l} />
      <Label
        at={l.preview.label}
        title="LangSmith"
        line="Private preview"
        state={state}
        own={l.stateOnOwnLine}
      />
    </g>
  )
}

function Tile({ x, y, width, height, r, number, size = 32 }: {
  x: number
  y: number
  width: number
  height: number
  r: number
  number: number
  size?: number
}) {
  return (
    <g>
      <rect {...rounded(x, y, width, height, r)} fill={C.lime} />
      <Text x={x} y={y + size * 0.35} size={size} weight={600} anchor="middle" opacity={number}>
        12
      </Text>
    </g>
  )
}

/** The saved line becomes snapshot 12, is kept by the hub, and a copy goes on. */
export function Snapshot({ t, l }: { t: number; l: Layout }) {
  if (t < T.lift) return null
  const line = editedLine(l)
  const from = {
    x: l.mac.x + (line.x + line.width / 2 - l.window.width / 2) / ZOOM,
    y: l.mac.y + (line.y + line.height / 2 - l.window.height / 2) / ZOOM,
  }
  const shape = settle(t, T.lift, 0.13)
  const go = leg(t, T.toHub)
  const land = settle(t, T.hub - 0.1, 0.07)
  const next = leg(t, T.toPreview)
  const number = clamp(approach(shape, 0.5, 0.15))
  const kept = {
    x: mix(go, mix(shape, from.x, l.mac.x), l.hub.x),
    y: mix(go, mix(shape, from.y, l.mac.y), l.hub.y),
  }
  const size = mix(land, TILE, l.sheet)
  return (
    <g>
      {t >= T.toPreview && t < T.split ? (
        <Tile
          x={mix(next, l.hub.x, l.preview.x)}
          y={mix(next, l.hub.y, l.preview.y)}
          width={TILE}
          height={TILE}
          r={mix(settle(t, T.split - 0.2, 0.05), 16, 2)}
          number={1 - settle(t, T.split - 0.18, 0.04)}
        />
      ) : null}
      <Tile
        x={kept.x}
        y={kept.y}
        width={mix(shape, line.width / ZOOM, size)}
        height={mix(shape, line.height / ZOOM, size)}
        r={mix(shape, 2, 16)}
        number={number}
        size={mix(land, 32, l.sheet * 0.4)}
      />
    </g>
  )
}

/** The preview's result, on its way back to the Mac through the hub. */
export function Signal({ t, l }: { t: number; l: Layout }) {
  if (t < T.signal || t > T.app + 0.5) return null
  const back = settle(t, T.signal, 0.16)
  const wide = l.id === "wide"
  const start = wide ? l.preview.x - l.block.width / 2 : l.preview.y - l.block.height / 2
  const end = wide ? l.mac.x + l.window.width / ZOOM / 2 : l.mac.y + l.window.height / ZOOM / 2
  const at = mix(back, start, end)
  const r = 9 * during(t, T.signal, T.app + 0.05, 0.05)
  return (
    <circle
      cx={wide ? at : l.mac.x}
      cy={wide ? l.mac.y : at}
      r={Math.max(0, r)}
      fill={C.lime}
      stroke={C.ink}
      strokeWidth={2}
    />
  )
}
