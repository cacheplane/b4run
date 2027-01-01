import type { B4ContentPart, B4ToolContext } from "@b4run/sdk"
import type { NavlogLeg } from "../lib/navlog.js"
import { navlogInThread } from "../lib/thread-navlogs.js"

const WIDTH = 480
const BAR_HEIGHT = 22
const GAP = 8
const LABEL_WIDTH = 120
const TOP = 40
const MAX_TEXT = 40

export interface RenderChartInput {
  /** The navlogId computeNavlog returned in this conversation. */
  readonly navlogId: string
  /** What to chart at each waypoint after the origin. */
  readonly quantity: "fuel remaining" | "leg time" | "leg fuel"
}

/** Each quantity's unit, and how a waypoint's rows (a climb, then a cruise) make its bar. */
const QUANTITIES: Readonly<
  Record<
    RenderChartInput["quantity"],
    { readonly unit: string; readonly of: (rows: readonly NavlogLeg[]) => number }
  >
> = {
  "fuel remaining": { unit: "gal", of: (rows) => rows.at(-1)?.fuelRemainingGal ?? 0 },
  "leg time": { unit: "min", of: (rows) => rows.reduce((sum, row) => sum + row.eteMin, 0) },
  "leg fuel": { unit: "gal", of: (rows) => rows.reduce((sum, row) => sum + row.fuelGal, 0) },
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}

/** Cap drawn text so it fits the label column. */
function clip(text: string): string {
  return text.slice(0, MAX_TEXT)
}

function base64(text: string): string {
  let binary = ""
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte)
  return btoa(binary)
}

/**
 * Render a horizontal bar chart of one quantity of a computed navlog, waypoint
 * by waypoint, as an inline SVG. The values are the navlog's own: pass its
 * navlogId, never numbers. Returns a one-line text summary the model always
 * sees, plus the chart image, which is shown to the user and reaches the model
 * only where its provider accepts images in tool results.
 */
export default async (input: RenderChartInput, ctx: B4ToolContext): Promise<B4ContentPart[]> => {
  const { navlog } = navlogInThread(ctx.threadId, input.navlogId)
  const { unit, of } = QUANTITIES[input.quantity]
  const title = `${input.quantity[0]?.toUpperCase()}${input.quantity.slice(1)} (${unit})`
  // One bar per leg, labelled by where it ends: a leg's climb and cruise rows are adjacent.
  const legs: NavlogLeg[][] = []
  for (const row of navlog.legs) {
    const last = legs.at(-1)
    if (last?.[0]?.from === row.from && last[0].to === row.to) last.push(row)
    else legs.push([row])
  }
  const series = legs.map((rows) => ({
    label: rows[0]?.to ?? "",
    value: Math.round(of(rows) * 10) / 10,
  }))
  const max = Math.max(...series.map((entry) => entry.value), 0) || 1
  const height = TOP + series.length * (BAR_HEIGHT + GAP)
  const bars = series
    .map((entry, index) => {
      const y = TOP + index * (BAR_HEIGHT + GAP)
      const width = Math.max(0, Math.round(((WIDTH - LABEL_WIDTH - 60) * entry.value) / max))
      return (
        `<text x="0" y="${y + 16}" font-size="13">${escapeXml(clip(entry.label))}</text>` +
        `<rect x="${LABEL_WIDTH}" y="${y}" width="${width}" height="${BAR_HEIGHT}" fill="#4f46e5"/>` +
        `<text x="${LABEL_WIDTH + width + 6}" y="${y + 16}" font-size="13">${entry.value}</text>`
      )
    })
    .join("")
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${height}" font-family="system-ui, sans-serif"><text x="0" y="22" font-size="16" font-weight="600">${escapeXml(clip(title))}</text>${bars}</svg>`
  const summary = `Chart "${title}": ${series.map((entry) => `${entry.label} ${entry.value}`).join(", ")}.`
  return [
    { type: "text", text: summary },
    { type: "image", source: { type: "data", value: base64(svg), mimeType: "image/svg+xml" } },
  ]
}
