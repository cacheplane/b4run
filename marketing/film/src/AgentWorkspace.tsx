import { C, Lights, paint, Pill, Pointer, Stroke, Text } from "./kit"
import type { Layout } from "./layout"
import { approach, during, mix, settle } from "./motion"

/** When the app does each thing, in seconds. The film that shows it says. */
export interface Moments {
  readonly synced: number
  readonly thread: number
  readonly type: number
  readonly typeKey: number
  readonly ask: number
  readonly stop: number
  readonly reachAllow: number
  readonly allow: number
  readonly reply: number
  readonly done: number
  readonly back: number
}
interface Props {
  readonly t: number
  readonly l: Layout
  readonly T: Moments
}

/**
 * Agent Workspace, redrawn, with its sidebar closed. Project sync's words are
 * b4app's own (ProjectSyncView and ProjectWatcher). The thread is the agent the
 * Mac runs from the project folder: the app does not open a thread on a preview.
 *
 * What a tool approval says is what the app says of a B4 agent's, over the field
 * (WorkCard, CardRequest and AgentProtocolRecovery): the kind of request, its
 * fields as they came, and Allow once and Deny. "Always allow" is not offered,
 * because the agent's file says `allowAlways: false`.
 */
const ASK = "Refund order 1042"
const REPLY = "Refunded $48.00 for order 1042."
const REQUEST = [
  'toolName = "refundOrder"',
  'argsPreview = "{\\"orderId\\":1042}"',
  'suggestedPattern = "refundOrder"',
] as const

/** The dot that came back with the result lands behind the words that report it. */
function Sync({ t, l, T }: Props) {
  const wide = l.id === "wide"
  const width = wide ? 528 : 336
  const height = wide ? 316 : 368
  const x = (l.window.width - width) / 2
  const y = (l.window.height - height) / 2
  const inset = wide ? 24 : 16
  const ready = t >= T.synced
  const mark = settle(t, T.synced - 0.02, 0.07)
  const state = ready ? "ready" : "building"
  const status = { y: wide ? 190 : 202 }
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect width={width} height={height} rx={16} fill={C.page} stroke={C.edge} />
      <Text x={inset} y={46} size={24} weight={600}>
        Project sync
      </Text>
      <Pill x={width - inset - 88} y={24} width={88} tone="outline" size={15}>
        Refresh
      </Pill>
      <Text x={inset} y={82} size={16} fill={C.muted}>
        {wide
          ? "Back up trusted B4 projects from this Mac to your Hub."
          : "Back up trusted B4 projects from this"}
      </Text>
      {wide ? null : (
        <Text x={inset} y={102} size={16} fill={C.muted}>
          Mac to your Hub.
        </Text>
      )}
      <rect
        x={inset}
        y={wide ? 104 : 124}
        width={width - inset * 2}
        height={wide ? 132 : 164}
        rx={12}
        fill={C.surface}
      />
      <g transform={`translate(${inset + 16} ${wide ? 0 : 20})`}>
        <Text x={0} y={142} size={18} weight={600}>
          ~/agents/support-bot
        </Text>
        {wide ? (
          <>
            <Pill x={280} y={120} width={84} tone="outline" size={15}>
              History…
            </Pill>
            <Pill x={372} y={120} width={76} tone="outline" size={15}>
              Pause…
            </Pill>
          </>
        ) : null}
        {wide ? (
          <>
            <rect x={193} y={168} width={180 * mark} height={32} rx={8} fill={C.lime} />
            <Text x={0} y={status.y} size={18} weight={600}>
              Saved · Generation 12 ·
            </Text>
            <Text x={200} y={status.y} size={18} weight={600}>
              {`Last preview · ${state}`}
            </Text>
            <Text x={0} y={218} size={16} fill={C.muted}>
              The Hub has this snapshot.
            </Text>
          </>
        ) : (
          <>
            <Text x={0} y={174} size={18} weight={600}>
              Saved · Generation 12 ·
            </Text>
            <rect x={-8} y={184} width={182 * mark} height={28} rx={8} fill={C.lime} />
            <Text x={0} y={204} size={18} weight={600}>
              {`Last preview · ${state}`}
            </Text>
            <Text x={0} y={242} size={16} fill={C.muted}>
              The Hub has this snapshot.
            </Text>
          </>
        )}
      </g>
      <g transform={`translate(${width - inset} ${height - 48})`}>
        <Pill x={-136} y={0} width={136} tone="ink" size={15}>
          Choose folder…
        </Pill>
        <Pill x={-212} y={0} width={68} size={15}>
          Done
        </Pill>
      </g>
    </g>
  )
}

