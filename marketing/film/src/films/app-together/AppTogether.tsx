import { useCurrentFrame, useVideoConfig } from "remotion"
import film from "../../../films/app-together/film.json"
import { C } from "../../kit"
import { settle } from "../../motion"
import { Stage } from "../../Stage"
import { SETTINGS, Settings } from "../app/connections"
import { LIST, type Moment, type Thread } from "../app/sidebar"
import { OPEN, READ, Workspace } from "../app/Workspace"
import { AppWindow, type Place } from "../app/window"
import type { Clip } from "../clip"

const T = film.beats

const claude: Thread = { id: "copy", title: "Landing copy pass", state: "finished" }
const codex: Thread = { id: "tests", title: "Flaky test triage", state: "working" }
const b4: Thread = { id: "retention", title: "Hub retention question", state: "working" }
const moments: readonly Moment[] = [{ at: 0, threads: [claude, codex, b4, OPEN, READ] }]

const rows = { claude: LIST, codex: LIST + 44, b4: LIST + 75 }
const peeks = [
  {
    at: T.codex,
    rowY: rows.codex,
    peek: {
      state: "working",
      status: "Working for 4 min",
      title: codex.title,
      body: ["Working"],
      footer: "support-bot · Codex",
    },
  },
  {
    at: T.claude,
    rowY: rows.claude,
    peek: {
      state: "finished",
      status: "Replied just now",
      title: claude.title,
      body: ["The heading and both captions are", "shorter now."],
      footer: "website · Claude Code",
    },
  },
  {
    at: T.b4,
    rowY: rows.b4,
    peek: {
      state: "working",
      status: "Working for 1 min",
      title: b4.title,
      body: ["Working"],
      footer: "B4 support agent",
    },
  },
] as const
const stops = [
  { at: 0, x: 206, y: rows.codex + 22 },
  { at: T.claude - 0.25, x: 206, y: rows.claude + 22 },
  { at: T.b4 - 0.25, x: 206, y: rows.b4 + 22 },
]
const cuts: Record<
  Clip["id"],
  { settings: Place; place: Place; pan?: readonly (readonly [number, number])[] }
> = {
  wide: { settings: { x: 16, y: 16, scale: 0.8 }, place: { x: 16, y: 16, scale: 1.1 } },
  // The settings run off both sides: the cards' names and what is under them have the frame.
  tall: {
    settings: { x: -222, y: 16, scale: 1.06 },
    place: { x: 16, y: 16, scale: 1.13 },
    pan: [
      [0, 0],
      [T.codex - 0.35, -208],
      [T.end, 0],
    ],
  },
}

export function AppTogether({ l }: { l: Clip }) {
  const t = useCurrentFrame() / useVideoConfig().fps
  const { settings, ...cut } = cuts[l.id]
  // The Settings window closes over the app's own, and opens again at the end.
  const shown = 1 - settle(t, T.close, 0.07) + settle(t, T.back, 0.09)
  const p = 0.97 + 0.03 * shown
  return (
    <Stage {...l.frame}>
      <Workspace
        id="window"
        t={t}
        {...cut}
        moments={moments}
        peeks={peeks}
        close={T.end}
        stops={stops}
        pointer={{ from: T.codex - 0.5, to: T.end }}
      />
      {shown > 0.001 ? (
        <g
          opacity={shown}
          transform={`translate(${l.frame.width / 2} ${l.frame.height / 2}) scale(${p}) translate(${-l.frame.width / 2} ${-l.frame.height / 2})`}
        >
          <rect x={-20} y={-20} width={700} height={560} fill={C.surface} />
          <AppWindow id="settings" place={settings} size={SETTINGS}>
            <Settings
              spin={t}
              connections={[
                {
                  name: "Codex",
                  detail: "Pro · sam@example.com",
                  note: "Usage unavailable",
                  checking: t >= T.first && t < T.second,
                },
                {
                  name: "Claude Code",
                  detail: "sam@example.com",
                  note: "Usage appears after the first turn",
                  checking: t >= T.second && t < T.checked,
                },
                {
                  name: "B4 support agent",
                  detail: "/support-bot#agent",
                  note: "Agent Protocol · Local conversations",
                  checking: false,
                },
              ]}
            />
          </AppWindow>
        </g>
      ) : null}
    </Stage>
  )
}
