import type { ReactNode } from "react"
import { useCurrentFrame, useVideoConfig } from "remotion"
import film from "../../../films/app-organized/film.json"
import { C, Lights, Stroke, Text } from "../../kit"
import { approach, clamp, during, mix, settle } from "../../motion"
import { Stage } from "../../Stage"
import { Button, Hand, Keys, pressed } from "../app-saved/parts"
import type { Clip } from "../clip"

/** SOURCES.md, beside this file, says where every word here comes from. */
const T = film.beats

const ASK = "The checkout test fails one run in five"
/** The title is the message's first line; the row cuts what does not fit. */
const CUT = "The checkout test fails one…"
const NAME = "Flaky checkout test"
const FINISHED = "Review checkout copy"
const QUIET = ["Mirror outbox review", "Landing copy pass", "Release checklist"] as const
const QUERY = "checkout"

/** The window, at its own size. The wide cut shows all of it; the tall one moves over it. */
const W = { width: 608, height: 376, side: 236 }
const LIST = 150
const ROW = 30
const GAP = 14

const cuts = {
  wide: {
    wide: true,
    main: { x: 16, y: 12, zoom: 1 },
    side: { x: 16, y: 12, zoom: 1 },
    alert: { x: 320, y: 190 },
    palette: { x: 76, y: 44, width: 488 },
    keys: { x: 438, y: 200 },
  },
  tall: {
    wide: false,
    main: { x: -228, y: 40, zoom: 1.03 },
    side: { x: 14, y: 12, zoom: 1.27 },
    alert: { x: 200, y: 250 },
    palette: { x: 10, y: 120, width: 380 },
    keys: { x: 200, y: 396 },
  },
} as const
type Cut = (typeof cuts)["wide" | "tall"]

/** Where every row stands, as the app orders them: finished, working, then the rest, pinned first. */
function places(t: number) {
  const made = settle(t, T.send + 0.05, 0.08)
  const gone = settle(t, T.archive + 0.1, 0.08)
  const pinned = settle(t, T.pin + 0.1, 0.09)
  const working = LIST + (1 - gone) * (ROW + GAP)
  const quiet = working + made * (ROW + GAP)
  return {
    made,
    gone,
    pinned,
    finished: LIST,
    working,
    quiet: [quiet + pinned * ROW, quiet + (1 + pinned) * ROW, quiet + (1 - pinned) * 2 * ROW],
  }
}

function Spinner({
  x,
  y,
  t,
  r = 4.7,
  onLime = false,
}: {
  x: number
  y: number
  t: number
  r?: number
  onLime?: boolean
}) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <circle
        r={r}
        fill="none"
        stroke={onLime ? C.ink : C.edge}
        strokeOpacity={onLime ? 0.25 : 1}
        strokeWidth={1.8}
      />
      <path
        transform={`rotate(${t * 300})`}
        d={`M0-${r}A${r} ${r} 0 0 1 ${r} 0`}
        fill="none"
        stroke={onLime ? C.ink : C.lime}
        strokeWidth={2}
        strokeLinecap="round"
      />
    </g>
  )
}

/** The mark of a thread that has replied and is not read yet. */
function FinishedMark({ x, y }: { x: number; y: number }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <circle r={4.7} fill="none" stroke={C.ink} strokeWidth={1.3} />
      <Stroke d="m-2 .2 1.400 1.400 2.600-3" width={1.3} />
    </g>
  )
}

function Row({
  y,
  title,
  selected = 0,
  lit = 0,
  children,
}: {
  y: number
  title: string
  selected?: number
  /** The film's own lime behind what has just changed. */
  lit?: number
  children?: ReactNode
}) {
  return (
    <g transform={`translate(0 ${y})`}>
      <rect x={4} width={W.side - 8} height={ROW} rx={8} fill={C.surface} />
      <rect x={4} width={W.side - 8} height={ROW} rx={8} fill={C.raised} opacity={selected} />
      <rect x={4} width={W.side - 8} height={ROW} rx={8} fill={C.lime} opacity={lit} />
      <Text x={12} y={20} size={14.5}>
        {title}
      </Text>
      {children}
    </g>
  )
}

