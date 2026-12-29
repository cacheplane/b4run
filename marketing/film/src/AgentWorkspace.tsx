import { C, Lights, paint, Pill, Stroke, Text } from "./kit"
import type { Layout } from "./layout"
import { approach, during, mix, settle } from "./motion"
import { T } from "./timing"

/**
 * Agent Workspace, redrawn. Project sync's words are b4app's own (ProjectSyncView
 * and ProjectWatcher). The thread is the agent the Mac runs from the project
 * folder: the app does not open a thread on a preview.
 */
const ASK = "Say hello to Ada"
const REPLY = "Bonjour, Ada\u202f!"

function Sidebar({ t, height, shown }: { t: number; height: number; shown: number }) {
  const open = settle(t, T.ask, 0.06)
  return (
    <g>
      <rect width={192} height={height} fill={C.surface} />
      <path d={`M192 0V${height}`} stroke={C.rule} />
      <g opacity={shown}>
      <rect x={12} y={60} width={168} height={36} rx={8} fill={C.raised} />
      <Stroke d="M30 72v12M24 78h12" />
      <Text x={48} y={84} size={16} weight={500}>
        New thread
      </Text>
      <rect x={12} y={112} width={168} height={36} rx={8} fill={C.raised} opacity={open} />
      {[ASK, "Release checklist", "Pricing research"].map((title, i) => (
        <Text
          key={title}
          x={24}
          y={135 + (i - 1 + open) * 36}
          size={16}
          opacity={i === 0 ? open : 1}
        >
          {title}
        </Text>
      ))}
      </g>
    </g>
  )
}

/** The dot that came back with the result lands behind the words that report it. */
function Sync({ t, l }: { t: number; l: Layout }) {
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

function Thread({ t, l }: { t: number; l: Layout }) {
  const wide = l.id === "wide"
  const left = wide ? 192 : 0
  const right = l.window.width - (wide ? 32 : 24)
  const x = left + (wide ? 32 : 24)
  const { height } = l.window
  const asked = approach(t, T.ask, 0.06)
  const working = during(t, T.work, T.reply - 0.04, 0.04)
  const done = approach(t, T.reply, 0.06)
  const bubble = { width: 172, y: wide ? 64 : 80 }
  const answer = bubble.y + (wide ? 124 : 108)
  const shown = Math.max(0, Math.floor((t - T.reply) / 0.035))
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
      {working > 0.01 ? (
        <g opacity={working} transform={`translate(${x + 9} ${answer - 6})`}>
          <circle r={8} fill="none" stroke={C.edge} strokeWidth={2.5} />
          <path
            transform={`rotate(${(t - T.work) * 300})`}
            d="M0-8A8 8 0 0 1 8 0"
            fill="none"
            stroke={C.lime}
            strokeWidth={2.5}
            strokeLinecap="round"
          />
          <Text x={20} y={6} size={17} fill={C.muted}>
            Working
          </Text>
        </g>
      ) : null}
      {t >= T.reply ? (
        <>
          <Text x={x} y={answer + 8} size={wide ? 36 : 32} weight={500}>
            {REPLY.slice(0, shown)}
          </Text>
          <g opacity={approach(t, T.reply + 0.45, 0.06)}>
            <Stroke transform={`translate(${x + 7} ${answer + 44})`} d="m-5 0 3.500 3.500 6-7" stroke={C.muted} />
            <Text x={x + 22} y={answer + 50} size={16} fill={C.muted}>
              1 step · 2s
            </Text>
          </g>
        </>
      ) : null}
      <g transform={`translate(0 ${height - 72})`}>
        <rect x={x} y={0} width={right - x} height={48} rx={24} fill={C.page} stroke={C.edge} />
        <Text x={x + 20} y={30} size={17} fill={C.muted}>
          Message
        </Text>
        <circle cx={right - 24} cy={24} r={16} fill={paint(done, C.ink, C.raised)} />
        <Stroke
          transform={`translate(${right - 24} 24)`}
          d="M0 6v-12M-5-1l5-5 5 5"
          stroke={paint(done, C.page, C.muted)}
        />
      </g>
    </g>
  )
}

export function AgentWorkspace({ t, l }: { t: number; l: Layout }) {
  const { width, height } = l.window
  const gone = settle(t, T.thread, 0.09)
  return (
    <g>
      <rect width={width} height={height} fill={C.page} />
      {l.id === "wide" ? <Sidebar t={t} height={height} shown={gone} /> : null}
      <Lights x={24} y={26} />
      <g opacity={gone}>
        <Thread t={t} l={l} />
      </g>
      {gone < 0.995 ? (
        <>
          <rect width={width} height={height} fill={C.ink} opacity={0.06 * (1 - gone)} />
          <g transform={`translate(0 ${gone * height})`}>
            <Sync t={t} l={l} />
          </g>
        </>
      ) : null}
    </g>
  )
}
