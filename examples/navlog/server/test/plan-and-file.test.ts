import { cp, mkdir, mkdtemp, readFile, rm } from "node:fs/promises"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { type AgentRunResult, createAgentHarness, script } from "@b4run/testing"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

/**
 * The route run for real against a scripted model that gets its tool calls
 * wrong: what reaches the navlog and the recorded flight plan must be what code
 * computed. No provider key; aviationweather.gov is stubbed.
 */

const exampleRoot = fileURLToPath(new URL("..", import.meta.url))
const HOUR_MS = 3_600_000
const pad = (n: number) => String(n).padStart(2, "0")
const ddhhmm = (ms: number) => {
  const at = new Date(ms)
  return `${pad(at.getUTCDate())}${pad(at.getUTCHours())}${pad(at.getUTCMinutes())}`
}
/** An hour from now, as a pilot says it. */
const DEPARTURE = `${ddhhmm(Date.now() + HOUR_MS).slice(2)}Z`

/** `elev` in meters, as AWC sends it. Duluth's weather is below VFR minimums. */
const AIRPORTS = [
  { icaoId: "KSTP", lat: 44.9346, lon: -93.0603, elev: 215, magdec: "00E" },
  { icaoId: "KRST", lat: 43.9083, lon: -92.49, elev: 401, magdec: "00E" },
  { icaoId: "KDLH", lat: 46.8421, lon: -92.1936, elev: 435, magdec: "01W" },
]

function weather(url: URL): Response {
  const product = url.pathname.split("/").at(-1)
  const ids = (url.searchParams.get("ids") ?? "").split(",")
  const now = Date.now()
  const json = (body: unknown) => new Response(JSON.stringify(body))
  if (product === "airport") return json(AIRPORTS.filter((a) => ids.includes(a.icaoId)))
  if (product === "metar") {
    return json(
      ids.map((icaoId) => ({
        icaoId,
        rawOb: `METAR ${icaoId}`,
        fltCat: icaoId === "KDLH" ? "LIFR" : "VFR",
        reportTime: new Date(now).toISOString(),
      })),
    )
  }
  if (product === "taf") {
    const period = { from: (now - HOUR_MS) / 1000, to: (now + 24 * HOUR_MS) / 1000 }
    return json(
      ids.map((icaoId) => ({
        icaoId,
        rawTAF: `TAF ${icaoId}`,
        validTimeFrom: period.from,
        validTimeTo: period.to,
        fcsts: [
          {
            timeFrom: period.from,
            timeTo: period.to,
            visib: icaoId === "KDLH" ? "1/4" : "6+",
            clouds: [],
          },
        ],
      })),
    )
  }
  if (product === "windtemp") {
    const forUse = `${ddhhmm(now - HOUR_MS).slice(2)}-${ddhhmm(now + 12 * HOUR_MS).slice(2)}Z`
    return new Response(
      [
        `DATA BASED ON ${ddhhmm(now - 2 * HOUR_MS)}Z`,
        `VALID ${ddhhmm(now + 6 * HOUR_MS)}Z   FOR USE ${forUse}. TEMPS NEG ABV 24000`,
        "",
        "FT  3000    6000    9000   12000",
        "MSP 3220 3220+05 3220+00 3220-05",
      ].join("\n"),
    )
  }
  return json([])
}

/**
 * A copy of the app for this file alone. It records plans and keeps its own
 * databases, so it must not share .b4/ with another test or with your own runs.
 * It sits under the example so that its imports still resolve.
 */
async function copyOfTheApp(): Promise<string> {
  await mkdir(join(exampleRoot, ".b4"), { recursive: true })
  const copy = await mkdtemp(join(exampleRoot, ".b4", "plan-and-file-"))
  for (const path of [
    "src",
    "data",
    "package.json",
    "tsconfig.json",
    "b4.config.ts",
    "workspace/AGENTS.md",
    "workspace/aircraft",
    "workspace/poh",
    "workspace/regs",
  ]) {
    await cp(join(exampleRoot, path), join(copy, path), { recursive: true })
  }
  return copy
}

interface Schema {
  readonly properties?: Record<string, Schema>
  readonly items?: Schema
}

const resultOf = (run: AgentRunResult, name: string): string =>
  String(run.toolResults.filter((entry) => entry.name === name).at(-1)?.content)