const lately = (t: number, at: number) => clamp(settle(t, at, 0.05) - settle(t, at + 0.75, 0.13))

function Sidebar({ t }: { t: number }) {
  const at = places(t)
  const tiles = [
    { label: "Need you", count: 0 },
    { label: "Working", count: t >= T.send + 0.05 ? 1 : 0 },
    { label: "Finished", count: t >= T.archive + 0.1 ? 0 : 1 },
  ]
  const wide = (W.side - 24 - 12) / 3
  return (
    <g>
      <path d={`M0 0H${W.side}V${W.height}H0Z`} fill={C.surface} />
      <path d={`M${W.side} 0V${W.height}`} stroke={C.rule} />
      <Lights x={20} y={24} />
      <Stroke
        transform={`translate(${W.side - 22} 24)`}
        d="M-6-5.500H6a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H-6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2zM-3-5.500v11"
        width={1.3}
      />
      <rect x={12} y={44} width={W.side - 24 - 38} height={32} rx={10} fill={C.raised} />
      <Stroke transform="translate(28 60)" d="M-5 0H5M0-5V5" width={1.5} />
      <Text x={41} y={65} size={14.5} weight={500}>
        New thread
      </Text>
      <Text x={W.side - 24 - 32} y={64.5} size={12} mono anchor="end" fill={C.muted}>
        ⌘N
      </Text>
      <rect x={W.side - 12 - 32} y={44} width={32} height={32} rx={10} fill={C.raised} />
      <Stroke
        transform={`translate(${W.side - 28} 60)`}
        d="M-6-4H6M-4 0H4M-2 4H2"
        stroke={C.muted}
        width={1.3}
      />
      {tiles.map(({ label, count }, i) => (
        <g key={label} transform={`translate(${12 + i * (wide + 6)} 83)`}>
          <rect width={wide} height={55} rx={10} fill={C.raised} />
          {i === 0 ? (
            <g transform="translate(15 20)">
              <circle r={4.7} fill={C.ink} />
              <Stroke d="M-1.300-1.800v3.600M1.300-1.800v3.600" stroke={C.raised} width={1.1} />
            </g>
          ) : i === 1 ? (
            <Spinner x={15} y={20} t={count ? t : 0} />
          ) : (
            <FinishedMark x={15} y={20} />
          )}
          <Text x={27} y={27} size={18} weight={600} fill={count ? C.ink : C.muted}>
            {count}
          </Text>
          <Text x={9} y={45} size={12} fill={C.muted}>
            {label}
          </Text>
        </g>
      ))}
      {QUIET.map((title, i) =>
        i === 2 ? null : <Row key={title} y={at.quiet[i] ?? 0} title={title} />,
      )}
      <Row y={at.quiet[2] ?? 0} title={QUIET[2]} lit={lately(t, T.pin + 0.05)} />
      {at.made > 0.02 ? (
        <g opacity={approach(at.made, 0.2, 0.2)}>
          <Row
            y={at.working}
            title={t < T.renamed + 0.1 ? CUT : NAME}
            selected={at.made}
            lit={lately(t, T.send + 0.25) + lately(t, T.renamed + 0.1)}
          >
            <Spinner
              x={W.side - 17}
              y={15}
              t={t}
              onLime={lately(t, T.send + 0.25) + lately(t, T.renamed + 0.1) > 0.4}
            />
          </Row>
        </g>
      ) : null}
      {at.gone < 0.98 ? (
        <g opacity={1 - clamp(at.gone * 1.8)}>
          <Row y={at.finished} title={FINISHED}>
            <FinishedMark x={W.side - 17} y={15} />
          </Row>
        </g>
      ) : null}
      <path d={`M0 ${W.height - 44}H${W.side}`} stroke={C.rule} />
      <circle cx={26} cy={W.height - 22} r={13} fill={C.ink} />
      <Text x={26} y={W.height - 17.5} size={11.5} weight={600} anchor="middle" fill={C.page}>
        SR
      </Text>
      <Text x={47} y={W.height - 25} size={13} weight={600}>
        Sam Rivera
      </Text>
      <Text x={47} y={W.height - 10} size={12} fill={C.muted}>
        Coordinator connected
      </Text>
      <Stroke
        transform={`translate(${W.side - 18} ${W.height - 22})`}
        d="m-3.500-2.500 3.500-3.500 3.500 3.500M-3.500 2.500l3.500 3.500 3.500-3.500"
        stroke={C.muted}
        width={1.3}
      />
    </g>
  )
}

