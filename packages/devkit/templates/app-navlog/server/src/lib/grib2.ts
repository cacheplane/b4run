/**
 * Just enough of GRIB2 (WMO FM 92) to read the small subsets NOAA's GRIB filter
 * serves: one field per message, on a regular latitude-longitude grid, packed
 * as plain scaled integers. Anything else throws, so a change in what the
 * service sends is an error and never a wrong number.
 */
export interface GribField {
  /** When the model run started. */
  readonly runMs: number
  /** The run's start plus the forecast hour: the instant the values are for. */
  readonly validMs: number
  /** WMO code table 4.1 and 4.2 numbers, e.g. 2 and 2 for the eastward wind. */
  readonly category: number
  readonly parameter: number
  /** WMO code table 4.5: 1 is the ground, 100 a pressure level in pascals. */
  readonly levelType: number
  readonly level: number
  readonly grid: LatLonGrid
  /** Row by row from `grid.lat1`, each row from `grid.lon1` eastward. */
  readonly values: readonly number[]
}

export interface LatLonGrid {
  readonly columns: number
  readonly rows: number
  readonly lat1: number
  /** 0 to 360, east. */
  readonly lon1: number
  /** Negative when the rows run southward. */
  readonly latStep: number
  readonly lonStep: number
}

const HOUR_MS = 3_600_000

/** GRIB integers carry their sign in the top bit, not as two's complement. */
const signed8 = (raw: number): number => (raw & 0x80 ? -(raw & 0x7f) : raw)
const signed16 = (raw: number): number => (raw & 0x8000 ? -(raw & 0x7fff) : raw)
const signed32 = (raw: number): number => (raw >= 0x8000_0000 ? -(raw - 0x8000_0000) : raw)

function expect(ok: boolean, what: string): asserts ok {
  if (!ok) throw new Error(`unsupported GRIB2 data: ${what}`)
}

/** Every message in the file, in order. */
export function parseGrib2(bytes: Uint8Array): GribField[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const fields: GribField[] = []
  let at = 0
  try {
    while (at < bytes.length) {
      // "GRIB", then the discipline (0, meteorological) and the edition (2).
      expect(view.getUint32(at) === 0x47524942, `no GRIB marker at byte ${at}`)
      expect(view.getUint8(at + 6) === 0, `discipline ${view.getUint8(at + 6)}`)
      expect(view.getUint8(at + 7) === 2, `edition ${view.getUint8(at + 7)}`)
      const length = Number(view.getBigUint64(at + 8))
      fields.push(parseMessage(view, at, length))
      at += length
    }
  } catch (error) {
    // Reading past the end: the download was cut short.
    if (error instanceof RangeError) throw new Error("unsupported GRIB2 data: it ends early")
    throw error
  }
  return fields
}

function parseMessage(view: DataView, start: number, length: number): GribField {
  const sections = new Map<number, number>()
  const end = start + length - 4
  let at = start + 16
  while (at < end) {
    const size = view.getUint32(at)
    const number = view.getUint8(at + 4)
    expect(size >= 5 && !sections.has(number), `section ${number} at byte ${at}`)
    sections.set(number, at)
    at += size
  }
  expect(at === end && view.getUint32(end) === 0x37373737, "a message without its end marker")
  const section = (number: number): number => {
    const offset = sections.get(number)
    expect(offset !== undefined, `a message without section ${number}`)
    return offset
  }

  const time = section(1)
  const runMs = Date.UTC(
    view.getUint16(time + 12),
    view.getUint8(time + 14) - 1,
    view.getUint8(time + 15),
    view.getUint8(time + 16),
    view.getUint8(time + 17),
    view.getUint8(time + 18),
  )

  const gridAt = section(3)
  expect(view.getUint16(gridAt + 12) === 0, `grid template ${view.getUint16(gridAt + 12)}`)
  // Wind components run east and north, not along the grid.
  expect((view.getUint8(gridAt + 54) & 0x08) === 0, "winds relative to the grid")
  // With the usual basic angle, positions are in millionths of a degree.
  for (const offset of [38, 42]) {
    const unit = view.getUint32(gridAt + offset)
    expect(unit === 0 || unit === 0xffff_ffff, `basic angle or subdivisions ${unit}`)
  }
  const scan = view.getUint8(gridAt + 71)
  expect((scan & 0xb0) === 0, `scanning mode ${scan}`)
  const grid: LatLonGrid = {
    columns: view.getUint32(gridAt + 30),
    rows: view.getUint32(gridAt + 34),
    lat1: signed32(view.getUint32(gridAt + 46)) / 1e6,
    lon1: signed32(view.getUint32(gridAt + 50)) / 1e6,
    lonStep: view.getUint32(gridAt + 63) / 1e6,
    latStep: ((scan & 0x40 ? 1 : -1) * view.getUint32(gridAt + 67)) / 1e6,
  }

  const product = section(4)
  expect(view.getUint16(product + 7) === 0, `product template ${view.getUint16(product + 7)}`)
  expect(view.getUint8(product + 17) === 1, "a forecast time that is not in hours")
  const levelScale = signed8(view.getUint8(product + 23))

  const packing = section(5)
  const count = view.getUint32(packing + 5)
  expect(view.getUint16(packing + 9) === 0, `data template ${view.getUint16(packing + 9)}`)
  expect(count === grid.columns * grid.rows, "a grid with values left out")
  expect(view.getUint8(section(6) + 5) === 255, "a bitmap of missing values")
  const reference = view.getFloat32(packing + 11)
  const binary = 2 ** signed16(view.getUint16(packing + 15))
  const decimal = 10 ** signed16(view.getUint16(packing + 17))
  const bits = view.getUint8(packing + 19)

  const data = section(7) + 5
  const packedBytes = view.getUint32(section(7)) - 5
  expect(packedBytes === Math.ceil((count * bits) / 8), `${packedBytes} bytes of packed values`)
  const values: number[] = []
  for (let i = 0; i < count; i++) {
    let packed = 0
    for (let bit = i * bits; bit < (i + 1) * bits; bit++) {
      const byte = view.getUint8(data + (bit >> 3))
      packed = packed * 2 + ((byte >> (7 - (bit & 7))) & 1)
    }
    values.push((reference + packed * binary) / decimal)
  }
  return {
    runMs,
    validMs: runMs + view.getUint32(product + 18) * HOUR_MS,
    category: view.getUint8(product + 9),
    parameter: view.getUint8(product + 10),
    levelType: view.getUint8(product + 22),
    // A level with no value, such as the ground, has every bit set.
    level:
      view.getUint32(product + 24) === 0xffff_ffff
        ? 0
        : view.getUint32(product + 24) / 10 ** levelScale,
    grid,
    values,
  }
}
