// A stand-in for NOAA's GRIB filter, for tests, evals and recordings that must
// not depend on the day's wind. It answers the request src/lib/forecast/winds.ts
// sends with a real GRIB2 file in which every grid point has the same wind, so
// the decoder runs as it does on live data. test/fixtures/ holds live captures.
//
// Serve it at WINDS_PATH and point B4_GFS_BASE_URL at the server.

export const WINDS_PATH = "/cgi-bin/filter_gfs_0p25_1hr.pl"

const STEP_DEG = 0.25
const FT_PER_M = 3.28084
const MPS_PER_KT = 1852 / 3600

/** The standard atmosphere's height for a pressure, in meters. */
const heightOf = (mb) => 44330.77 * (1 - (mb / 1013.25) ** 0.190263)

/** One GRIB2 section: its length and number, then the body `write` fills in. */
function section(number, length, write) {
  const view = new DataView(new ArrayBuffer(length))
  view.setUint32(0, length)
  view.setUint8(4, number)
  write(view)
  return new Uint8Array(view.buffer)
}

/** A message whose field has one value everywhere: a reference value and no packed bits. */
function message({ run, hour, box, category, parameter, levelType, level, value }) {
  const columns = Math.round((box.right - box.left) / STEP_DEG) + 1
  const rows = Math.round((box.top - box.bottom) / STEP_DEG) + 1
  const sections = [
    section(1, 21, (v) => {
      v.setUint16(5, 7)
      v.setUint8(9, 2)
      v.setUint8(10, 1)
      v.setUint8(11, 1)
      v.setUint16(12, run.getUTCFullYear())
      v.setUint8(14, run.getUTCMonth() + 1)
      v.setUint8(15, run.getUTCDate())
      v.setUint8(16, run.getUTCHours())
      v.setUint8(20, 1)
    }),
    section(3, 72, (v) => {
      v.setUint32(6, columns * rows)
      v.setUint8(14, 6)
      v.setUint32(30, columns)
      v.setUint32(34, rows)
      v.setUint32(46, box.bottom * 1e6)
      v.setUint32(50, ((box.left + 360) % 360) * 1e6)
      v.setUint8(54, 0x30)
      v.setUint32(55, box.top * 1e6)
      v.setUint32(59, ((box.right + 360) % 360) * 1e6)
      v.setUint32(63, STEP_DEG * 1e6)
      v.setUint32(67, STEP_DEG * 1e6)
      v.setUint8(71, 0x40)
    }),
    section(4, 34, (v) => {
      v.setUint8(9, category)
      v.setUint8(10, parameter)
      v.setUint8(11, 2)
      v.setUint8(13, 96)
      v.setUint8(17, 1)
      v.setUint32(18, hour)
      v.setUint8(22, levelType)
      v.setUint32(24, level)
      v.setUint8(28, 255)
    }),
    section(5, 21, (v) => {
      v.setUint32(5, columns * rows)
      v.setFloat32(11, value)
    }),
    section(6, 6, (v) => v.setUint8(5, 255)),
    section(7, 5, () => {}),
  ]
  const length = 16 + sections.reduce((sum, s) => sum + s.length, 0) + 4
  const bytes = new Uint8Array(length)
  const view = new DataView(bytes.buffer)
  bytes.set(new TextEncoder().encode("GRIB"))
  view.setUint8(7, 2)
  view.setBigUint64(8, BigInt(length))
  let at = 16
  for (const part of sections) {
    bytes.set(part, at)
    at += part.length
  }
  bytes.set(new TextEncoder().encode("7777"), at)
  return bytes
}

export function windsGrib(url, wind, groundFt = 0) {
  const params = url.searchParams
  const dir = /^\/gfs\.(\d{4})(\d{2})(\d{2})\/(\d{2})\/atmos$/.exec(params.get("dir") ?? "")
  const file = /^gfs\.t(\d{2})z\.pgrb2\.0p25\.f(\d{3})$/.exec(params.get("file") ?? "")
  if (!dir || !file || dir[4] !== file[1]) throw new Error(`not a winds request: ${url.search}`)
  const run = new Date(Date.UTC(+dir[1], +dir[2] - 1, +dir[3], +dir[4]))
  const hour = Number(file[2])
  const validAtUtc = new Date(run.getTime() + hour * 3_600_000).toISOString()
  const edge = (name) => Number(params.get(name))
  const box = {
    top: edge("toplat"),
    bottom: edge("bottomlat"),
    left: edge("leftlon"),
    right: edge("rightlon"),
  }
  const at = { run, hour, box }
  const messages = [
    message({
      ...at,
      category: 3,
      parameter: 5,
      levelType: 1,
      level: 0,
      value: groundFt / FT_PER_M,
    }),
  ]
  for (const name of params.keys()) {
    const mb = Number(/^lev_(\d+)_mb$/.exec(name)?.[1])
    if (!mb) continue
    const height = heightOf(mb)
    const {
      dirDegTrue,
      speedKt,
      tempC = 5,
    } = typeof wind === "function" ? wind(height * FT_PER_M, validAtUtc) : wind
    const from = (dirDegTrue * Math.PI) / 180
    const speed = speedKt * MPS_PER_KT
    for (const [category, parameter, value] of [
      [3, 5, height],
      [0, 0, tempC + 273.15],
      [2, 2, -speed * Math.sin(from)],
      [2, 3, -speed * Math.cos(from)],
    ]) {
      messages.push(message({ ...at, category, parameter, levelType: 100, level: mb * 100, value }))
    }
  }
  return new Uint8Array(Buffer.concat(messages))
}
