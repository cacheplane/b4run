import { useCurrentFrame, useVideoConfig } from "remotion"
import film from "../../../films/hero/film.json"
import { C, FileGlyph, Lights, Stroke, Text, Tick } from "../../kit"
import { approach, clamp, during, mix, settle } from "../../motion"
import { Stage } from "../../Stage"
import type { Clip } from "../clip"

const T = film.beats

/** The route's folder: src/app/support-bot. */
const FILES = [
  { name: "index.ts", kind: "TypeScript", depth: 0 },
  { name: "memory.ts", kind: "TypeScript", depth: 0 },
  { name: "tools", kind: "Folder", depth: 0 },
  { name: "refundOrder.ts", kind: "TypeScript", depth: 1 },
] as const

const COMMAND = "npx b4 dev --port 3000"
/**
 * What the CLI prints for an app with no src/auth.ts and no src/thread-access.ts:
 * authBootLine, threadAccessBootLine and DevSession.start in packages/cli/src/lib/dev.
 */
const BOOT = [
  { text: "B4.run: no src/auth.ts; every request is anonymous (principal is undefined).", at: T.boot },
  { text: "B4.run: no thread access policy (all thread endpoints are open)", at: T.boot },
  { text: "B4.run dev ready at http://127.0.0.1:3000", at: T.ready },
] as const

/** The whole body. A run made from these files answered it in this shape, the model scripted. */
const REQUEST = [
  "{",
  '  "agent_id": "/support-bot#agent",',
  '  "input": { "messages": [{',
  '    "role": "user",',
  '    "content": "What can you help with?"',
  "  }] },",
  '  "stream_mode": "messages"',
  "}",
] as const
const REPLY = "I can refund an order. Send me its number."

interface Box {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}
interface Cut {
  readonly finder: Box
  readonly terminal: Box
  /** Type sizes in the terminal and in the request. */
  readonly mono: number
  readonly code: number
  readonly request: Box
  readonly server: Box
  readonly reply: Box
  /** The reply's lines, broken where they fit. */
  readonly words: readonly string[]
  /** Out to the server, and back. */
  readonly out: readonly [x1: number, y1: number, x2: number, y2: number]
  readonly in: readonly [x1: number, y1: number, x2: number, y2: number]
}
const cuts: Record<Clip["id"], Cut> = {
  wide: {
    finder: { x: 80, y: 60, width: 480, height: 280 },
    terminal: { x: 24, y: 104, width: 592, height: 192 },
    mono: 12,
    code: 12,
    request: { x: 24, y: 24, width: 336, height: 212 },
    server: { x: 440, y: 110, width: 176, height: 224 },
    reply: { x: 24, y: 252, width: 336, height: 124 },
    words: ["I can refund an order.", "Send me its number."],
    out: [366, 150, 434, 150],
    in: [434, 306, 366, 306],
  },
  tall: {
    finder: { x: 24, y: 110, width: 352, height: 280 },
    terminal: { x: 16, y: 100, width: 368, height: 300 },
    mono: 13.5,
    code: 13,
    request: { x: 16, y: 16, width: 368, height: 212 },
    server: { x: 16, y: 260, width: 368, height: 72 },
    reply: { x: 16, y: 364, width: 368, height: 120 },
    words: ["I can refund an order.", "Send me its number."],
    out: [200, 232, 200, 256],
    in: [200, 336, 200, 360],
  },
}

function Finder({ t, box }: { t: number; box: Box }) {
  const { width, height } = box
  const open = t >= T.back ? 0 : settle(t, T.open, 0.07)
  const picked = t >= T.back ? 0 : settle(t, T.pick, 0.05)
  return (
    <g transform={`translate(${box.x} ${box.y})`}>
      <rect width={width} height={height} rx={16} fill={C.page} stroke={C.edge} />
      <Lights x={24} y={26} />
      <Text x={92} y={32} size={18} weight={600}>
        support-bot
      </Text>
      <path d={`M0 52H${width}`} stroke={C.rule} />
      {FILES.map(({ name, kind, depth }, i) => {
        const shown = depth ? open : 1
        const y = 68 + i * 48
        const x = 48 + depth * 28
        return (
          <g key={name} opacity={approach(shown, 0.3, 0.15)}>
            {depth ? (
              <rect x={8} y={y} width={width - 16} height={44} rx={10} fill={C.lime} opacity={picked} />
            ) : null}
            {name === "tools" ? (
              <Stroke
                transform={`translate(${x - 18} ${y + 22}) rotate(${open * 90})`}
                d="m-2-4 4 4-4 4"
                stroke={C.muted}
              />
            ) : null}
            <g transform={`translate(${x} ${y + 22}) scale(1.6)`}>
              <FileGlyph
                x={0}
                y={0}
                kind={name === "tools" ? "folder" : "file"}
                stroke={depth && picked > 0.5 ? C.ink : C.strong}
              />
            </g>
            <Text x={x + 38} y={y + 28} size={20} weight={500}>
              {name}
            </Text>
            <Text
              x={width - 24}
              y={y + 27}
              size={16}
              anchor="end"
              fill={depth && picked > 0.5 ? C.ink : C.muted}
            >
              {kind}
            </Text>
          </g>
        )
      })}
    </g>
  )
}

