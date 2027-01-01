import { type GribField, parseGrib2 } from "./grib2.js"

/** Winds and temperatures aloft over a box of GFS grid points, for one instant. */
export interface WindsGrid {
  readonly runMs: number
  readonly validMs: number
  readonly points: readonly GridPoint[]
}

export interface GridPoint {
  readonly lat: number
  /** -180 to 180, east positive. */
  readonly lon: number
  /** Lowest first, and only those above the model's ground. */
  readonly levels: readonly WindLevel[]
}

/** The wind as the model gives it, toward the east and the north, at a height above sea level. */
export interface WindLevel {
  readonly altitudeFt: number
  readonly eastKt: number
  readonly northKt: number
  readonly tempC: number
}

export interface WindAtLevel {
  /** Where the wind is from, whole degrees: 360 is north, and 0 only goes with no wind. */
  readonly dirDegTrue: number
  readonly speedKt: number
  readonly tempC: number
}

/** The pressure levels to ask for: in any weather they span 2,000 to 12,000 ft. */
export const PRESSURE_LEVELS_MB = [1000, 975, 950, 925, 900, 850, 800, 750, 700, 650, 600] as const

const GROUND = 1
const PRESSURE = 100
const FT_PER_M = 3.28084
const KT_PER_MPS = 3600 / 1852
const KELVIN = 273.15

/** WMO category and parameter numbers of the four fields. */
const TEMPERATURE = [0, 0] as const
const EASTWARD = [2, 2] as const
const NORTHWARD = [2, 3] as const
const HEIGHT = [3, 5] as const

/** Read the GRIB filter's answer into grid points. Throws when a field or a level is missing. */
export function parseWindsGrid(bytes: Uint8Array): WindsGrid {
  const fields = parseGrib2(bytes)
  const first = fields[0]
  if (first === undefined) throw new Error("the winds forecast is empty")
  for (const field of fields) {
    if (
      field.runMs !== first.runMs ||
      field.validMs !== first.validMs ||
      JSON.stringify(field.grid) !== JSON.stringify(first.grid)
    ) {
      throw new Error("the winds forecast mixes times or grids")
    }
  }
  const find = ([category, parameter]: readonly [number, number], type: number, level: number) => {
    const field = fields.find(
      (f) =>
        f.category === category &&
        f.parameter === parameter &&
        f.levelType === type &&
        f.level === level,
    )
    if (field === undefined) {
      throw new Error(`the winds forecast has no field ${category}.${parameter} at level ${level}`)
    }
    return field
  }
  const ground = find(HEIGHT, GROUND, 0)
  const layers = PRESSURE_LEVELS_MB.map((mb) => ({
    height: find(HEIGHT, PRESSURE, mb * 100),
    east: find(EASTWARD, PRESSURE, mb * 100),
    north: find(NORTHWARD, PRESSURE, mb * 100),
    temperature: find(TEMPERATURE, PRESSURE, mb * 100),
  }))
  const { grid } = first
  const points = first.values.map((_, i): GridPoint => {
    const value = (field: GribField): number => field.values[i] as number
    const lon = grid.lon1 + (i % grid.columns) * grid.lonStep
    return {
      lat: grid.lat1 + Math.floor(i / grid.columns) * grid.latStep,
      lon: lon > 180 ? lon - 360 : lon,
      // Below its own ground the model only extrapolates.
      levels: layers
        .filter(({ height }) => value(height) > value(ground))
        .map(({ height, east, north, temperature }) => ({
          altitudeFt: value(height) * FT_PER_M,
          eastKt: value(east) * KT_PER_MPS,
          northKt: value(north) * KT_PER_MPS,
          tempC: value(temperature) - KELVIN,
        }))
        .sort((a, b) => a.altitudeFt - b.altitudeFt),
    }
  })
  return { runMs: first.runMs, validMs: first.validMs, points }
}

/** A level's wind as a pilot reads it: whole degrees and knots, north as 360, and 0 at 0 when it is calm. */
export function windAt(level: WindLevel): WindAtLevel {
  const speedKt = Math.round(Math.hypot(level.eastKt, level.northKt))
  const from = (Math.atan2(-level.eastKt, -level.northKt) * 180) / Math.PI
  return {
    dirDegTrue: speedKt === 0 ? 0 : (Math.round(from) + 360) % 360 || 360,
    speedKt,
    tempC: Math.round(level.tempC),
  }
}

/** The wind at an altitude between two levels, each component in proportion; null outside them. */
export function interpolateWind(
  levels: readonly WindLevel[],
  altitudeFt: number,
): WindAtLevel | null {
  const upper = levels.findIndex((level) => level.altitudeFt >= altitudeFt)
  const hi = levels[upper]
  const lo = levels[upper - 1] ?? (hi?.altitudeFt === altitudeFt ? hi : undefined)
  if (hi === undefined || lo === undefined) return null
  const t = hi === lo ? 0 : (altitudeFt - lo.altitudeFt) / (hi.altitudeFt - lo.altitudeFt)
  const between = (key: keyof WindLevel): number => lo[key] + (hi[key] - lo[key]) * t
  return windAt({
    altitudeFt,
    eastKt: between("eastKt"),
    northKt: between("northKt"),
    tempC: between("tempC"),
  })
}
