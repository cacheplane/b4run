import type { ReactNode } from "react"
import ui from "./app-ui.module.css"

/** A thread's state, as Agent Workspace marks it. The shape carries the state. */
export type MarkState = "approve" | "reply" | "failed" | "finished" | "working" | "stopped"

const FIGURES: Record<MarkState, ReactNode> = {
  approve: (
    <>
      <circle cx="6" cy="6" r="5" className={ui.markDisc} />
      <path d="M4.8 4.3v3.4M7.2 4.3v3.4" className={ui.markCut} />
    </>
  ),
  reply: (
    <>
      <circle cx="6" cy="6" r="5" className={ui.markDisc} />
      <path d="M4.7 4.9a1.35 1.35 0 1 1 1.9 1.2c-.4.2-.6.4-.6.9M6 8.6v.05" className={ui.markCut} />
    </>
  ),
  failed: (
    <>
      <circle cx="6" cy="6" r="5" className={ui.markDisc} />
      <path d="M6 3.6v3M6 8.4v.05" className={ui.markCut} />
    </>
  ),
  finished: (
    <>
      <circle cx="6" cy="6" r="4.5" className={ui.markLine} />
      <path d="m4.1 6.1 1.3 1.3 2.5-2.7" className={ui.markLine} />
    </>
  ),
  stopped: <path d="M3 6h6" className={ui.markLine} />,
  working: (
    <>
      <circle cx="6" cy="6" r="4.4" className={ui.markTrack} />
      <path d="M6 1.6A4.4 4.4 0 0 1 10.4 6" className={ui.markArc} />
    </>
  ),
}

export function StateMark({ state, turning }: { state: MarkState; turning?: boolean }) {
  return (
    <svg
      viewBox="0 0 12 12"
      className={ui.mark}
      aria-hidden="true"
      {...(turning ? { "data-turning": "" } : {})}
    >
      {FIGURES[state]}
    </svg>
  )
}

const GLYPHS = {
  sidebar: (
    <>
      <rect x="1.5" y="3" width="13" height="10" rx="2" />
      <path d="M6 3v10M3.3 5.5h1M3.3 7.5h1" />
    </>
  ),
  panel: (
    <>
      <rect x="1.5" y="3" width="13" height="10" rx="2" />
      <path d="M10 3v10M11.8 5.5h1M11.8 7.5h1" />
    </>
  ),
  plus: <path d="M8 3v10M3 8h10" />,
  lines: <path d="M2.5 5h11M4.5 8h7M6.5 11h3" />,
  search: (
    <>
      <circle cx="7" cy="7" r="4.5" />
      <path d="m10.5 10.5 3 3" />
    </>
  ),
  copy: (
    <>
      <rect x="5.5" y="5" width="8" height="9" rx="1.5" />
      <path d="M3.5 11.5A1.5 1.5 0 0 1 2.5 10V3.5A1.5 1.5 0 0 1 4 2h5a1.5 1.5 0 0 1 1.4 1" />
    </>
  ),
  chevron: <path d="m4.5 6.5 3.5 3.5 3.5-3.5" />,
  forward: <path d="m6.5 4.5 3.5 3.5-3.5 3.5" />,
  updown: <path d="m5 6 3-3 3 3M5 10l3 3 3-3" />,
  shield: <path d="M8 1.8 13 3.6v4c0 3.3-2.1 5.4-5 6.6-2.9-1.2-5-3.3-5-6.6v-4z" />,
  folder: (
    <path d="M1.8 12V4.3c0-.7.5-1.3 1.2-1.3h3l1.6 1.8h5.4c.7 0 1.2.6 1.2 1.3V12c0 .7-.5 1.2-1.2 1.2H3c-.7 0-1.2-.5-1.2-1.2z" />
  ),
  terminal: (
    <>
      <rect x="1.5" y="2.5" width="13" height="11" rx="2.5" />
      <path d="m4.5 6 2 2-2 2M8.5 10h3" />
    </>
  ),
  check: <path d="m3.5 8.3 3 3 6-6.6" />,
  up: <path d="M8 13V3.5M4 7.5l4-4 4 4" />,
  command: (
    <path d="M6 6h4v4H6zM6 6H4.5A1.5 1.5 0 1 1 6 4.5zM10 6V4.5A1.5 1.5 0 1 1 11.5 6zM10 10h1.5a1.5 1.5 0 1 1-1.5 1.5zM6 10v1.5A1.5 1.5 0 1 1 4.5 10z" />
  ),
  back: <path d="m10 3-5 5 5 5" />,
} satisfies Record<string, ReactNode>

export type AppGlyphName = keyof typeof GLYPHS

/** Line glyphs drawn for this page: the app's own symbols may not be reused on the web. */
export function AppGlyph({ name }: { readonly name: AppGlyphName }) {
  return (
    <svg viewBox="0 0 16 16" className={ui.glyph} aria-hidden="true">
      {GLYPHS[name]}
    </svg>
  )
}