/** Where the thread's column, its field and its card stand. */
const thread = (l: Layout) => {
  const wide = l.id === "wide"
  const width = wide ? 536 : 328
  const x = (l.window.width - width) / 2
  const field = l.window.height - (wide ? 68 : 72)
  const card = { small: 48, tall: wide ? 176 : 172, bottom: field - 8 }
  const inset = 44
  const button = { x: x + inset, y: card.bottom - 50, width: 104 }
  return { wide, width, x, field, card, inset, button, mono: wide ? 16 : 13 }
}

/** The Mac's card over the field: the turn at work, and what it stops to ask. */
function WorkCard({ t, l, T }: Props) {
  const { x, width, card, inset, button, mono, wide } = thread(l)
  const shown = during(t, T.ask + 0.05, T.reply - 0.05, 0.05)
  if (shown < 0.01) return null
  const asks = during(t, T.stop, T.allow + 0.12, 0.06)
  const asking = t >= T.stop && t < T.allow + 0.12
  const height = mix(asks, card.small, card.tall)
  const y = card.bottom - height
  const press = settle(t, T.allow - 0.05, 0.014) - settle(t, T.allow + 0.03, 0.03)
  return (
    <g opacity={shown} transform={`translate(0 ${mix(shown, 16, 0)})`}>
      <clipPath id={`card-${l.id}`}>
        <rect x={x} y={y} width={width} height={height} rx={22} />
      </clipPath>
      <rect
        x={x}
        y={y}
        width={width}
        height={height}
        rx={22}
        fill={C.page}
        stroke={paint(asks, C.rule, C.asks)}
        strokeWidth={mix(asks, 1, 1.5)}
      />
      <g clipPath={`url(#card-${l.id})`}>
        <g transform={`translate(${x + 24} ${y + 24})`}>
          {asking ? (
            <>
              <circle r={8} fill={C.ink} />
              <Stroke d="M-2-3v6M2-3v6" stroke={C.page} width={1.8} />
            </>
          ) : (
            <>
              <circle r={7} fill="none" stroke={C.edge} strokeWidth={2.5} />
              <path
                transform={`rotate(${(t - T.ask) * 300})`}
                d="M0-7A7 7 0 0 1 7 0"
                fill="none"
                stroke={C.lime}
                strokeWidth={2.5}
                strokeLinecap="round"
              />
            </>
          )}
        </g>
        <Text x={x + inset} y={y + 30} size={17} weight={500}>
          {asking ? "tool" : "Working"}
        </Text>
        {asking ? (
          <g opacity={approach(asks, 0.3, 0.15)}>
            {REQUEST.map((line, i) => (
              <Text key={line} x={x + inset} y={y + (wide ? 58 : 56) + i * 24} size={mono} mono>
                {line}
              </Text>
            ))}
            <g
              transform={`translate(${button.x + button.width / 2} ${y + card.tall - 34}) scale(${1 - 0.05 * press}) translate(${-button.width / 2} -16)`}
            >
              <Pill x={0} y={0} width={button.width} tone="ink" size={16}>
                Allow once
              </Pill>
            </g>
            <Text x={button.x + button.width + 18} y={y + card.tall - 28} size={16} weight={500} fill={C.muted}>
              Deny
            </Text>
          </g>
        ) : null}
      </g>
    </g>
  )
}

