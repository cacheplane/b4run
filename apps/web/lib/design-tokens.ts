/**
 * TS mirror of the colour roles in app/styles/tokens.css, for the places that
 * cannot read CSS variables: Satori Open Graph images and `viewport.themeColor`.
 * app/styles/design-system.test.ts fails if this drifts from the CSS.
 */
export const COLOR = {
  page: "#ffffff",
  surface: "#f7f7f8",
  "surface-raised": "#ececee",
  rule: "#e8e8e8",
  "rule-strong": "#8a8a8e",
  ink: "#0d0d0d",
  "ink-muted": "#5d5d5d",
  focus: "#0d0d0d",
  relay: "#b4ce37",
  "relay-tint": "#eef4d0",
  "relay-ink": "#2f3a0c",
  panel: "#0d0d0d",
  "panel-strip": "#161617",
  "panel-ink": "#ececec",
  "panel-muted": "#b8b8bc",
  "panel-dim": "#9c9c9c",
  "panel-rule": "#262628",
  "panel-accent": "#b4ce37",
  "panel-removed": "#f0ae95",
  ok: "#1f6f3f",
  "ok-tint": "#e3efe4",
  warn: "#8a5100",
  "warn-tint": "#fff1ce",
  danger: "#962e1f",
  "danger-tint": "#fbe8e5",
} as const

/** Every foreground the Shiki theme emits; each must be ≥ 4.5:1 on COLOR.panel. */
export const SHIKI_FOREGROUNDS = [
  "#ececec", // default / variables / functions
  "#b4ce37", // keywords, storage, inserted lines, headings
  "#e5cb9b", // strings, numbers, constants
  "#9c9c9c", // comments
  "#a8d4e0", // types, classes, support types
  "#b8b8bc", // punctuation, operators
  "#f0ae95", // deleted lines
] as const
