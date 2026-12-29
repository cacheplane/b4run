import { C, FileGlyph, Folder, Lights, paint, Pointer, Stroke, SyncBadge, Text } from "./kit"
import type { Layout } from "./layout"
import { approach, follow, mix, settle } from "./motion"
import { T } from "./timing"

const AGENTS = [
  "docs-agent",
  "flight-planner",
  "release-notes",
  "research",
  "support-bot",
  "triage",
] as const
const OPENED = 4

interface Row {
  readonly name: string
  readonly kind: string
  readonly depth: number
  /** Which folder's opening reveals it, from T.expand. */
  readonly after?: number
  readonly folder?: "open" | "closed"
}
/** The layout `create b4-app` writes, plus the files the home page and the film add to it. */
const ROWS: readonly Row[] = [
  { name: "AGENTS.md", kind: "Markdown", depth: 0 },
  { name: "b4.config.ts", kind: "TypeScript", depth: 0 },
  { name: "package.json", kind: "JSON", depth: 0 },
  { name: "src", kind: "Folder", depth: 0, folder: "open" },
  { name: "app", kind: "Folder", depth: 1, after: 0, folder: "open" },
  { name: "hello", kind: "Folder", depth: 2, after: 1, folder: "open" },
  { name: "index.ts", kind: "TypeScript", depth: 3, after: 2 },
  { name: "memory.ts", kind: "TypeScript", depth: 3, after: 2 },
  { name: "plan.md", kind: "Markdown", depth: 3, after: 2 },
  { name: "skills", kind: "Folder", depth: 3, after: 2, folder: "closed" },
  { name: "tools", kind: "Folder", depth: 3, after: 2, folder: "open" },
  { name: "greet.ts", kind: "TypeScript", depth: 4, after: 3 },
  { name: "refundOrder.ts", kind: "TypeScript", depth: 4, after: 3 },
  { name: "lib", kind: "Folder", depth: 1, after: 0, folder: "closed" },
]
const FILE = 6
const NEW = 12
/** The rows that sync after a save, in the order they finish: the files, then up the tree. */
const SYNCING = [FILE, NEW, 10, 5, 4, 3]
/** With tools open the list is taller than the window, so it stands scrolled by two rows. */
const SCROLL = 2
/** The bar along the foot of the window. */
const FOOT = 28

const metrics = (l: Layout) => {
  const wide = l.id === "wide"
  const left = wide ? 192 : 0
  return {
    wide,
    left,
    bar: 52,
    columns: wide ? 3 : 2,
    cell: { width: (l.window.width - left) / (wide ? 3 : 2), height: wide ? 176 : 124 },
    row: wide ? 28 : 30,
    top: wide ? 68 : 56,
    /** A row's sync badge. */
    badge: 8,
  }
}

const expand = (t: number, after: number | undefined) =>
  after === undefined ? 1 : settle(t, T.expand[after] ?? 0, 0.06)

const rowTop = (t: number, l: Layout, index: number) => {
  const { row, top } = metrics(l)
  const scrolled = t >= (T.expand[3] ?? 0) && t < T.back ? SCROLL * row : 0
  return top - scrolled + ROWS.slice(0, index).reduce((sum, { after }) => sum + expand(t, after), 0) * row
}

/** The agent file's row, which the editor grows out of and goes back to. */
export const fileRow = (l: Layout, t: number = T.edit) => rowAt(l, t, FILE)
/** The badges of the two files a save changed. */
export const changedBadges = (l: Layout) => [badgeAt(l, T.lift, FILE), badgeAt(l, T.lift, NEW)] as const

const rowX = (l: Layout, index: number) => {
  const { wide, left } = metrics(l)
  return left + (wide ? 40 : 32) + (ROWS[index]?.depth ?? 0) * (wide ? 24 : 20)
}
/** On the lower left corner of the row's icon. */
function badgeAt(l: Layout, t: number, index: number) {
  const { row, badge } = metrics(l)
  return { x: rowX(l, index), y: rowTop(t, l, index) + row / 2 + 6, r: badge }
}
/** 0 while a row is syncing and 1 when it is done. Everything is done but what a save changed. */
function synced(t: number, index: number) {
  const turn = SYNCING.indexOf(index)
  return turn < 0 || t < T.save || t >= T.back ? 1 : settle(t, T.settled + turn * T.ripple, 0.05)
}