function Chevron({ x, y }: { x: number; y: number }) {
  return (
    <Stroke transform={`translate(${x} ${y})`} d="m-3-1.500 3 3 3-3" stroke={C.muted} width={1.3} />
  )
}

/** The middle column: a new thread's composer, and then the thread it starts. */
function Main({ t }: { t: number }) {
  const left = W.side + 20
  const width = W.width - W.side - 40
  const middle = left + width / 2
  const sent = settle(t, T.send + 0.02, 0.08)
  const typed = ASK.slice(0, Math.max(0, Math.floor((t - T.type) / 0.033)))
  const field = mix(sent, 186, W.height - 62)
  const bubble = 278
  const ready = sent < 0.5 ? typed.length > 0 : true
  return (
    <g>
      <rect x={left} y={9} width={width} height={34} rx={17} fill={C.page} stroke={C.rule} />
      <Stroke
        transform={`translate(${left + 19} 25)`}
        d="M4.800 0A4.800 4.800 0 1 1-4.800 0 4.800 4.800 0 0 1 4.800 0zM3.500 3.500l3.500 3.500"
        stroke={C.muted}
      />
      <Text x={left + 34} y={31} size={14.5} fill={C.muted}>
        Search
      </Text>
      {["⌘", "K"].map((key, i) => (
        <g key={key} transform={`translate(${left + width - 56 + i * 23} 17)`}>
          <rect width={20} height={18} rx={4.5} fill={C.surface} stroke={C.edge} />
          <Text x={10} y={13.5} size={12} weight={500} anchor="middle" fill={C.muted}>
            {key}
          </Text>
        </g>
      ))}
      <g opacity={1 - clamp(sent * 1.8)}>
        <Text x={middle} y={160} size={26} weight={600} anchor="middle">
          Let's get started
        </Text>
        <Stroke
          transform={`translate(${left + 23} 249)`}
          d="M-6-3.500a1.500 1.500 0 0 1 1.500-1.500h3l1.500 1.500h4.500a1.500 1.500 0 0 1 1.500 1.500v5a1.500 1.500 0 0 1-1.500 1.500h-9A1.500 1.500 0 0 1-6 3z"
          stroke={C.muted}
          width={1.2}
        />
        <Text x={left + 35} y={254} size={13} fill={C.muted}>
          storefront
        </Text>
        <Chevron x={left + 104} y={249} />
        <Text x={left + width - 152} y={254} size={13} anchor="end" fill={C.muted}>
          Codex
        </Text>
        <Chevron x={left + width - 142} y={249} />
        <Text x={left + width - 26} y={254} size={13} anchor="end" fill={C.muted}>
          Default model
        </Text>
        <Chevron x={left + width - 16} y={249} />
      </g>
      <g opacity={clamp(sent * 1.4 - 0.3)} transform={`translate(0 ${mix(sent, 24, 0)})`}>
        <rect
          x={left + width - bubble}
          y={66}
          width={bubble}
          height={42}
          rx={18}
          fill={C.surface}
        />
        <Text x={left + width - bubble / 2} y={92} size={14.5} anchor="middle">
          {ASK}
        </Text>
        <rect
          x={left}
          y={W.height - 114}
          width={width}
          height={44}
          rx={22}
          fill={C.page}
          stroke={C.rule}
        />
        <Spinner x={left + 22} y={W.height - 92} t={t} r={6} />
        <Text x={left + 38} y={W.height - 87} size={15} weight={500}>
          Working
        </Text>
      </g>
      <g transform={`translate(${left} ${field})`}>
        <rect width={width} height={46} rx={23} fill={C.surface} stroke={C.rule} />
        <Text x={18} y={28} size={14.5} fill={typed && sent < 0.5 ? C.ink : C.muted}>
          {sent > 0.5 ? "Message" : typed || "Message Codex"}
        </Text>
        <circle cx={width - 23} cy={23} r={15} fill={ready ? C.ink : C.raised} />
        {sent > 0.5 ? (
          <rect x={width - 27.5} y={18.5} width={9} height={9} rx={2} fill={C.page} />
        ) : (
          <Stroke
            transform={`translate(${width - 23} 23)`}
            d="M0 5.500v-11M-4.500-1l4.500-4.500 4.500 4.500"
            stroke={ready ? C.page : C.muted}
          />
        )}
      </g>
    </g>
  )
}