function Thread({ t, l, T }: Props) {
  const { wide, x, width, field } = thread(l)
  const right = x + width
  const asked = approach(t, T.ask, 0.06)
  const bubble = { width: 176, y: wide ? 60 : 72 }
  const answer = bubble.y + (wide ? 108 : 104)
  const shown = Math.max(0, Math.floor((t - T.reply) / 0.02))
  const typed = t < T.ask ? Math.max(0, Math.floor((t - T.type) / T.typeKey)) : 0
  const runs = t >= T.ask && t < T.done
  const ready = typed > 0 || runs
  return (
    <g>
      <g opacity={asked} transform={`translate(0 ${mix(asked, 24, 0)})`}>
        <rect
          x={right - bubble.width}
          y={bubble.y}
          width={bubble.width}
          height={44}
          rx={20}
          fill={C.surface}
        />
        <Text x={right - bubble.width / 2} y={bubble.y + 28} size={18} anchor="middle">
          {ASK}
        </Text>
      </g>
      {t >= T.reply ? (
        <>
          <Text x={x} y={answer + 8} size={wide ? 28 : 21} weight={500}>
            {REPLY.slice(0, shown)}
          </Text>
          <g opacity={approach(t, T.done, 0.06)}>
            <Stroke
              transform={`translate(${x + 7} ${answer + 40})`}
              d="m-5 0 3.500 3.500 6-7"
              stroke={C.muted}
            />
            <Text x={x + 22} y={answer + 46} size={16} fill={C.muted}>
              {`1 step · ${Math.round(T.done - T.ask)}s`}
            </Text>
          </g>
        </>
      ) : null}
      <WorkCard t={t} l={l} T={T} />
      <g transform={`translate(0 ${field})`}>
        <rect x={x} y={0} width={width} height={44} rx={22} fill={C.page} stroke={C.edge} />
        <Text x={x + 20} y={28} size={17} fill={typed ? C.ink : C.muted}>
          {typed ? ASK.slice(0, typed) : "Message"}
        </Text>
        <circle cx={right - 22} cy={22} r={14} fill={ready ? C.ink : C.raised} />
        {runs ? (
          <rect x={right - 26.5} y={17.5} width={9} height={9} rx={2} fill={C.page} />
        ) : (
          <Stroke
            transform={`translate(${right - 22} 22)`}
            d="M0 5.500v-11M-4.500-1l4.500-4.500 4.500 4.500"
            stroke={ready ? C.page : C.muted}
          />
        )}
      </g>
    </g>
  )
}

/** Comes in from below and presses Allow once. */
export function AllowPointer({ t, l, T }: Props) {
  if (t < T.reachAllow || t > T.back) return null
  const { button } = thread(l)
  const from = { x: l.window.width * 0.8, y: l.window.height + 60 }
  const to = { x: button.x + button.width - 10, y: button.y + 18 }
  const p = settle(t, T.reachAllow, 0.16)
  const press = settle(t, T.allow - 0.05, 0.014) - settle(t, T.allow + 0.03, 0.03)
  return (
    <g opacity={1 - settle(t, T.allow + 0.35, 0.1)}>
      <Pointer x={mix(p, from.x, to.x)} y={mix(p, from.y, to.y)} press={press} />
    </g>
  )
}

export function AgentWorkspace({ t, l, T }: Props) {
  const { width, height } = l.window
  const gone = settle(t, T.thread, 0.09)
  return (
    <g>
      <rect width={width} height={height} fill={C.page} />
      <Lights x={24} y={26} />
      <Stroke
        transform="translate(98 26)"
        d="M-8-6.500H8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H-8a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2zM-3.500-6.500v13"
        stroke={C.muted}
        width={1.4}
      />
      <g opacity={gone}>
        <Thread t={t} l={l} T={T} />
      </g>
      {gone < 0.995 ? (
        <>
          <rect width={width} height={height} fill={C.ink} opacity={0.06 * (1 - gone)} />
          <g transform={`translate(0 ${gone * height})`}>
            <Sync t={t} l={l} T={T} />
          </g>
        </>
      ) : null}
    </g>
  )
}
