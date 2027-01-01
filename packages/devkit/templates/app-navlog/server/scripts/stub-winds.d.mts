// Types for stub-winds.mjs, so the TypeScript tests can import it.

export interface StubWind {
  readonly dirDegTrue: number
  readonly speedKt: number
  /** Default 5. */
  readonly tempC?: number
}

/** The path the winds client asks for. */
export const WINDS_PATH: string

/**
 * What NOAA's GRIB filter would send for `url` if the wind were `wind` all over
 * the box: a GRIB2 file. A function gets each level's altitude and the
 * forecast's valid time.
 */
export function windsGrib(
  url: URL,
  wind: StubWind | ((altitudeFt: number, validAtUtc: string) => StubWind),
  /** The ground under the box, in feet. Default 0. */
  groundFt?: number,
): Uint8Array<ArrayBuffer>