const ICONS = {
  "Rename…": "M-5 5l.8-3.200L3-5.500 5.500-3-1.800 4.200z",
  Pin: "M-2.500-6h5M-1.700-6v4L-4 1.500h8L1.700-2v-4M0 1.500V6.500",
  "Mark as Unread": "M3.500 0A3.500 3.500 0 1 1-3.500 0 3.500 3.500 0 0 1 3.500 0z",
  Archive: "M-6-5H6v3H-6zM-5-2v7H5v-7M-1.800.8h3.600",
  "Delete…": "M-5.500-4h11M-2-4v-1.800h4V-4M-4.300-4l.7 9.800h7.200L4.300-4",
} as const
type Item = keyof typeof ICONS
const MENU = { width: 168, row: 27, pad: 6 }
/** A menu's items: Mark as Unread is offered only for a thread that has been read. */
const items = (read: boolean): readonly Item[] =>
  read
    ? ["Rename…", "Pin", "Mark as Unread", "Archive", "Delete…"]
    : ["Rename…", "Pin", "Archive", "Delete…"]
const itemY = (list: readonly Item[], item: Item) => {
  const i = list.indexOf(item)
  return MENU.pad + i * MENU.row + (item === "Delete…" ? 9 : 0)
}

/** A row's own menu, at the pointer. */
function Menu({
  t,
  x,
  y,
  open,
  pick,
  chosen,
  read,
}: {
  t: number
  x: number
  y: number
  open: number
  pick: number
  chosen: Item
  read: boolean
}) {
  const shown = clamp(during(t, open, pick + 0.1, 0.03))
  if (shown < 0.01) return null
  const list = items(read)
  const height = MENU.pad * 2 + list.length * MENU.row + 9
  const over = approach(t, pick - 0.22, 0.02)
  const rule = MENU.pad + (list.length - 1) * MENU.row + 4.5
  return (
    <g opacity={shown} transform={`translate(${x} ${y})`}>
      <rect
        x={-1}
        y={3}
        width={MENU.width + 2}
        height={height + 2}
        rx={13}
        fill={C.ink}
        opacity={0.07}
      />
      <rect width={MENU.width} height={height} rx={12} fill={C.page} stroke={C.edge} />
      <rect
        x={5}
        y={itemY(list, chosen)}
        width={MENU.width - 10}
        height={MENU.row}
        rx={7}
        fill={C.lime}
        opacity={over}
      />
      <path d={`M14 ${rule}H${MENU.width - 14}`} stroke={C.rule} />
      {list.map((item) => (
        <g key={item} transform={`translate(0 ${itemY(list, item) + MENU.row / 2})`}>
          <Stroke
            transform="translate(21 0)"
            d={ICONS[item]}
            width={1.2}
            {...(item === "Mark as Unread" ? { fill: C.ink } : {})}
          />
          <Text x={36} y={5} size={14.5}>
            {item}
          </Text>
        </g>
      ))}
    </g>
  )
}

