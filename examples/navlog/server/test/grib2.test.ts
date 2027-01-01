import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { parseGrib2 } from "../src/lib/grib2.ts"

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

  it("refuses what it does not know how to read, and a download cut short", () => {
    expect(() => parseGrib2(bytes.slice(0, bytes.length - 40))).toThrow(/unsupported GRIB2 data/)
    expect(() => parseGrib2(new TextEncoder().encode("<!DOCTYPE html><html>"))).toThrow(
      /no GRIB marker/,
    )
    // Section 5 of the first message starts at byte 143; its template is 9 further on.
    const packedAnotherWay = bytes.slice()
    packedAnotherWay[143 + 10] = 3
    expect(() => parseGrib2(packedAnotherWay)).toThrow("unsupported GRIB2 data: data template 3")
  })
})