function rowAt(l: Layout, t: number, index: number) {
  const { left, row } = metrics(l)
  return { x: left + 8, y: rowTop(t, l, index), width: l.window.width - left - 16, height: row }
}

const folderAt = (l: Layout, index: number) => {
  const { left, bar, columns, cell } = metrics(l)
  return {
    x: left + cell.width * ((index % columns) + 0.5),
    y: bar + cell.height * (Math.floor(index / columns) + 0.5) - 4,
  }
}

function Sidebar({ height }: { height: number }) {
  return (
    <g>
      <path d={`M0 0H192V${height}H0Z`} fill={C.surface} />
      <path d={`M192 0V${height}`} stroke={C.rule} />
      <Text x={20} y={80} size={14} weight={500} fill={C.muted}>
        Favorites
      </Text>
      {["Desktop", "Documents", "Downloads", "agents"].map((name, i) => (
        <g key={name} transform={`translate(0 ${96 + i * 32})`}>
          {name === "agents" ? (
            <rect x={8} width={176} height={32} rx={8} fill={C.raised} />
          ) : null}
          <FileGlyph x={20} y={16} kind="folder" />
          <Text x={44} y={21} size={16}>
            {name}
          </Text>
        </g>
      ))}
    </g>
  )
}

export function Finder({ t, l }: { t: number; l: Layout }) {
  const m = metrics(l)
  const { width, height } = l.window
  const opened = t >= T.back ? 0 : settle(t, T.open, 0.07)
  const picked = t >= T.back ? 0 : settle(t, T.select, 0.03)
  // Lime where the pointer chose the file, and grey behind the two files that changed.
  const changed = t >= T.save
  const lit = (i: number) =>
    changed
      ? i === FILE || i === NEW
        ? 1 - settle(t, T.lift, 0.1)
        : 0
      : i === FILE
        ? settle(t, T.selectFile, 0.03)
        : 0
  const working = changed && t < T.settled + (SYNCING.length - 1) * T.ripple + 0.1 && t < T.back
  const from = folderAt(l, OPENED)
  const scale = l.id === "wide" ? 1.2 : 0.92
  return (
    <g>
      <rect width={width} height={height} fill={C.page} />
      {m.wide ? <Sidebar height={height} /> : null}
      <Lights x={24} y={26} />
      <path d={`M${m.left} ${m.bar}H${width}`} stroke={C.rule} />
      <g transform={`translate(${m.wide ? m.left : 80} 0)`}>
        <Stroke d="m24 20-6 6 6 6" stroke={C.muted} />
        <Stroke d="m44 20 6 6-6 6" stroke={C.edge} />
        {["agents", "support-bot"].map((title, i) => (
          <Text
            key={title}
            x={72}
            y={32}
            size={17}
            weight={600}
            opacity={i === 0 ? 1 - approach(opened, 0, 0.1) : approach(opened, 0.35, 0.12)}
          >
            {title}
          </Text>
        ))}
      </g>
      <g transform={`translate(${width - 84} 26)`}>
        <rect
          x={mix(opened, -4, 28)}
          y={-14}
          width={32}
          height={28}
          rx={8}
          fill={C.raised}
        />
        <Stroke d="M6-6h5v5H6zM14-6h5v5h-5zM6 2h5v5H6zM14 2h5v5h-5z" width={1.25} />
        <Stroke d="M38-6h12M38 0h12M38 6h12" />
      </g>

      {opened < 0.98 ? (
        <g
          opacity={1 - approach(opened, 0, 0.12)}
          transform={`translate(${from.x} ${from.y}) scale(${1 + opened * 0.5}) translate(${-from.x} ${-from.y})`}
        >
          {AGENTS.map((name, i) => {
            const { x, y } = folderAt(l, i)
            const chosen = i === OPENED ? picked : 0
            const w = name.length * (m.wide ? 9 : 8.4) + 20
            return (
              <g key={name}>
                <Folder x={x} y={y - 12} scale={scale} selected={chosen} />
                <SyncBadge x={x - 40 * scale} y={y - 12 + 32 * scale} r={m.wide ? 13 : 12} />
                <rect
                  x={x - w / 2}
                  y={y + (m.wide ? 40 : 28)}
                  width={w}
                  height={28}
                  rx={8}
                  fill={C.lime}
                  opacity={chosen}
                />
                <Text
                  x={x}
                  y={y + (m.wide ? 59 : 47)}
                  size={m.wide ? 17 : 16}
                  weight={500}
                  anchor="middle"
                >
                  {name}
                </Text>
              </g>
            )
          })}
        </g>
      ) : null}

      {opened > 0.05 ? (
        <g opacity={approach(opened, 0.2, 0.12)}>
          {ROWS.map(({ name, kind, depth, after, folder }, i) => {
            const shown = expand(t, after)
            const y = rowTop(t, l, i) + (1 - opened) * 16
            if (shown < 0.02 || y < m.bar - 8) return null
            const x = rowX(l, i)
            const badge = badgeAt(l, t, i)
            const chosen = lit(i)
            const turn =
              folder === "open" ? settle(t, T.expand[depth] ?? 0, 0.05) * 90 : 0
            return (
              <g key={name} opacity={approach(shown, 0.4, 0.12)}>
                {chosen > 0 ? (
                  <rect
                    x={m.left + 8}
                    y={y}
                    width={width - m.left - 16}
                    height={m.row}
                    rx={8}
                    fill={changed ? C.raised : C.lime}
                    opacity={chosen}
                  />
                ) : null}
                {folder ? (
                  <Stroke
                    transform={`translate(${x - 14} ${y + m.row / 2}) rotate(${turn})`}
                    d="m-2-4 4 4-4 4"
                    stroke={C.muted}
                  />
                ) : null}
                {/* A size up from the sidebar's, so the badge leaves the icon readable. */}
                <g transform={`translate(${x} ${y + m.row / 2}) scale(1.3)`}>
                  <FileGlyph
                    x={0}
                    y={0}
                    kind={folder ? "folder" : "file"}
                    stroke={paint(chosen, C.strong, C.ink)}
                  />
                </g>
                <SyncBadge
                  {...badge}
                  y={badge.y + (1 - opened) * 16}
                  turn={(t - T.save) * 260}
                  done={synced(t, i)}
                />
                <Text x={x + 31} y={y + m.row / 2 + 6} size={17} weight={500}>
                  {name}
                </Text>
                <Text
                  x={width - 28}
                  y={y + m.row / 2 + 5}
                  size={15}
                  anchor="end"
                  fill={paint(chosen, C.muted, C.ink)}
                >
                  {kind}
                </Text>
              </g>
            )
          })}
        </g>
      ) : null}
      <rect x={m.left} y={height - FOOT} width={width - m.left} height={FOOT} fill={C.page} />
      <path d={`M${m.left} ${height - FOOT}H${width}`} stroke={C.rule} />
      <Text
        x={(m.left + width) / 2}
        y={height - FOOT / 2 + 5}
        size={15}
        weight={500}
        anchor="middle"
        fill={C.muted}
      >
        {working ? "Syncing 2 items…" : "Up to date"}
      </Text>
    </g>
  )
}

/** Comes in from below, opens the folder and the file, and leaves with the Finder. */
export function FinderPointer({ t, l }: { t: number; l: Layout }) {
  if (t < T.reach || t > T.edit + 0.6) return null
  const folder = folderAt(l, OPENED)
  const row = fileRow(l)
  const start = { x: l.window.width * 0.86, y: l.window.height + 60 }
  const file = { x: row.x + (l.id === "wide" ? 240 : 200), y: row.y + 12 }
  const press =
    [T.select, T.select + 0.16, T.selectFile, T.selectFile + 0.16].reduce(
      (sum, at) => sum + settle(t, at - 0.05, 0.014) - settle(t, at + 0.03, 0.03),
      0,
    )
  const away = settle(t, T.edit + 0.05, 0.12)
  return (
    <g opacity={1 - away}>
      <Pointer
        x={follow(t, [[0, start.x], [T.reach, folder.x + 6], [T.reachFile, file.x]], 0.15)}
        y={follow(t, [[0, start.y], [T.reach, folder.y - 4], [T.reachFile, file.y]], 0.16)}
        press={Math.min(1, press)}
      />
    </g>
  )
}
