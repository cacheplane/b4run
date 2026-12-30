import { C, Text } from "../../kit"
import { clamp, mix, settle } from "../../motion"
import { APP, Glyph, type State, StateMark } from "./marks"
import { pressed, SIDE, SIDEBAR, TOP, WindowLights } from "./window"

/**
 * The Mac's thread list, by b4app's SidebarMetrics.mac: the two buttons over the tiles
 * (SidebarActions), the three counts (SidebarTiles), then the cards, the threads that finished,
 * the ones at work and the rest (SidebarLayout, "Needs you first").
 */

/** What a card asks and offers: CardContent. */
export interface Ask {
  /** The runtime's own reason for a command, else "Wants to run a command." */
  readonly words: string
  /** At most 24 characters a line and two lines, or the app offers Review, not Allow once. */
  readonly command?: readonly string[]
  /** Codex names the folder a command runs in; Claude Code does not. */
  readonly directory?: string
}
export interface Thread {
  readonly id: string
  readonly title: string
  readonly state: State
  /** With `state: "approve"`: the thread is a card. */
  readonly ask?: Ask
}
/** The threads from a moment on, in the app's order within a state: newest activity first. */
export interface Moment {
  readonly at: number
  readonly threads: readonly Thread[]
}

/** Where the list starts: the top row, New thread, the tiles and the gap under them. */
const ACTIONS = TOP
const TILES = ACTIONS + 32 + 8
export const LIST = TILES + 55 + 12

const cardHeight = ({ command, directory }: Ask) =>
  10 +
  18 +
  2 +
  16 +
  (command ? 4 + command.length * 14 + 8 : 0) +
  (directory ? 17 : 0) +
  8 +
  24 +
  10

interface Item {
  readonly key: string
  readonly thread: Thread
  readonly y: number
  readonly height: number
}

/** SidebarLayout.build, "Needs you first". A row that changes state is another row. */
export function arrange(threads: readonly Thread[]): readonly Item[] {
  const items: Item[] = []
  let y = LIST
  const add = (group: readonly Thread[], gap: number, between: number) => {
    if (!group.length) return
    if (items.length) y += gap
    group.forEach((thread, i) => {
      if (i) y += between
      const height = thread.ask ? cardHeight(thread.ask) : 30
      items.push({ key: `${thread.id}-${thread.ask ? "card" : thread.state}`, thread, y, height })
      y += height
    })
  }
  const rows = (state: State) => threads.filter((thread) => thread.state === state && !thread.ask)
  const cards = threads.filter((thread) => thread.ask)
  add(cards, 0, 6)
  const finished = rows("finished")
  add(finished, 8, 1)
  add(rows("working"), finished.length || !cards.length ? 14 : 8, 1)
  add(rows("quiet"), 14, 1)
  return items
}

const easeOut = (p: number) => 1 - (1 - clamp(p)) ** 3

export function Sidebar({
  t,
  spin = t,
  moments,
  selected,
  press,
  height,
}: {
  t: number
  spin?: number
  moments: readonly Moment[]
  /** The open thread's id. */
  selected?: string
  /** When Allow once is pressed. Its answer is on its way until the next moment. */
  press?: number
  height: number
}) {
  const index = Math.max(0, moments.filter(({ at }) => at <= t).length - 1)
  const now = moments[index]
  if (!now) return null
  const since = index ? t - now.at : 9
  const before = arrange(moments[index - 1]?.threads ?? [])
  const items = arrange(now.threads)
  // SidebarMotion: heights over 0.32 s and fades over 0.24 s, both easing out.
  const moved = easeOut(since / 0.32)
  const faded = easeOut(since / 0.24)
  const count = (state: State) => now.threads.filter((thread) => thread.state === state).length
  return (
    <g>
      <rect width={SIDEBAR} height={height} fill={C.surface} />
      <path d={`M${SIDEBAR - 0.5} 0V${height}`} stroke={C.rule} />
      <WindowLights />
      <Glyph x={SIDEBAR - 20} y={26} name="sidebar" stroke={C.ink} />
      <g transform={`translate(${SIDE} ${ACTIONS})`}>
        <rect width={178} height={32} rx={10} fill={C.raised} />
        <Glyph x={16.5} y={16} name="plus" stroke={C.ink} />
        <Text x={31} y={20.5} size={13} weight={500}>
          New thread
        </Text>
        <Text x={168} y={20} size={10.5} mono anchor="end" fill={C.muted}>
          ⌘N
        </Text>
        <rect x={184} width={32} height={32} rx={10} fill={C.raised} />
        <Glyph x={200} y={16} name="lines" />
      </g>
      {(["approve", "working", "finished"] as const).map((state, i) => {
        const n = count(state)
        return (
          <g key={state} transform={`translate(${SIDE + i * 74} ${TILES})`}>
            <rect width={68} height={55} rx={10} fill={C.raised} />
            <StateMark x={16} y={20} state={state} spin={n ? spin : 0} />
            <Text x={28} y={26} size={18} weight={600} fill={n ? C.ink : APP.subtle}>
              {n}
            </Text>
            <Text x={10} y={44} size={10.5} fill={C.muted}>
              {{ approve: "Need you", working: "Working", finished: "Finished" }[state]}
            </Text>
          </g>
        )
      })}
      {since < 0.4
        ? before
            .filter(({ key }) => !items.some((item) => item.key === key))
            .map((item) => (
              <Entry
                key={item.key}
                item={item}
                t={t}
                spin={spin}
                selected={selected}
                press={press}
                height={item.thread.ask ? item.height * (1 - moved) : item.height}
                opacity={item.thread.ask ? 1 - faded : 0}
              />
            ))
        : null}
      {items.map((item) => {
        const from = before.find(({ key }) => key === item.key)
        const enters = index > 0 && !from
        return (
          <Entry
            key={item.key}
            item={{ ...item, y: from && index ? mix(moved, from.y, item.y) : item.y }}
            t={t}
            spin={spin}
            selected={selected}
            press={press}
            height={enters ? item.height * moved : item.height}
            opacity={enters ? faded : 1}
          />
        )
      })}
    </g>
  )
}

