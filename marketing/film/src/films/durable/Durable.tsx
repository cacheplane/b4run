import { useCurrentFrame, useVideoConfig } from "remotion"
import film from "../../../films/durable/film.json"
import { C, FileGlyph, Stroke, Text } from "../../kit"
import { approach, clamp, during, mix, settle } from "../../motion"
import { Stage } from "../../Stage"
import type { Clip } from "../clip"
import { type Box, DarkBar, Done, MONO, Panel } from "../panels"

/** SOURCES.md, beside this file, says where every word here comes from. */
const T = film.beats

const COMMAND = "npx b4 start"
const BOOT = [
  "B4.run: no src/auth.ts; every request is anonymous (principal is undefined).",
  "B4.run: no thread access policy (all thread endpoints are open)",
] as const
const READY = "b4 start listening on http://127.0.0.1:8000"
const REPLY = ["Refunded $48.00", "for order 1042."] as const

interface Cut {
  readonly terminal: Box
  readonly card: Box
  /** Type sizes in the terminal and in the card. */
  readonly mono: number
  readonly code: number
  readonly pad: number
}
const cuts: Record<Clip["id"], Cut> = {
  wide: {
    terminal: { x: 16, y: 14, width: 608, height: 172 },
    card: { x: 16, y: 200, width: 608, height: 186 },
    mono: 12.8,
    code: 16,
    pad: 12,
  },
  tall: {
    terminal: { x: 8, y: 8, width: 384, height: 232 },
    card: { x: 8, y: 252, width: 384, height: 240 },
    mono: 14.1,
    code: 15.5,
    pad: 9,
  },
}

function Terminal({ t, cut }: { t: number; cut: Cut }) {
  const { terminal: box, mono: size, pad } = cut
  const step = size * 1.75
  const columns = Math.floor((box.width - pad * 2) / (size * MONO) + 0.01)
  const typed = Math.floor(clamp((t - T.type) / (T.run - 0.25 - T.type)) * COMMAND.length)
  const listing = [
    { text: `$ ${COMMAND}`, at: -9 },
    ...BOOT.map((text) => ({ text, at: -9 })),
    { text: READY, at: -9 },
    { text: "^C", at: T.stop },
    { text: `$ ${COMMAND.slice(0, typed)}`, at: T.stop + 0.3 },
    ...BOOT.map((text) => ({ text, at: T.boot })),
    { text: READY, at: T.ready },
  ].filter(({ at }) => t >= at)
  const rows = listing.flatMap(({ text, at }, i) =>
    // A terminal breaks a long line at its last column, wherever that falls.
    (text.match(new RegExp(`.{1,${columns}}`, "g")) ?? []).map((part) => ({ part, at, i, text })),
  )
  const first = listing.length <= 5
  const fits = Math.floor((box.height - 52) / step)
  // It scrolls a whole line at a time, as a terminal does.
  const top = Math.max(0, rows.length - fits)
  return (
    <Panel box={box} ink>
      <DarkBar width={box.width} title="support-bot" />
      {rows.slice(top).map(({ part, at, i, text }, row) => {
        const y = 48 + size * 1.2 + row * step
        const ready = text === READY
        const old = !first && i < 4
        const lit = ready ? (at < 0 ? 1 - approach(t, T.stop, 0.05) : settle(t, T.ready + 0.15, 0.08)) : 0
        const command = part.startsWith("$") || part === "^C"
        return (
          <g key={`${i}${row + top}`}>
            {lit > 0.01 ? (
              <rect
                x={pad - 5}
                y={y - size * 1.2}
                width={(part.length * size * MONO + 10) * (at < 0 ? 1 : lit)}
                height={size * 1.7}
                rx={5}
                fill={C.lime}
                opacity={at < 0 ? lit : 1}
              />
            ) : null}
            <Text
              x={pad}
              y={y}
              size={size}
              mono
              fill={lit > 0.4 ? C.ink : command && !old ? C.panelInk : C.panelMuted}
            >
              {part}
            </Text>
            {i === 5 && t < T.run ? (
              <rect
                x={pad + (2 + typed) * size * MONO}
                y={y - size * 0.95}
                width={size * MONO}
                height={size * 1.25}
                fill={C.lime}
              />
            ) : null}
          </g>
        )
      })}
    </Panel>
  )
}

/** The request, a new one sliding the old one out. */
const REQUESTS = [
  { at: -9, text: "POST /runs/stream" },
  { at: T.wait, text: "GET /threads/{thread_id}" },
  { at: T.answer, text: "POST /threads/{thread_id}/commands" },
  { at: T.done, text: "GET /runs/{run_id}/wait" },
] as const