const ALERT = { width: 312, height: 192 }

/** The rename alert. The old title is selected, and the first key replaces it. */
function Alert({ t, x, y }: { t: number; x: number; y: number }) {
  const p = clamp(during(t, T.rename + 0.12, T.renamed + 0.08, 0.05))
  if (p < 0.01) return null
  const typed = NAME.slice(0, Math.max(0, Math.floor((t - T.name) / 0.045)))
  const { width, height } = ALERT
  return (
    <g
      opacity={p}
      transform={`translate(${x} ${y}) scale(${mix(p, 0.96, 1)}) translate(${-width / 2} ${-height / 2})`}
    >
      <rect
        x={-1}
        y={5}
        width={width + 2}
        height={height + 3}
        rx={21}
        fill={C.ink}
        opacity={0.08}
      />
      <rect width={width} height={height} rx={20} fill={C.page} stroke={C.edge} />
      <Text x={20} y={33} size={17} weight={600}>
        Rename thread
      </Text>
      <Text x={20} y={56} size={14}>
        The title is local to this app; the runtime's
      </Text>
      <Text x={20} y={74} size={14}>
        own history is not changed.
      </Text>
      <rect
        x={20}
        y={90}
        width={width - 40}
        height={32}
        rx={8}
        fill={C.page}
        stroke={C.ink}
        strokeWidth={1.5}
      />
      {typed ? null : <rect x={27} y={96} width={256} height={20} rx={3} fill={C.lime} />}
      <Text x={30} y={111} size={14.5}>
        {typed || ASK}
      </Text>
      {typed && typed.length < NAME.length ? (
        <rect x={31 + typed.length * 6.75} y={97} width={1.5} height={18} fill={C.ink} />
      ) : null}
      <Button x={20} y={140} width={132} tone="secondary">
        Cancel
      </Button>
      <Button x={160} y={140} width={132} tone="primary" press={pressed(t, T.renamed)}>
        Rename
      </Button>
    </g>
  )
}

function KeyCap({
  x,
  y,
  width,
  children,
}: {
  x: number
  y: number
  width: number
  children: string
}) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect width={width} height={19} rx={4.5} fill={C.surface} stroke={C.edge} />
      <Text x={width / 2} y={14} size={12} weight={500} anchor="middle" fill={C.muted}>
        {children}
      </Text>
    </g>
  )
}

