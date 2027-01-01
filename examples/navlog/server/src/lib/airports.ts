import { awc } from "./awc.js"

interface AwcAirport {
  readonly icaoId?: string
  readonly name?: string
  readonly state?: string
  readonly lat?: number
  readonly lon?: number
  readonly elev?: number
  readonly magdec?: string
  readonly freqs?: string
  readonly runways?: readonly {
    readonly id: string
    readonly dimension?: string
    readonly surface?: string
    readonly alignment?: number
  }[]
}

export interface Airport {
  readonly id: string
  readonly name: string
  readonly state: string
  readonly lat: number
  readonly lon: number
  readonly elevationFt: number
  /** Signed: east positive, west negative. */
  readonly magneticVariationDeg: number
  readonly frequencies: readonly { readonly name: string; readonly mhz: string }[]
  readonly runways: readonly {
    readonly id: string
    readonly lengthFt: number
    readonly widthFt: number
    readonly surface: string
    readonly alignmentDeg: number
  }[]
}

function titleCase(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/\b[a-z]/g, (ch) => ch.toUpperCase())
}

function variationFrom(magdec: string | undefined): number {
  const m = /^(\d+)([EW])$/.exec((magdec ?? "").trim())
  if (!m) return 0
  const value = Number.parseInt(m[1] as string, 10)
  return m[2] === "W" ? -value : value
}

/**
 * The FAA record aviationweather.gov serves for an airport, or undefined when
 * it has none. lookupAirport and every tool that needs an airport's position
 * read it through here, so they all see the same coordinates.
 */
export async function findAirport(id: string, signal?: AbortSignal): Promise<Airport | undefined> {
  const key = id.trim().toUpperCase()
  const [record] = await awc.getJson<AwcAirport[]>("airport", { ids: key }, signal)
  if (record?.lat === undefined || record.lon === undefined) return undefined
  const frequencies = (record.freqs ?? "")
    .split(";")
    .map((entry) => entry.split(","))
    .filter((parts): parts is [string, string] => parts.length === 2)
    .map(([name, mhz]) => ({ name: name.trim(), mhz: mhz.trim() }))
  const runways = (record.runways ?? []).map((runway) => {
    const [length, width] = (runway.dimension ?? "0x0")
      .split("x")
      .map((n) => Number.parseInt(n, 10))
    return {
      id: runway.id,
      lengthFt: length ?? 0,
      widthFt: width ?? 0,
      surface: runway.surface ?? "",
      alignmentDeg: runway.alignment ?? 0,
    }
  })
  return {
    id: record.icaoId ?? key,
    name: titleCase(record.name ?? key),
    state: record.state ?? "",
    lat: record.lat,
    lon: record.lon,
    // The AWC airport record gives field elevation in meters.
    elevationFt: Math.round((record.elev ?? 0) * 3.28084),
    magneticVariationDeg: variationFrom(record.magdec),
    frequencies,
    runways,
  }
}