function Thread({ t, cut }: { t: number; cut: Cut }) {
  const { card: box, code, pad } = cut
  const x = pad + 6
  const wide = box.width > 500
  const step = wide ? 26 : 28
  const top = wide ? 71 : 74
  const down = during(t, T.stop, T.ready + 0.2, 0.07)
  const waits = approach(t, T.wait, 0.07)
  const again = during(t, T.again, T.again + 1.5, 0.08)
  const answered = approach(t, T.answer - 0.12, 0.04)
  const decided = approach(t, T.answer + 0.1, 0.05)
  const done = settle(t, T.done, 0.08)
  const pressed = settle(t, T.send, 0.08)
  const lines = [
    '"status": "interrupted"',
    '"toolName": "refundOrder"',
    ...(wide
      ? ['"interruptId": "perm-1798587483514-qrz1rt"']
      : ['"interruptId":', '  "perm-1798587483514-qrz1rt"']),
  ]
  return (
    <Panel box={box}>
      {REQUESTS.map(({ at, text }, i) => {
        const out = approach(t, (REQUESTS[i + 1]?.at ?? 99) - 0.12, 0.04)
        const shown = approach(t, at, 0.06) * (1 - out)
        return shown < 0.01 ? null : (
          <Text key={text} x={x} y={29} size={18} weight={600} opacity={shown * (1 - down * 0.6)}>
            {text}
          </Text>
        )
      })}
      <path d={`M0 44H${box.width}`} stroke={C.rule} />
      {/* The message, until the thread has something to say of it. */}
      <g opacity={1 - approach(t, T.wait - 0.12, 0.04)}>
        <Text x={x} y={90} size={24} weight={500}>
          Refund order 1042
        </Text>
      </g>
      <g opacity={waits * (1 - answered) * (1 - down * 0.62)}>
        {lines.map((text, i) => (
          <g key={text}>
            {i === 0 || i === lines.length - 1 ? (
              <rect
                x={x - 5 + text.search(/\S/) * code * MONO}
                y={top + i * step - code * 1.15}
                width={(text.trim().length * code * MONO + 10) * again}
                height={code * 1.6}
                rx={5}
                fill={C.lime}
              />
            ) : null}
            <Text x={x} y={top + i * step} size={code} mono>
              {text}
            </Text>
          </g>
        ))}
      </g>
      {/* The answer, over the same lines. */}
      {decided > 0.01 ? (
        <g opacity={decided * (1 - approach(t, T.done - 0.12, 0.04))}>
          <rect
            x={x - 5}
            y={top - code * 1.15}
            width={(18 * code * MONO + 10) * pressed}
            height={code * 1.6}
            rx={5}
            fill={C.lime}
          />
          <Text x={x} y={top} size={code} mono>
            {'"decision": "once"'}
          </Text>
        </g>
      ) : null}
      {done > 0.01 ? (
        <g opacity={approach(done, 0.1, 0.2)} transform={`translate(0 ${mix(done, 12, 0)})`}>
          <Text x={x} y={top + 4} size={26} weight={500}>
            {box.width > 500 ? REPLY.join(" ") : REPLY[0]}
          </Text>
          {box.width > 500 ? null : (
            <Text x={x} y={top + 38} size={26} weight={500}>
              {REPLY[1]}
            </Text>
          )}
          <Text x={x} y={top + (box.width > 500 ? 40 : 74)} size={code} mono fill={C.muted}>
            {'"status": "success"'}
          </Text>
        </g>
      ) : null}
      <Pause x={box.width - 26} y={23} p={waits * (1 - answered)} />
      <Done x={box.width - 26} y={23} p={done} />
      {/* The file the waiting approval is kept in. */}
      <Store t={t} box={box} x={x} down={down} />
    </Panel>
  )
}

function Pause({ x, y, p }: { x: number; y: number; p: number }) {
  return p < 0.01 ? null : (
    <g transform={`translate(${x} ${y})`} opacity={p}>
      <circle r={10} fill={C.ink} />
      <Stroke d="M-2.500-3.500v7M2.500-3.500v7" stroke={C.page} width={2.2} />
    </g>
  )
}

const STORE = ".b4/agent-protocol/v1/runtime.sqlite"
function Store({ t, box, x, down }: { t: number; box: Box; x: number; down: number }) {
  const y = box.height - 24
  const shown = approach(t, T.wait + 0.3, 0.08) * (1 - approach(t, T.back, 0.05))
  const size = box.width > 500 ? 15 : 14.6
  const width = STORE.length * size * MONO + 40
  return (
    <g opacity={shown}>
      <rect x={x - 8} y={y - 17} width={width} height={32} rx={8} fill={C.raised} opacity={1 - down} />
      <rect x={x - 8} y={y - 17} width={width} height={32} rx={8} fill={C.lime} opacity={down} />
      <FileGlyph x={x} y={y - 1} kind="file" stroke={C.ink} />
      <Text x={x + 24} y={y + 4} size={size} mono>
        {STORE}
      </Text>
    </g>
  )
}

export function Durable({ l }: { l: Clip }) {
  const t = useCurrentFrame() / useVideoConfig().fps
  const { width, height } = l.frame
  const cut = cuts[l.id]
  // The first scene comes back over the last.
  const back = settle(t, T.back, 0.035)
  const scene = (at: number) => (
    <g>
      <Terminal t={at} cut={cut} />
      <Thread t={at} cut={cut} />
    </g>
  )
  return (
    <Stage width={width} height={height}>
      {scene(t)}
      {back > 0.005 ? <g opacity={back}>{scene(0)}</g> : null}
    </Stage>
  )
}