function Entry({
  item,
  t,
  spin,
  selected,
  press,
  height,
  opacity,
}: {
  item: Item
  t: number
  spin: number
  selected: string | undefined
  press: number | undefined
  height: number
  opacity: number
}) {
  const { thread, y } = item
  if (opacity <= 0) return null
  const id = `entry-${item.key}`
  const cut = height < item.height - 0.1
  return (
    <g opacity={opacity} transform={`translate(0 ${y})`}>
      {cut ? (
        <clipPath id={id}>
          <rect y={-2} width={SIDEBAR} height={height + 2} />
        </clipPath>
      ) : null}
      <g {...(cut ? { clipPath: `url(#${id})` } : {})}>
        {thread.ask ? (
          <Card
            thread={thread}
            ask={thread.ask}
            t={t}
            spin={spin}
            press={press}
            height={item.height}
          />
        ) : (
          <>
            {thread.id === selected ? (
              <rect x={4} width={SIDEBAR - 8} height={30} rx={8} fill={C.raised} />
            ) : null}
            <Text x={SIDE} y={19.5} size={13}>
              {thread.title}
            </Text>
            <StateMark x={SIDEBAR - SIDE - 6} y={15} state={thread.state} spin={spin} />
          </>
        )}
      </g>
    </g>
  )
}

/** Where the middle of a card's Allow once is, from the card's top. */
export const allowOnce = (ask: Ask) => ({ x: SIDE + 10 + 40, y: cardHeight(ask) - 10 - 12 })

/** SidebarCard: the title, the ask, the command in its chip, the answers and Hide. */
function Card({
  thread,
  ask,
  t,
  spin,
  press,
  height,
}: {
  thread: Thread
  ask: Ask
  t: number
  spin: number
  press: number | undefined
  height: number
}) {
  const width = SIDEBAR - SIDE * 2
  const chip = 50
  const lines = ask.command ?? []
  const columns = Math.max(0, ...lines.map((line) => line.length))
  const directory = chip + (lines.length ? lines.length * 14 + 8 + 3 : 0)
  const buttons = height - 34
  // The pressed answer keeps its progress until the card leaves (CardCapsule).
  const awaits = press !== undefined && t >= press
  const allow = awaits ? 94 : 80
  const down = pressed(t, press)
  return (
    <g transform={`translate(${SIDE} 0)`}>
      <linearGradient id="asks" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor={APP.asks} />
        <stop offset=".5" stopColor={APP.asks} stopOpacity={0.38} />
        <stop offset="1" stopColor={APP.asks} stopOpacity={0.14} />
      </linearGradient>
      <rect
        x={0.5}
        y={0.5}
        width={width - 1}
        height={height - 1}
        rx={10}
        fill={C.page}
        stroke="#0000001a"
      />
      <rect
        x={0.5}
        y={0.5}
        width={width - 1}
        height={height - 1}
        rx={10}
        fill="none"
        stroke="url(#asks)"
        strokeWidth={1.25}
      />
      <Text x={10} y={23.5} size={13} weight={500}>
        {thread.title}
      </Text>
      <Text x={10} y={42} size={11.5} fill={C.muted}>
        {ask.words}
      </Text>
      {lines.length ? (
        <rect
          x={10}
          y={chip}
          width={columns * 6.3 + 12}
          height={lines.length * 14 + 8}
          rx={6}
          fill={C.surface}
        />
      ) : null}
      {lines.map((line, i) => (
        <Text key={line} x={16} y={chip + 14.5 + i * 14} size={10.5} mono>
          {line}
        </Text>
      ))}
      {ask.directory ? (
        <Text x={10} y={directory + 10.5} size={10.5} fill={APP.subtle}>
          {`in ${ask.directory}`}
        </Text>
      ) : null}
      <g transform={`translate(10 ${buttons})`}>
        <rect width={allow} height={24} rx={12} fill={C.ink} opacity={1 - 0.25 * down} />
        {awaits ? (
          <path
            transform={`translate(15 12) rotate(${spin * 400})`}
            d="M0-4A4 4 0 1 1-4 0"
            fill="none"
            stroke={C.page}
            strokeWidth={1.4}
            strokeLinecap="round"
          />
        ) : null}
        <Text
          x={allow / 2 + (awaits ? 7 : 0)}
          y={16}
          size={11.5}
          weight={500}
          fill={C.page}
          anchor="middle"
        >
          Allow once
        </Text>
        <rect x={allow + 4} width={46} height={24} rx={12} fill={C.raised} />
        <Text x={allow + 27} y={16} size={11.5} weight={500} anchor="middle">
          Deny
        </Text>
        <Text x={width - 20} y={16} size={11.5} weight={500} fill={C.muted} anchor="end">
          Hide
        </Text>
      </g>
    </g>
  )
}