function Terminal({ t, box, size }: { t: number; box: Box; size: number }) {
  const { width, height } = box
  const char = size * 0.6
  const step = size * 1.7
  const columns = Math.floor((width - 32) / char)
  const typed = clamp((t - T.type) / (T.run - 0.2 - T.type)) * COMMAND.length
  let row = 0
  const line = (text: string) => {
    // A terminal breaks a long line at its last column, wherever that falls.
    const rows = text.match(new RegExp(`.{1,${columns}}`, "g")) ?? []
    const first = row
    row += rows.length
    return rows.map((part, i) => ({ part, y: 78 + (first + i) * step }))
  }
  const command = line(`$ ${COMMAND.slice(0, Math.floor(typed))}`)
  const lines = BOOT.filter(({ at }) => t >= at).map(({ text }) => ({ text, rows: line(text) }))
  const ready = lines[2]?.rows[0]
  const lit = settle(t, T.ready + 0.25, 0.08)
  const cursor = t < T.run ? { x: 16 + (2 + typed) * char, y: command[0]?.y ?? 0 } : undefined
  return (
    <g transform={`translate(${box.x} ${box.y})`}>
      <rect width={width} height={height} rx={16} fill={C.ink} />
      <Lights x={24} y={24} />
      <Text x={width / 2} y={29} size={15} weight={500} anchor="middle" fill={C.panelDim}>
        support-bot
      </Text>
      <path d={`M0 48H${width}`} stroke={C.panelRule} />
      {command.map(({ part, y }) => (
        <Text key={y} x={16} y={y} size={size} mono fill={C.panelInk}>
          {part}
        </Text>
      ))}
      {ready ? (
        <rect
          x={10}
          y={ready.y - size * 1.15}
          width={(BOOT[2].text.length * char + 12) * lit}
          height={size * 1.65}
          rx={5}
          fill={C.lime}
        />
      ) : null}
      {lines.flatMap(({ text, rows }, i) =>
        rows.map(({ part, y }) => (
          <Text key={text + y} x={16} y={y} size={size} mono fill={i === 2 ? (lit > 0.4 ? C.ink : C.panelInk) : C.panelMuted}>
            {part}
          </Text>
        )),
      )}
      {cursor ? (
        <rect x={cursor.x} y={cursor.y - size * 0.9} width={char} height={size * 1.2} fill={C.lime} />
      ) : null}
    </g>
  )
}

/** A track with its arrival marked, and the dot that runs along it. */
function Track({ t, line: [x1, y1, x2, y2], at, shown }: {
  t: number
  line: Cut["out"]
  at: number
  shown: number
}) {
  const p = settle(t, at, 0.13)
  const dot = during(t, at, at + 0.62, 0.03)
  return (
    <g opacity={shown}>
      <Stroke d={`M${x1} ${y1}L${x2} ${y2}`} stroke={C.edge} width={2} />
      <Stroke d={`M${x1} ${y1}L${mix(p, x1, x2)} ${mix(p, y1, y2)}`} stroke={p > 0 ? C.ink : "none"} width={2} />
      <circle cx={mix(p, x1, x2)} cy={mix(p, y1, y2)} r={6 * dot} fill={C.lime} stroke={C.ink} strokeWidth={1.5} />
    </g>
  )
}

