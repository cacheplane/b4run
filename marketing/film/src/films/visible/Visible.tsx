import { useCurrentFrame, useVideoConfig } from "remotion"
import film from "../../../films/visible/film.json"
import { C, Text, Tick } from "../../kit"
import { clamp, mix, settle } from "../../motion"
import { Stage } from "../../Stage"
import type { Clip } from "../clip"

const T = film.beats

const LOOKUP = "call_lookupOrder_0_0"
const REFUND = "call_refundOrder_0_1"
const step = (value: Readonly<Record<string, string | number>>) => ({
  type: "CUSTOM",
  name: "b4.step",
  body: { v: 1, kind: "server", ...value },
})
/** Events of one real run, in order. SOURCES.md says where everything here comes from. */
const EVENTS = [
  step({ status: "running", startedAt: 1798587543690, toolCallId: LOOKUP }),
  step({
    status: "completed",
    startedAt: 1798587543690,
    settledAt: 1798587543691,
    toolCallId: LOOKUP,
  }),
  step({ status: "running", startedAt: 1798587543745, toolCallId: REFUND }),
  step({
    status: "completed",
    startedAt: 1798587543745,
    settledAt: 1798587543745,
    toolCallId: REFUND,
  }),
  {
    type: "TEXT_MESSAGE_CONTENT",
    name: "",
    body: {
      messageId: "387818a3-c8a5-4697-ae0d-e6f421711075-msg-3",
      delta: '{"orderId":1042,"refunded":"$48.00"}',
    },
  },
].map((event, i) => ({
  ...event,
  at: T.events[i] ?? 0,
  until: T.events[i + 1] ?? Number.POSITIVE_INFINITY,
}))

const TOOLS = [
  { name: "lookupOrder", running: T.events[0] ?? 0, done: T.events[1] ?? 0 },
  { name: "refundOrder", running: T.events[2] ?? 0, done: T.events[3] ?? 0 },
]
/** The fields of the schema the client sent, and the reply's values. */
const FIELDS = [
  { name: '"orderId"', type: "number", value: "1042" },
  { name: '"refunded"', type: "string", value: '"$48.00"' },
]

const cuts = {
  wide: {
    events: { x: 16, y: 32, width: 356, height: 336 },
    mono: 14.2,
    line: 28,
    client: { x: 388, y: 32, width: 236 },
    ask: { height: 60, size: 18 },
    tools: { y: 76, height: 104, size: 18, row: 42 },
    reply: { y: 196, height: 140, size: 15.5, row: 44 },
  },
  tall: {
    events: { x: 16, y: 12, width: 368, height: 262 },
    mono: 14.6,
    line: 20.4,
    client: { x: 16, y: 284, width: 368 },
    ask: { height: 0, size: 0 },
    tools: { y: 0, height: 80, size: 20, row: 34 },
    reply: { y: 90, height: 114, size: 18, row: 33 },
  },
} as const

function Events({ t, id }: { t: number; id: Clip["id"] }) {
  const { events: box, mono, line } = cuts[id]
  const columns = Math.floor((box.width - 28) / (mono * 0.6))
  return (
    <g transform={`translate(${box.x} ${box.y})`}>
      <rect width={box.width} height={box.height} rx={16} fill={C.ink} />
      <Text x={16} y={27} size={14} mono fill={C.panelMuted}>
        POST /agui/%2Fsupport-bot%23agent
      </Text>
      <path d={`M0 42H${box.width}`} stroke={C.panelRule} />
      {EVENTS.map(({ type, name, body, at, until }) => {
        if (t < at || t >= until) return null
        const p = settle(t, at, 0.07)
        const fields = Object.entries(body)
        const rows = [
          "{",
          ...fields.flatMap(([key, value], i) => {
            const text = `  "${key}": ${JSON.stringify(value)}${i < fields.length - 1 ? "," : ""}`
            // A long value breaks at the last column.
            return text.match(new RegExp(`.{1,${columns}}`, "g")) ?? []
          }),
          "}",
        ]
        // The reply's own rows stand out from its id.
        const start = rows.findIndex((text) => text.startsWith('  "delta"'))
        const delta = start < 0 ? rows.length : start - 1
        return (
          <g key={at} opacity={mix(p, 0.4, 1)} transform={`translate(0 ${mix(p, 8, 0)})`}>
            <Text x={16} y={70} size={mono + 1} mono fill={C.panelInk}>
              {type}
            </Text>
            {name ? (
              <Text
                x={16 + (type.length + 1) * (mono + 1) * 0.6}
                y={70}
                size={mono + 1}
                mono
                fill={C.lime}
              >
                {name}
              </Text>
            ) : null}
            {rows.map((text, i) => {
              const status = text.startsWith('  "status"')
              const y = 70 + (i + 1) * line
              return (
                <g key={text}>
                  {status ? (
                    <rect
                      x={12 + mono * 1.2}
                      y={y - mono * 1.12}
                      width={((text.length - 2) * mono * 0.6 + 8) * settle(t, at + 0.12, 0.07)}
                      height={mono * 1.5}
                      rx={5}
                      fill={C.lime}
                    />
                  ) : null}
                  <Text
                    x={16}
                    y={y}
                    size={mono}
                    mono
                    fill={
                      status
                        ? t > at + 0.17
                          ? C.ink
                          : C.panelInk
                        : i > delta
                          ? C.panelInk
                          : C.panelMuted
                    }
                  >
                    {text}
                  </Text>
                </g>
              )
            })}
          </g>
        )
      })}
    </g>
  )
}