/** What a row says when the pointer rests on it: PopoverContent, drawn by SidebarPopover. */
export interface Peek {
  readonly state: State
  /** "Working for 2 min", "Replied 3 min ago". */
  readonly status: string
  readonly title: string
  readonly body: readonly string[]
  /** "support-bot · Codex": the project, where the thread has one, and the connection's name. */
  readonly footer: string
}
/** Its place beside the row whose top is `rowY` (PopoverPlacement: 18 pt on, 7 pt up). */
export const PEEK = { x: SIDEBAR - 4 + 18, width: 256, rise: 7 }

export function Popover({
  peek,
  y,
  spin,
  opacity = 1,
}: {
  peek: Peek
  y: number
  spin: number
  opacity?: number
}) {
  const archives = peek.state !== "working"
  const footer = 46 + 4 + peek.body.length * 17 + 8
  const height = footer + 14 + (archives ? 34 : 0) + 12
  return (
    <g opacity={opacity} transform={`translate(${PEEK.x} ${y})`}>
      <filter id="peek-shadow" x="-20%" y="-20%" width="140%" height="160%">
        <feGaussianBlur stdDeviation={7} />
      </filter>
      <rect
        x={4}
        y={8}
        width={PEEK.width - 8}
        height={height}
        rx={12}
        fill="#00000026"
        filter="url(#peek-shadow)"
      />
      <path d={`M.5 16.500-5 22 .5 27.500`} fill={C.page} stroke="#0000001f" strokeWidth={1} />
      <rect
        width={PEEK.width}
        height={height}
        rx={12}
        fill={C.page}
        stroke="#0000001f"
        strokeWidth={1}
      />
      <path d="M1 17.500-3.500 22 1 26.500z" fill={C.page} />
      <StateMark x={20} y={19} state={peek.state} spin={spin} />
      <Text x={32} y={23} size={11} fill={APP.subtle}>
        {peek.status}
      </Text>
      <Text x={14} y={42} size={13} weight={600}>
        {peek.title}
      </Text>
      {peek.body.map((line, i) => (
        <Text key={line} x={14} y={62.5 + i * 17} size={12} fill={C.muted}>
          {line}
        </Text>
      ))}
      <Text x={14} y={footer + 11} size={11} fill={APP.subtle}>
        {peek.footer}
      </Text>
      {archives ? (
        <g transform={`translate(14 ${footer + 24})`}>
          <rect width={64} height={24} rx={12} fill={C.raised} />
          <Text x={32} y={16} size={11.5} weight={500} anchor="middle">
            Archive
          </Text>
        </g>
      ) : null}
    </g>
  )
}

/** Peeks one after another, each beside its row: the first opens, and it moves on to the next. */
export function Peeks({
  t,
  spin = t,
  peeks,
  close,
}: {
  t: number
  spin?: number
  peeks: readonly { readonly at: number; readonly rowY: number; readonly peek: Peek }[]
  close: number
}) {
  const index = peeks.filter(({ at }) => at <= t).length - 1
  const now = peeks[index]
  if (!now || t > close + 0.4) return null
  const last = peeks[index - 1] ?? now
  const y = mix(easeOut((t - now.at) / 0.16), last.rowY, now.rowY) - PEEK.rise
  const shown = settle(t, peeks[0]?.at ?? 0, 0.04) - settle(t, close, 0.04)
  return <Popover peek={now.peek} y={y} spin={spin} opacity={shown} />
}