/** The palette, with what a typed title finds. */
function Palette({ t, cut }: { t: number; cut: Cut }) {
  const { x, y, width } = cut.palette
  const p = clamp(during(t, T.palette, T.back, 0.05))
  if (p < 0.01) return null
  const typed = QUERY.slice(0, Math.max(0, Math.floor((t - T.query) / 0.05)))
  const found = settle(t, T.query + 0.3, 0.06)
  const row = 36
  const height = 44 + (16 + 3 * row + 42) * found
  // The caption gives way to the value at the row's end.
  const place = cut.wide ? "storefront · Codex" : "storefront…"
  const rows = [
    { before: "Flaky ", after: " test", note: place, end: "Working", at: 151 },
    { before: "Review ", after: " copy", note: place, end: "Archived", at: 163 },
    { before: "Use as message", after: "", note: "Puts the search text in the…", end: "", at: 134 },
  ]
  return (
    <g opacity={p} transform={`translate(${x} ${y + mix(p, -6, 0)})`}>
      <rect
        x={-1}
        y={6}
        width={width + 2}
        height={height + 4}
        rx={20}
        fill={C.ink}
        opacity={0.08}
      />
      <rect width={width} height={height} rx={18} fill={C.page} stroke={C.edge} />
      <Stroke
        transform="translate(24 21)"
        d="M5 0A5 5 0 1 1-5 0 5 5 0 0 1 5 0zM3.700 3.700l3.800 3.800"
        stroke={C.muted}
      />
      <Text x={42} y={27.5} size={16} fill={typed ? C.ink : C.muted}>
        {typed ||
          (cut.wide
            ? "Search threads, environments, and commands"
            : "Search threads, environments, and com…")}
      </Text>
      <KeyCap x={width - 48} y={12.5} width={32}>
        esc
      </KeyCap>
      <path d={`M0 44H${width}`} stroke={C.rule} />
      {found > 0.05 ? (
        <g opacity={approach(found, 0.3, 0.2)}>
          {rows.map(({ before, after, note, end, at }, i) => (
            <g key={before} transform={`translate(8 ${52 + i * row})`}>
              {i ? null : <rect width={width - 16} height={row} rx={8} fill={C.lime} />}
              {i === 0 ? <Spinner x={17} y={row / 2} t={t} onLime /> : null}
              {i === 1 ? <FinishedMark x={17} y={row / 2} /> : null}
              {i === 2 ? (
                <Stroke
                  transform={`translate(17 ${row / 2})`}
                  d="M-5-5H5a1.500 1.500 0 0 1 1.500 1.500V2A1.500 1.500 0 0 1 5 3.500H-1L-4 6V3.500H-5A1.500 1.500 0 0 1-6.500 2V-3.500A1.500 1.500 0 0 1-5-5z"
                  stroke={C.muted}
                  width={1.2}
                />
              ) : null}
              <Text x={32} y={23} size={14.5}>
                {before}
                {i < 2 ? <tspan fontWeight={600}>{QUERY}</tspan> : null}
                {after}
              </Text>
              <Text x={32 + at} y={23} size={13} fill={i ? C.muted : C.ink}>
                {i === 2 && cut.wide ? "Puts the search text in the draft; nothing is sent" : note}
              </Text>
              <Text
                x={width - 16 - (i < 2 ? 22 : 8)}
                y={23}
                size={13}
                anchor="end"
                fill={i ? C.muted : C.ink}
              >
                {end}
              </Text>
              {i < 2 ? (
                <Stroke
                  transform={`translate(${width - 28} ${row / 2})`}
                  d="m-1.500-3 3 3-3 3"
                  stroke={C.strong}
                  width={1.3}
                />
              ) : null}
            </g>
          ))}
        </g>
      ) : null}
      <g transform={`translate(0 ${height - 42})`} opacity={approach(found, 0.5, 0.15)}>
        <path d={`M0 0H${width}`} stroke={C.rule} />
        <g>
          {cut.wide ? (
            <Text x={16} y={26} size={13} fill={C.muted}>
              storefront · Codex · Default
            </Text>
          ) : (
            <Text x={16} y={26} size={13} fill={C.muted}>
              storefront · Codex · D…
            </Text>
          )}
          <Text x={width - 170} y={26} size={13} anchor="end" fill={C.muted}>
            Actions
          </Text>
          <KeyCap x={width - 162} y={11.5} width={24}>
            ⇥
          </KeyCap>
          <Text x={width - 48} y={26} size={13} anchor="end">
            Open thread
          </Text>
          <KeyCap x={width - 40} y={11.5} width={24}>
            ↩
          </KeyCap>
        </g>
      </g>
    </g>
  )
}

const menuAt = (y: number) => ({ x: 92, y: y + 18 })
const itemAt = (menu: { x: number; y: number }, read: boolean, item: Item) => ({
  x: menu.x + 134,
  y: menu.y + itemY(items(read), item) + 15,
})