function Client({ t, id }: { t: number; id: Clip["id"] }) {
  const { client, ask, tools, reply } = cuts[id]
  const { width } = client
  const ended = settle(t, T.end, 0.07)
  return (
    <g transform={`translate(${client.x} ${client.y})`}>
      {ask.height ? (
        <g>
          <rect width={width} height={ask.height} rx={16} fill={C.raised} />
          <Text x={width / 2} y={ask.height / 2 + 6} size={ask.size} weight={500} anchor="middle">
            Refund order 1042
          </Text>
        </g>
      ) : null}
      <rect y={tools.y} width={width} height={tools.height} rx={16} fill={C.page} stroke={C.edge} />
      {TOOLS.map(({ name, running, done }, i) => {
        const p = settle(t, running, 0.08)
        const settled = settle(t, done, 0.06)
        const cy = tools.y + tools.height / 2 + (i - 0.5) * tools.row
        return (
          <g key={name} opacity={p} transform={`translate(${mix(p, -12, 0)} 0)`}>
            <g transform={`translate(28 ${cy})`}>
              <g opacity={1 - settled}>
                <circle r={9} fill="none" stroke={C.edge} strokeWidth={3} />
                <path
                  transform={`rotate(${(t - running) * 300})`}
                  d="M0-9A9 9 0 0 1 9 0"
                  fill="none"
                  stroke={C.ink}
                  strokeWidth={3}
                  strokeLinecap="round"
                />
              </g>
              <circle r={11 * settled} fill={C.lime} />
              <Tick x={0} y={0} size={15} p={Math.max(0, settled * 2 - 1)} width={2.2} />
            </g>
            <Text x={52} y={cy + tools.size * 0.35} size={tools.size} weight={500}>
              {name}
            </Text>
          </g>
        )
      })}
      <rect y={reply.y} width={width} height={reply.height} rx={16} fill={C.page} stroke={C.edge} />
      <Text x={16} y={reply.y + 28} size={reply.size - 0.5} mono fill={C.muted}>
        responseSchema
      </Text>
      <g transform={`translate(${width - 28} ${reply.y + 23})`}>
        <circle r={11 * ended} fill={C.lime} />
        <Tick x={0} y={0} size={15} p={Math.max(0, ended * 2 - 1)} width={2.2} />
      </g>
      <path d={`M0 ${reply.y + 42}H${width}`} stroke={C.rule} />
      {FIELDS.map(({ name, type, value }, i) => {
        const filled = settle(t, T.reply + i * 0.3, 0.07)
        const y = reply.y + 42 + (i + 0.5) * reply.row + reply.size * 0.35 + 2
        return (
          <g key={name}>
            <Text x={16} y={y} size={reply.size} mono>
              {name}
            </Text>
            <Text
              x={width - 16}
              y={y}
              size={reply.size}
              mono
              anchor="end"
              fill={C.strong}
              opacity={1 - clamp(filled * 2)}
            >
              {type}
            </Text>
            <Text
              x={width - 16}
              y={y + mix(filled, 8, 0)}
              size={reply.size}
              mono
              anchor="end"
              opacity={clamp(filled * 2 - 1)}
            >
              {value}
            </Text>
          </g>
        )
      })}
    </g>
  )
}

export function Visible({ l }: { l: Clip }) {
  const t = useCurrentFrame() / useVideoConfig().fps
  const { width, height } = l.frame
  const back = settle(t, T.back, 0.09)
  return (
    <Stage width={width} height={height}>
      {/* The client as it began, uncovered at the end. */}
      {back < 0.995 ? (
        <>
          <Events t={t} id={l.id} />
          <Client t={t} id={l.id} />
        </>
      ) : null}
      {back > 0 ? (
        <g opacity={back}>
          <Events t={0} id={l.id} />
          <Client t={0} id={l.id} />
        </g>
      ) : null}
    </Stage>
  )
}
