import { changedRows } from "./Finder"
import { C, paint, Stroke, Text, Tick } from "./kit"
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

/** The states are Project sync's own words. */
export function Mac({ t, l }: { t: number; l: Layout }) {
  const state = t < T.hub + 0.1 ? "Waiting to sync" : t < T.toPreview + 0.6 ? "Saved" : undefined
  return (
    // Out of the picture until the camera leaves the folder.
    <g opacity={approach(t, T.toHub - 0.15, 0.08)}>
      <Label
        at={l.mac.label}
        title="Your Mac"
        line="support-bot"
        state={state}
        own={l.stateOnOwnLine}
      />
    </g>
  )
}

/**
 * Project sync at work on the open folder, drawn around the window because the
 * app adds nothing to the Finder: an outline goes round as it looks through the
 * folder, and its state stands below in the app's words.
 */
export function SyncState({ t, l }: { t: number; l: Layout }) {
  const shown = settle(t, T.watch - 0.35, 0.07) - settle(t, T.toHub - 0.25, 0.06)
  if (shown < 0.01) return null
  const { width, height } = l.window
  const round = settle(t, T.watch, 0.42)
  const wide = l.id === "wide"
  const r = wide ? 20 : 16
  return (
    <g opacity={clamp(shown)}>
      <rect
        x={-6}
        y={-6}
        width={width + 12}
        height={height + 12}
        rx={22}
        fill="none"
        stroke={C.ink}
        strokeWidth={4}
        strokeLinecap="round"
        pathLength={1}
        strokeDasharray={`${round} 2`}
        opacity={round > 0.002 ? 1 : 0}
      />
      <g transform={`translate(${wide ? 24 : 20} ${height + (wide ? 56 : 44)})`}>
        <circle r={r} fill={C.lime} />
        <Stroke
          transform={`rotate(${(t - T.watch) * 200}) scale(${r / 14})`}
          d="M-6.500-1.500A6.700 6.700 0 0 1 5.300-4M5.600-7.400V-3.600H1.800M6.500 1.500A6.700 6.700 0 0 1-5.300 4M-5.600 7.400V3.600H-1.800"
          width={1.6}
        />
        <Text x={r + 14} y={wide ? 9 : 7} size={wide ? 28 : 20} weight={600}>
          Waiting to sync
        </Text>
      </g>
    </g>
  )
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
  const ready = settle(t, T.ready + 0.12, 0.08)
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
            const built = settle(t, T.build + ((column * rows + row) / count) * (T.built - T.build - 0.15), 0.05)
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
    </g>
  )
}

/** Snapshot 11's server. It goes on serving while the new one builds, then is removed. */
function Old({ t, l }: { t: number; l: Layout }) {
  const { x, y, width, height } = l.old
  const gone = settle(t, T.retire + 0.3, 0.08)
  if (gone > 0.99) return null
  return (
    <g
      opacity={1 - gone}
      transform={`translate(${x} ${y}) scale(${1 - gone * 0.12})`}
    >
      <rect {...rounded(0, 0, width, height, 16)} fill={C.ink} />
      <Text x={20 - width / 2} y={6} size={17} weight={500} fill={C.panelInk}>
        11 · {t < T.retire ? "serving" : "removed"}
      </Text>
    </g>
  )
}

/** Marks the preview in use. There is one, so it is on the old server or the new one. */
function Lamp({ t, l }: { t: number; l: Layout }) {
  const over = settle(t, T.ready, 0.1)
  const from = { x: l.old.x + l.old.width / 2 - 28, y: l.old.y }
  return (
    <g
      transform={`translate(${mix(over, from.x, l.preview.x)} ${mix(over, from.y, l.preview.y)}) scale(${mix(over, 14 / 26, 1)})`}
    >
      <circle r={26} fill={C.lime} />
      <Tick x={0} y={0} size={26} p={1} width={2.200} />
    </g>
  )
}

export function Preview({ t, l }: { t: number; l: Layout }) {
  const state =
    t >= T.ready + 0.2
      ? "ready"
      : t >= T.built
        ? "verifying"
        : t >= T.split
          ? "building"
          : t >= T.hub + 0.1 ? "queued" : undefined
  return (
    <g>
      <Old t={t} l={l} />
      <Block t={t} l={l} />
      <Lamp t={t} l={l} />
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

/** The changed rows leave the folder and become snapshot 12. The hub keeps it, and a copy goes on. */
export function Snapshot({ t, l }: { t: number; l: Layout }) {
  if (t < T.lift) return null
  const go = leg(t, T.toHub)
  const land = settle(t, T.hub - 0.1, 0.07)
  const next = leg(t, T.toPreview)
  const kept = { x: mix(go, l.mac.x, l.hub.x), y: mix(go, l.mac.y, l.hub.y) }
  const size = mix(land, TILE, l.sheet)
  const packed = settle(t, T.pack, 0.09)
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
      {t < T.pack + 0.7
        ? changedRows(l).map((row, i) => {
            // Each row draws in to half of the tile, and the halves close up.
            const p = settle(t, T.lift + i * 0.12, 0.13)
            const from = {
              x: l.mac.x + (row.x + row.width / 2 - l.window.width / 2) / ZOOM,
              y: l.mac.y + (row.y + row.height / 2 - l.window.height / 2) / ZOOM,
            }
            const half = (TILE / 4 + 1.5 * (1 - packed)) * (i === 0 ? -1 : 1)
            return (
              <rect
                key={row.y}
                {...rounded(
                  mix(p, from.x, l.mac.x),
                  mix(p, from.y, l.mac.y + half),
                  mix(p, row.width / ZOOM, TILE),
                  mix(p, row.height / ZOOM, TILE / 2),
                  mix(p, 2, mix(packed, 6, 16)),
                )}
                fill={C.lime}
              />
            )
          })
        : null}
      {packed > 0.02 ? (
        <g opacity={clamp(packed * 3)}>
          <Tile
            x={kept.x}
            y={kept.y}
            width={size}
            height={size}
            r={16}
            number={approach(packed, 0.4, 0.15)}
            size={mix(land, 32, l.sheet * 0.4)}
          />
        </g>
      ) : null}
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
