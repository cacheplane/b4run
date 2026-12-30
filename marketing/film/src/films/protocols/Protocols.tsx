import { useCurrentFrame, useVideoConfig } from "remotion"
import film from "../../../films/protocols/film.json"
import { C, FileGlyph, Stroke, Text } from "../../kit"
import { approach, clamp, during, mix, settle } from "../../motion"
import { Stage } from "../../Stage"
import type { Clip } from "../clip"
import { type Box, Busy, Done, Enter, Panel } from "../panels"

/** SOURCES.md, beside this file, says where every word here comes from. */
const T = film.beats

const ASK = "What can you help with?"
const REPLY = ["I can refund an order.", "Send me its number."] as const

interface Client {
  readonly name: string
  readonly paths: readonly string[]
  readonly events: readonly string[]
  /** The event that carries the answer's words. */
  readonly words: number
  readonly enter: number
  readonly send: number
  readonly from: number
  readonly end: number
}
const CLIENTS: readonly Client[] = [
  {
    name: "Agent Protocol",
    paths: ["POST /threads", "POST /runs/stream"],
    events: ["event: metadata", "event: messages", "event: end"],
    words: 1,
    enter: T.first,
    send: T.firstSend,
    from: T.firstEvents,
    end: T.firstEnd,
  },
  {
    name: "AG-UI",
    paths: ["POST /agui/%2Fsupport-bot%23agent"],
    events: [
      "RUN_STARTED",
      "TEXT_MESSAGE_START",
      "TEXT_MESSAGE_CONTENT",
      "TEXT_MESSAGE_END",
      "RUN_FINISHED",
    ],
    words: 2,
    enter: T.second,
    send: T.secondSend,
    from: T.secondEvents,
    end: T.secondEnd,
  },
]

/** When a client's events arrive. The answer's words take the time in the middle. */
const arrivals = ({ events, words, from, end }: Client) =>
  events.map((_, i) => (i <= words ? from + i * 0.4 : end - (events.length - 1 - i) * 0.3))

function Server({ t, box }: { t: number; box: Box }) {
  const busy = CLIENTS.reduce((sum, { send, end }) => sum + during(t, send + 0.4, end, 0.06), 0)
  return (
    <Panel box={box} ink>
      <g transform={`translate(20 ${box.height / 2}) scale(1.900)`}>
        <FileGlyph x={0} y={0} kind="folder" stroke={C.lime} />
      </g>
      <Text x={62} y={box.height / 2 + 7} size={20} weight={600} fill={C.panelInk}>
        support-bot
      </Text>
      <Text x={box.width - 48} y={box.height / 2 + 5} size={15.5} mono anchor="end" fill={C.panelMuted}>
        127.0.0.1:3000
      </Text>
      <Busy x={box.width - 26} y={box.height / 2} t={t} p={busy} />
    </Panel>
  )
}

function Track({ t, client, x, y1, y2 }: { t: number; client: Client; x: number; y1: number; y2: number }) {
  const out = settle(t, client.send, 0.09)
  const back = settle(t, client.from - 0.25, 0.09)
  const dot = during(t, client.send, client.send + 0.45, 0.03) + during(t, client.from - 0.25, client.from + 0.2, 0.03)
  const y = mix(back, mix(out, y2, y1), y2)
  return (
    <g>
      <Stroke d={`M${x} ${y1}V${y2}`} stroke={out > 0.5 ? C.ink : C.edge} width={2} />
      <circle cx={x} cy={y} r={6 * dot} fill={C.lime} stroke={C.ink} strokeWidth={1.5} />
    </g>
  )
}

function Card({ t, client, box, open }: { t: number; client: Client; box: Box; open: number }) {
  const { name, paths, events, words, end } = client
  const at = arrivals(client)
  const ended = settle(t, end, 0.06)
  const single = box.width > 340
  const said = REPLY.join(" ")
  const streamed = clamp((t - (at[words] ?? 0) - 0.1) / (end - (at[words] ?? 0) - 0.9)) * said.length
  const lines = single ? [said] : REPLY
  let before = 0
  const shut = clamp(open * 2.5 - 1.5)
  return (
    <Panel box={box}>
      <Text x={16} y={30} size={20} weight={600}>
        {name}
      </Text>
      <Done x={box.width - 26} y={24} p={ended} />
      <g opacity={shut}>
        {paths.map((path, i) => (
          <Text key={path} x={16} y={55 + i * 21} size={single ? 15.5 : 13.6} mono fill={C.muted}>
            {path}
          </Text>
        ))}
        <path d={`M0 118H${box.width}`} stroke={C.rule} />
        {events.map((event, i) => {
          const p = settle(t, at[i] ?? 0, 0.05)
          const now = i === words ? 1 - approach(t, at[i + 1] ?? end, 0.05) : 0
          return p < 0.01 ? null : (
            <g key={event} opacity={approach(p, 0.05, 0.2)}>
              {now > 0 ? (
                <rect
                  x={11}
                  y={127 + i * 23}
                  width={event.length * 15.5 * 0.6 + 10}
                  height={23}
                  rx={5}
                  fill={C.lime}
                  opacity={now}
                />
              ) : null}
              <Text x={16} y={144 + i * 23} size={15.5} mono>
                {event}
              </Text>
            </g>
          )
        })}
      </g>
      <Text x={16} y={mix(open, 57, 104)} size={17} fill={C.muted} opacity={approach(t, client.enter + 0.2, 0.08)}>
        {ASK}
      </Text>
      {lines.map((line, i) => {
        const shown = line.slice(0, Math.max(0, Math.floor(streamed) - before))
        before += line.length + 1
        return (
          <Text key={line} x={16} y={mix(open, 86, single ? 272 : 270) + i * 24} size={single ? 17.6 : 20} weight={500}>
            {shown}
          </Text>
        )
      })}
    </Panel>
  )
}

export function Protocols({ l }: { l: Clip }) {
  const t = useCurrentFrame() / useVideoConfig().fps
  const { width, height } = l.frame
  const wide = l.id === "wide"
  const server: Box = wide
    ? { x: 16, y: 10, width: 608, height: 52 }
    : { x: 8, y: 8, width: 384, height: 54 }
  // The tall cut has room for one open card, so the first folds as the second comes.
  const open = wide ? 1 : 1 - settle(t, T.second - 0.25, 0.1)
  const top = server.y + server.height + 20
  const first: Box = wide
    ? { x: 16, y: top, width: 298, height: 306 }
    : { x: 8, y: top, width: 384, height: mix(open, 104, 290) }
  const second: Box = wide
    ? { ...first, x: 326 }
    : { x: 8, y: top + 104 + 12, width: 384, height: 290 }
  const away = settle(t, T.back, 0.08)
  const scene = clamp(1 - away * 1.3)
  return (
    <Stage width={width} height={height}>
      <Server t={t} box={server} />
      <g opacity={scene}>
        {CLIENTS.map((client, i) => {
          const box = i ? second : first
          return (
            <Enter key={client.name} t={t} at={client.enter}>
              {wide || i === 0 ? (
                <Track
                  t={t}
                  client={wide || t < T.second ? client : (CLIENTS[1] ?? client)}
                  x={box.x + box.width / 2}
                  y1={server.y + server.height + 1}
                  y2={box.y - 1}
                />
              ) : null}
              <Card t={t} client={client} box={box} open={i ? 1 : open} />
            </Enter>
          )
        })}
      </g>
    </Stage>
  )
}
