import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { parseGrib2 } from "../src/lib/grib2.ts"
import { parseWindsGrid } from "../src/lib/winds-aloft.ts"

/** A response captured from NOMADS; the file names its URL and when it was fetched. */
const capture = (name: string): Uint8Array =>
  new Uint8Array(
    Buffer.from(
      JSON.parse(readFileSync(new URL(`./fixtures/winds/${name}.json`, import.meta.url), "utf8"))
        .base64,
      "base64",
    ),
  )

describe("parseGrib2", () => {
  const bytes = capture("kstp-krst-f015")
  const fields = parseGrib2(bytes)

  it("reads every field of a captured forecast, with its time, level and grid", () => {
    // Four fields at eleven pressure levels, and the ground's height and temperature.
    expect(fields).toHaveLength(4 * 11 + 2)
    for (const field of fields) {
      expect(new Date(field.runMs).toISOString()).toBe("2027-01-01T00:00:00.000Z")
      expect(new Date(field.validMs).toISOString()).toBe("2027-01-01T15:00:00.000Z")
      expect(field.grid).toEqual({
        columns: 9,
        rows: 9,
        lat1: 43,
        lon1: 266,
        latStep: 0.25,
        lonStep: 0.25,
      })
      expect(field.values).toHaveLength(81)
    }
    expect([...new Set(fields.map((f) => `${f.category}.${f.parameter}`))].sort()).toEqual([
      "0.0",
      "2.2",
      "2.3",
      "3.5",
    ])
  })

  it("unpacks values the atmosphere allows: heights rise as pressure falls", () => {
    const heights = fields
      .filter((f) => f.category === 3 && f.levelType === 100)
      .sort((a, b) => b.level - a.level)
      .map((f) => f.values[0] as number)
    expect(heights).toHaveLength(11)
    expect(heights).toEqual([...heights].sort((a, b) => a - b))
    // 850 mb is about 1,500 m up, and 700 mb about 3,000 m.
    expect(heights[5]).toBeGreaterThan(1300)
    expect(heights[5]).toBeLessThan(1600)
    expect(heights[8]).toBeGreaterThan(2800)
    expect(heights[8]).toBeLessThan(3200)
  })

  it("reads rows that run southward from the north edge", () => {
    // The same file marked as scanned north to south: section 3 is 37 bytes into
    // every message, and its first latitude and scanning mode follow.
    const southward = bytes.slice()
    const view = new DataView(southward.buffer)
    for (let at = 0; at < southward.length; at += Number(view.getBigUint64(at + 8))) {
      view.setUint32(at + 37 + 46, 45e6)
      view.setUint32(at + 37 + 55, 43e6)
      view.setUint8(at + 37 + 71, 0)
    }
    const [field] = parseGrib2(southward)
    expect(field?.grid).toMatchObject({ lat1: 45, latStep: -0.25, lon1: 266, lonStep: 0.25 })
    expect(field?.values).toEqual(fields[0]?.values)
    const north = parseWindsGrid(bytes).points
    const south = parseWindsGrid(southward).points
    // Its first row is the north edge and its last the south one.
    expect(south.map(({ lat }) => lat)).toEqual([...north].reverse().map(({ lat }) => lat))
    expect(south[0]).toEqual({ ...north[0], lat: 45 })
  })

  it("reads a level's scale with its sign in the top bit", () => {
    // 1,000 mb written as 1,000 with a scale of -2, as the sign and magnitude 0x82.
    const scaled = bytes.slice()
    const view = new DataView(scaled.buffer)
    view.setUint8(109 + 23, 0x82)
    view.setUint32(109 + 24, 1000)
    expect(parseGrib2(scaled)[0]?.level).toBe(100_000)
  })

  it("refuses what it does not know how to read, and a download cut short", () => {
    expect(() => parseGrib2(bytes.slice(0, bytes.length - 40))).toThrow(/unsupported GRIB2 data/)
    expect(() => parseGrib2(new TextEncoder().encode("<!DOCTYPE html><html>"))).toThrow(
      /no GRIB marker/,
    )
    // Section 5 of the first message starts at byte 143; its template is 9 further on.
    const packedAnotherWay = bytes.slice()
    packedAnotherWay[143 + 10] = 3
    expect(() => parseGrib2(packedAnotherWay)).toThrow("unsupported GRIB2 data: data template 3")
    const otherUnits = bytes.slice()
    otherUnits[37 + 41] = 1
    expect(() => parseGrib2(otherUnits)).toThrow(/basic angle or subdivisions 1/)
    // One bit fewer a value than the section holds.
    const otherWidth = bytes.slice()
    otherWidth[143 + 19] = (otherWidth[143 + 19] as number) - 1
    expect(() => parseGrib2(otherWidth)).toThrow(/bytes of packed values/)
  })
})