function Scene({ t, cut }: { t: number; cut: Cut }) {
  const move = settle(t, T.send + 0.25, 0.13)
  const camera = {
    x: mix(move, cut.main.x, cut.side.x),
    y: mix(move, cut.main.y, cut.side.y),
    zoom: mix(move, cut.main.zoom, cut.side.zoom),
  }
  const world = (x: number, y: number) =>
    [camera.x + x * camera.zoom, camera.y + y * camera.zoom] as const
  const after = (x: number, y: number) =>
    [cut.side.x + x * cut.side.zoom, cut.side.y + y * cut.side.zoom] as const
  const before = (x: number, y: number) =>
    [cut.main.x + x * cut.main.zoom, cut.main.y + y * cut.main.zoom] as const
  const rename = menuAt(places(T.renameMenu).working)
  const pin = menuAt(places(T.pinMenu).quiet[2] ?? 0)
  // Near the window's foot a menu opens upwards.
  const pinMenu = { x: pin.x, y: pin.y - 8 - MENU.pad * 2 - 5 * MENU.row - 9 }
  const archive = menuAt(places(T.archiveMenu).finished)
  const renameItem = itemAt(rename, false, "Rename…")
  const pinItem = itemAt(pinMenu, true, "Pin")
  const archiveItem = itemAt(archive, false, "Archive")
  const alert = cut.alert
  const modal = clamp(during(t, T.rename + 0.12, T.renamed + 0.08, 0.05))
  return (
    <g>
      <g transform={`translate(${camera.x} ${camera.y}) scale(${camera.zoom})`}>
        <clipPath id="window">
          <rect width={W.width} height={W.height} rx={14} />
        </clipPath>
        <g clipPath="url(#window)">
          <rect width={W.width} height={W.height} fill={C.page} />
          <Main t={t} />
          <Sidebar t={t} />
          <rect width={W.width} height={W.height} fill={C.ink} opacity={0.05 * modal} />
        </g>
        <rect width={W.width} height={W.height} rx={14} fill="none" stroke={C.edge} />
        <Menu t={t} {...rename} open={T.renameMenu} pick={T.rename} chosen="Rename…" read={false} />
        <Menu t={t} {...pinMenu} open={T.pinMenu} pick={T.pin} chosen="Pin" read />
        <Menu
          t={t}
          {...archive}
          open={T.archiveMenu}
          pick={T.archive}
          chosen="Archive"
          read={false}
        />
      </g>
      <Alert t={t} {...alert} />
      <Keys t={t} {...cut.keys} letter="K" at={T.keys + 0.25} />
      <Palette t={t} cut={cut} />
      <Hand
        t={t}
        stops={[
          [0, ...world(W.width * 0.9, W.height + 60)],
          [T.send - 0.5, ...before(W.width - 45, 212)],
          [T.send + 0.4, ...after(rename.x, rename.y)],
          [T.renameMenu + 0.15, ...after(renameItem.x, renameItem.y)],
          [T.rename + 0.5, alert.x + 100, alert.y + 62],
          [T.renamed + 0.25, ...after(pin.x, pin.y - 2)],
          [T.pinMenu + 0.12, ...after(pinItem.x, pinItem.y)],
          [T.pin + 0.3, ...after(archive.x, archive.y)],
          [T.archiveMenu + 0.12, ...after(archiveItem.x, archiveItem.y)],
        ]}
        presses={[
          T.send,
          T.renameMenu,
          T.rename,
          T.renamed,
          T.pinMenu,
          T.pin,
          T.archiveMenu,
          T.archive,
        ]}
        out={T.archive + 0.3}
      />
    </g>
  )
}

export function Organized({ l }: { l: Clip }) {
  const t = useCurrentFrame() / useVideoConfig().fps
  const cut: Cut = cuts[l.id]
  const back = settle(t, T.back, 0.1)
  return (
    <Stage width={l.frame.width} height={l.frame.height}>
      {back < 0.995 ? <Scene t={t} cut={cut} /> : null}
      {back > 0.005 ? (
        <g opacity={back}>
          <rect width={l.frame.width} height={l.frame.height} fill={C.surface} />
          <Scene t={0} cut={cut} />
        </g>
      ) : null}
    </Stage>
  )
}