describe("planning and filing against a model that copies wrongly", () => {
  let h: Awaited<ReturnType<typeof createAgentHarness>>
  let appRoot: string

  beforeAll(async () => {
    const realFetch = globalThis.fetch
    vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input))
      return url.hostname === "aviationweather.gov" ? weather(url) : realFetch(input, init)
    })
    appRoot = await copyOfTheApp()
    h = await createAgentHarness({ appRoot, route: "/navlog#agent" })
  }, 120_000)

  afterAll(async () => {
    await h?.close()
    vi.unstubAllGlobals()
    await rm(appRoot, { recursive: true, force: true })
  })

  const plan = async (waypoints: readonly Record<string, unknown>[]) => {
    const input = `Plan ${waypoints.map((wp) => wp.id).join(" to ")}.`
    const run = await h.run({
      input,
      fixtures: script()
        .user(input)
        .callsTool("resolveDeparture", { departure: DEPARTURE })
        .callsTool("computeNavlog", { waypoints, altitudeFt: 4500, departureTimeUtc: DEPARTURE })
        .replies("Planned."),
    })
    return JSON.parse(resultOf(run, "computeNavlog"))
  }

  /** Ask to file, approve the call, and return the approval and the run after it. */
  const file = async (args: Record<string, unknown>) => {
    const asked = await h.run({
      input: "File it.",
      fixtures: script().user("File it.").callsTool("fileFlightPlan", args).replies("Done."),
    })
    const [approval] = asked.interrupts
    if (approval === undefined) throw new Error("fileFlightPlan did not ask for approval")
    const run = await h.resume({
      resume: [{ interruptId: approval.interruptId, status: "resolved", payload: "once" }],
    })
    return { approval, result: resultOf(run, "fileFlightPlan") }
  }

  it("flies to Rochester's own latitude, and files the computed item 15", async () => {
    h.reset()
    // One digit of KRST's latitude wrong: this used to return 24 nm instead of 66.
    const navlog = await plan([
      { id: "KSTP", kind: "airport", lat: 44.9346, lon: -93.0603 },
      { id: "KRST", kind: "airport", lat: 44.9083, lon: -92.49 },
    ])
    expect(navlog.totals.distanceNm).toBe(66)
    expect(navlog.waypoints[1]).toMatchObject({ id: "KRST", lat: 43.9083 })
    expect(navlog.forecast.verdictFloor.level).toBe("GO")

    const { approval, result } = await file({
      navlogId: navlog.navlogId,
      flightPlan: { ...navlog.flightPlan, item15: "N0999VFR DCT" },
    })
    // The fields the model invented are gone before the approval card sees them.
    expect(approval.kind === "tool" && JSON.parse(approval.detail.argsPreview)).toEqual({
      navlogId: navlog.navlogId,
    })
    const { path } = JSON.parse(result)
    await expect(readFile(join(appRoot, "workspace", path), "utf8")).resolves.toContain(
      "-N0110VFR DCT\n",
    )
  }, 120_000)

  it("does not file a NO-GO floor, even once approved", async () => {
    h.reset()
    const navlog = await plan([{ id: "KSTP" }, { id: "KDLH" }])
    expect(navlog.forecast.verdictFloor.level).toBe("NO-GO")
    const { result } = await file({ navlogId: navlog.navlogId })
    expect(result).toContain(
      "the verdict floor is NO-GO, so this plan cannot be filed: KDLH IFR at ETA",
    )
  }, 120_000)

  it("does not file another conversation's navlog", async () => {
    h.reset()
    const navlog = await plan([{ id: "KSTP" }, { id: "KRST" }])
    h.reset()
    const { result } = await file({ navlogId: navlog.navlogId })
    expect(result).toContain(`no navlog ${navlog.navlogId} was computed in this conversation`)
  }, 120_000)

  it("offers the model no field for a coordinate, a distance or a flight plan item", async () => {
    const journal = await fetch(new URL("/__aimock/journal", h.baseUrl))
    const [entry] = (await journal.json()) as {
      body: { tools: { function: { name: string; parameters: Schema } }[] }
    }[]
    const fields = (name: string): Record<string, Schema> =>
      entry?.body.tools.find((tool) => tool.function.name === name)?.function.parameters
        .properties ?? {}
    expect(Object.keys(fields("fileFlightPlan")).sort()).toEqual([
      "navlogId",
      "personsOnBoard",
      "remarks",
    ])
    expect(Object.keys(fields("renderChart")).sort()).toEqual(["navlogId", "quantity"])
    expect(Object.keys(fields("computeNavlog")).sort()).toEqual([
      "aircraft",
      "altitudeFt",
      "departureTimeUtc",
      "personsOnBoard",
      "stations",
      "waypoints",
    ])
    for (const tool of ["computeNavlog", "findRouteStations", "getAdvisories"]) {
      const waypoint = fields(tool).waypoints?.items?.properties ?? {}
      expect(Object.keys(waypoint).sort(), tool).toEqual(["id", "kind"])
    }
  })
})
