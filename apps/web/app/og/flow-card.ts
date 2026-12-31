import { createElement as h, type ReactElement } from "react"

// One drawing for the home link-preview image and the repository social card:
// the tagline, Agent Workspace on a Mac and an iPhone, and the path an agent's
// folder takes. It has no imports of its own beyond React so that
// scripts/export-repository-social.mjs can load it in plain Node.

/** The site's colour tokens the card draws with: lib/design-tokens.ts. */
export type FlowCardColor = Record<
  "page" | "surface" | "rule" | "ink" | "ink-muted" | "relay",
  string
>

export type FlowCardAssets = {
  color: FlowCardColor
  /** The ink wordmark, as a data URI. */
  wordmark: string
  /** An unretouched Mac screenshot (8:5), as a data URI. */
  mac: string
  /** An unretouched iPhone screenshot (1206 by 2622), as a data URI. */
  phone: string
}

const MARGIN = 72
const BAND = 150
const MAC_WIDTH = 700
const PHONE_WIDTH = 176
const BEZEL = 8

// The LangChain mark, standing in for LangSmith: public/logos/langsmith.svg.
const LANGSMITH =
  "M13.796 0a6.93 6.93 0 0 0-4.91 2.019L5.451 5.455l3.273 3.27 3.432-3.432a2.284 2.284 0 0 1 3.277 0 2.28 2.28 0 0 1 0 3.275L12 12.001l3.273 3.273 3.433-3.435c2.692-2.692 2.692-7.127 0-9.82A6.92 6.92 0 0 0 13.796 0m-5.07 8.728-3.433 3.434c-2.692 2.693-2.692 7.126 0 9.819A6.92 6.92 0 0 0 10.203 24a6.93 6.93 0 0 0 4.911-2.02l3.432-3.432-3.271-3.272-3.433 3.433a2.284 2.284 0 0 1-3.277 0 2.28 2.28 0 0 1 0-3.276L12 12z"

const line = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.5,
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const

function glyph(size: number, ...children: ReactElement[]) {
  return h("svg", { width: size, height: size, viewBox: "0 0 24 24" }, ...children)
}

const folder = () =>
  glyph(
    36,
    h("path", {
      ...line,
      d: "M3 7.5A2.5 2.5 0 0 1 5.5 5h3.6a2 2 0 0 1 1.5.7L11.8 7h6.7A2.5 2.5 0 0 1 21 9.5v7a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 16.5z",
    }),
  )

const hub = () =>
  glyph(
    36,
    h("rect", { ...line, x: 3.5, y: 4.5, width: 17, height: 6, rx: 2 }),
    h("rect", { ...line, x: 3.5, y: 13.5, width: 17, height: 6, rx: 2 }),
    h("path", { ...line, d: "M7 7.5h.01M7 16.5h.01" }),
  )

const langsmith = () => glyph(36, h("path", { fill: "currentColor", d: LANGSMITH }))

const arrow = (color: FlowCardColor) =>
  h(
    "div",
    { style: { display: "flex", color: color["ink-muted"] } },
    glyph(34, h("path", { ...line, d: "M4 12h16M14 6l6 6-6 6" })),
  )

function stop(color: FlowCardColor, mark: ReactElement, title: string, note: string, lit = false) {
  return h(
    "div",
    { style: { display: "flex", alignItems: "center", gap: 16 } },
    h(
      "div",
      {
        style: {
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          width: 68,
          height: 68,
          borderRadius: 18,
          border: `2px solid ${lit ? color.relay : color.rule}`,
          background: lit ? color.relay : color.surface,
        },
      },
      mark,
    ),
    h(
      "div",
      { style: { display: "flex", flexDirection: "column" } },
      h("span", { style: { fontSize: 26 } }, title),
      h("span", { style: { fontSize: 20, color: color["ink-muted"] } }, note),
    ),
  )
}

export function flowCard(
  { width, height }: { width: number; height: number },
  { color, wordmark, mac, phone }: FlowCardAssets,
): ReactElement {
  const screen = PHONE_WIDTH - BEZEL * 2
  return h(
    "div",
    {
      style: {
        position: "relative",
        display: "flex",
        width: "100%",
        height: "100%",
        background: color.page,
        color: color.ink,
        fontFamily: "Hanken Grotesk",
      },
    },
    h("img", {
      src: wordmark,
      width: 172,
      height: 38,
      style: { position: "absolute", left: MARGIN, top: 56 },
    }),
    h(
      "div",
      {
        style: {
          position: "absolute",
          left: MARGIN,
          // Centred between the wordmark and the band.
          top: (94 + height - BAND) / 2 - 83,
          display: "flex",
          flexDirection: "column",
          fontSize: 80,
          lineHeight: 1.04,
          letterSpacing: "-0.035em",
        },
      },
      h("span", null, "Dropbox"),
      h("span", null, "for agents."),
    ),
    // The Mac window runs off the right edge and under the band.
    h(
      "div",
      {
        style: {
          position: "absolute",
          left: width - MAC_WIDTH + 48,
          top: 56,
          display: "flex",
          border: `2px solid ${color.rule}`,
          borderRadius: 18,
          overflow: "hidden",
        },
      },
      h("img", { src: mac, width: MAC_WIDTH, height: (MAC_WIDTH * 5) / 8 }),
    ),
    // The phone stands whole in front of it, on the band's right margin.
    h(
      "div",
      {
        style: {
          position: "absolute",
          left: width - MARGIN - PHONE_WIDTH,
          top: 100,
          display: "flex",
          padding: BEZEL,
          borderRadius: 38,
          background: color.ink,
        },
      },
      h("img", {
        src: phone,
        width: screen,
        height: Math.round((screen * 2622) / 1206),
        style: { borderRadius: 30 },
      }),
    ),
    h(
      "div",
      {
        style: {
          position: "absolute",
          left: 0,
          bottom: 0,
          width: "100%",
          height: BAND,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: `0 ${MARGIN}px`,
          borderTop: `2px solid ${color.rule}`,
          background: color.page,
        },
      },
      stop(color, folder(), "Agent folder", "Saved as you edit"),
      arrow(color),
      stop(color, hub(), "Your hub", "Every snapshot kept"),
      arrow(color),
      stop(color, langsmith(), "LangSmith", "Deployed", true),
    ),
  )
}