function Exchange({ t, cut }: { t: number; cut: Cut }) {
  const { request, server, reply, words } = cut
  const enter = (at: number) => {
    const p = settle(t, at, 0.09)
    return { opacity: approach(p, 0.05, 0.2), transform: `translate(0 ${mix(p, 20, 0)})` }
  }
  const streamed = Math.max(0, ((t - T.reply - 0.25) / (T.end - T.reply - 0.45)) * REPLY.length)
  const answering = approach(t, T.reply, 0.05)
  const ended = settle(t, T.end, 0.06)
  const tracks = approach(t, T.request + 0.3, 0.1)
  const row = server.width > server.height * 2
  const busy = during(t, T.arrive, T.end, 0.06)
  let before = 0
  return (
    <g>
      <Track t={t} line={cut.out} at={T.send} shown={tracks} />
      <Track t={t} line={cut.in} at={T.reply - 0.35} shown={tracks} />
      <g {...enter(T.request)}>
        <rect {...request} rx={16} fill={C.page} stroke={C.edge} />
        <Text x={request.x + 20} y={request.y + 32} size={17} weight={600}>
          POST /runs/stream
        </Text>
        <path d={`M${request.x} ${request.y + 48}H${request.x + request.width}`} stroke={C.rule} />
        {REQUEST.map((text, i) => (
          <Text key={text} x={request.x + 20} y={request.y + 72 + i * 18} size={cut.code} mono fill={i === 1 || i === 4 ? C.ink : C.muted}>
            {text}
          </Text>
        ))}
      </g>
      <g {...enter(T.serve)}>
        <rect {...server} rx={16} fill={C.ink} />
        <g transform={row ? `translate(${server.x + 24} ${server.y + 36})` : `translate(${server.x + 20} ${server.y + 36})`}>
          <g transform="scale(2)">
            <FileGlyph x={0} y={0} kind="folder" stroke={C.lime} />
          </g>
        </g>
        <g transform={row ? `translate(${server.x + 72} ${server.y + 32})` : `translate(${server.x + 20} ${server.y + server.height - 48})`}>
          <Text x={0} y={0} size={18} weight={600} fill={C.panelInk}>
            support-bot
          </Text>
          <Text x={0} y={24} size={14} mono fill={C.panelMuted}>
            127.0.0.1:3000
          </Text>
        </g>
        {/* Turning while the run is live. */}
        <g transform={`translate(${server.x + server.width - 30} ${server.y + 36})`} opacity={busy}>
          <circle r={9} fill="none" stroke={C.panelRule} strokeWidth={3} />
          <path transform={`rotate(${(t - T.arrive) * 300})`} d="M0-9A9 9 0 0 1 9 0" fill="none" stroke={C.lime} strokeWidth={3} strokeLinecap="round" />
        </g>
      </g>
      <g {...enter(T.reply - 0.1)}>
        <rect {...reply} rx={16} fill={C.page} stroke={C.edge} />
        <Text x={reply.x + 20} y={reply.y + 32} size={14} mono fill={C.muted}>
          {ended > 0.5 ? "event: end" : "event: messages"}
        </Text>
        <g transform={`translate(${reply.x + reply.width - 32} ${reply.y + 27})`}>
          <circle r={10 * ended} fill={C.lime} />
          <Tick x={0} y={0} size={14} p={Math.max(0, ended * 2 - 1)} width={2.2} />
        </g>
        <g opacity={answering}>
          {words.map((text, i) => {
            const shown = text.slice(0, Math.max(0, Math.floor(streamed) - before))
            before += text.length + 1
            return (
              <Text key={text} x={reply.x + 20} y={reply.y + 68 + i * 30} size={23} weight={500}>
                {shown}
              </Text>
            )
          })}
        </g>
      </g>
    </g>
  )
}

export function Hero({ l }: { l: Clip }) {
  const t = useCurrentFrame() / useVideoConfig().fps
  const { width, height } = l.frame
  const cut = cuts[l.id]
  const rise = settle(t, T.terminal, 0.11)
  const away = settle(t, T.serve - 0.12, 0.05)
  const back = settle(t, T.back, 0.1)
  // The last scene goes down as the folder it began with comes back into place.
  const finder = t < T.back ? 1 - settle(t, T.terminal + 0.05, 0.12) : back
  return (
    <Stage width={width} height={height}>
      {finder > 0.005 ? (
        <g
          opacity={finder}
          transform={`translate(${width / 2} ${height / 2}) scale(${mix(finder, 0.94, 1)}) translate(${-width / 2} ${-height / 2})`}
        >
          <Finder t={t} box={cut.finder} />
        </g>
      ) : null}
      {t >= T.terminal && away < 0.995 ? (
        <g opacity={1 - away} transform={`translate(0 ${mix(rise, height, 0) - away * 40})`}>
          <Terminal t={t} box={cut.terminal} size={cut.mono} />
        </g>
      ) : null}
      {t >= T.serve && back < 0.995 ? (
        <g opacity={1 - clamp(back * 1.6)} transform={`translate(0 ${back * 40})`}>
          <Exchange t={t} cut={cut} />
        </g>
      ) : null}
    </Stage>
  )
}
