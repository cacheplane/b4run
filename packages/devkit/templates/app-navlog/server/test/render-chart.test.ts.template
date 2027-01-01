import type { B4ToolContext } from "@b4run/sdk"
import { describe, expect, it } from "vitest"
import { BASELINE_AIRCRAFT } from "../src/lib/aircraft.ts"
import { computeNavlog } from "../src/lib/navlog.ts"
import { navlogIdOf, rememberNavlog } from "../src/lib/thread-navlogs.ts"
import renderChart from "../src/tools/renderChart.ts"

const ctx = { threadId: "chart" } as unknown as B4ToolContext

function svgOf(part: unknown): string {
  return Buffer.from((part as { source: { value: string } }).source.value, "base64").toString(
    "utf8",
  )
}

const at = (id: string, lat: number, lon: number) =>
  ({ id, kind: "airport", lat, lon, magneticVariationDeg: 0 }) as const
const navlog = computeNavlog({
  aircraft: BASELINE_AIRCRAFT,
  altitudeFt: 4500,
  departureTimeUtc: "2026-10-05T14:00:00Z",
  waypoints: [
    at("KSTP", 44.9346, -93.0603),
    at("<KOWA>", 44.1234, -93.2606),
    at("KRST", 43.9083, -92.49),
  ],
  winds: [
    { dirDegTrue: 320, speedKt: 20 },
    { dirDegTrue: 320, speedKt: 20 },
  ],
})
rememberNavlog("chart", {
  navlog,
  floor: { level: "GO", reasons: [] },
  computedAtMs: Date.now(),
})
const navlogId = navlogIdOf(navlog)
const rowsTo = (id: string) => navlog.legs.filter((leg) => leg.to === id)

describe("renderChart", () => {
  it("charts the navlog's own values, one bar per leg, as text and an inline SVG", async () => {
    const parts = await renderChart({ navlogId, quantity: "fuel remaining" }, ctx)
    const left = (id: string) => rowsTo(id).at(-1)?.fuelRemainingGal
    expect(parts).toHaveLength(2)
    expect(parts[0]).toEqual({
      type: "text",
      text: `Chart "Fuel remaining (gal)": <KOWA> ${left("<KOWA>")}, KRST ${left("KRST")}.`,
    })
    expect(parts[1]).toMatchObject({
      type: "image",
      source: { type: "data", mimeType: "image/svg+xml" },
    })
    const svg = svgOf(parts[1])
    expect(svg.startsWith("<svg")).toBe(true)
    expect(svg).toContain("Fuel remaining (gal)")
    expect(svg).toContain(">KRST<")
  })

  it("adds a leg's climb and cruise rows", async () => {
    const [text] = await renderChart({ navlogId, quantity: "leg time" }, ctx)
    const minutes = (id: string) => rowsTo(id).reduce((sum, row) => sum + row.eteMin, 0)
    expect(rowsTo("<KOWA>")).toHaveLength(2)
    expect(text).toMatchObject({
      text: `Chart "Leg time (min)": <KOWA> ${minutes("<KOWA>")}, KRST ${minutes("KRST")}.`,
    })
  })

  it("escapes labels", async () => {
    const [, image] = await renderChart({ navlogId, quantity: "leg fuel" }, ctx)
    const svg = svgOf(image)
    expect(svg).not.toContain("<KOWA>")
    expect(svg).toContain("&lt;KOWA&gt;")
  })

  it("refuses a navlog from another conversation", async () => {
    const elsewhere = { threadId: "elsewhere" } as unknown as B4ToolContext
    await expect(renderChart({ navlogId, quantity: "fuel remaining" }, elsewhere)).rejects.toThrow(
      /was computed in this conversation/,
    )
  })
})
