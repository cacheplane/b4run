import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import type * as Testing from "@b4run/testing"
import { type Arrival, NOW, serveWeather } from "./weather"

/*
 * Runs examples/navlog for the post: the real route, tools and workspace, with a
 * script in place of the model and weather.ts in place of the weather service.
 * capture.mts records it, and scenario.test.ts runs it again and compares.
 */

type TestingPackage = Pick<typeof Testing, "createAgentHarness" | "script">
type Level = "GO" | "CAUTION" | "NO-GO"

const PLAN =
  "Plan KSTP to KRST at 4500 departing 1400Z in N738ZU (172N, 2400 RPM, 50 gal usable). Do not file it."
const FILE = "File the flight plan."

/** The model's own call in each case, and the forecast it was up against. */
const CASES = {
  clear: { arrival: "clear", level: "GO", reason: "KSTP and KRST are both VFR right now." },
  gusts: { arrival: "gusts", level: "GO", reason: "KSTP and KRST are both VFR right now." },
  stratus: { arrival: "stratus", level: "GO", reason: "KSTP and KRST are both VFR right now." },
  careful: {
    arrival: "clear",
    level: "NO-GO",
    reason: "I'd wait for the next KRST report before leaving.",
  },
} as const satisfies Record<string, { arrival: Arrival; level: Level; reason: string }>

export type CaseId = keyof typeof CASES

/** What the post reads from computeNavlog's result. */
interface Computed {
  readonly totals: {
    readonly distanceNm: number
    readonly eteMin: number
    readonly fuelGal: number
    readonly fuelRemainingGal: number
    readonly reserveMin: number
    readonly reserveOk: boolean
  }
  readonly flightPlan: Record<string, string>
  readonly forecast: {
    readonly airports: readonly {
      readonly id: string
      readonly atUtc: string
      readonly categoryNow: string | null
      readonly categoryAtTime: string | null
      readonly gustKt: number | null
      readonly taf: { readonly raw: string } | null
    }[]
    readonly verdictFloor: { readonly level: Level; readonly reasons: readonly string[] }
  }
}

interface Waypoint {
  readonly id: string
  readonly kind: string
  readonly lat: number
  readonly lon: number
  readonly elevationFt: number
  readonly magneticVariationDeg: number
}
interface ExampleScripts {
  readonly KSTP: Waypoint
  readonly KRST: Waypoint
  readonly DIRECT: Record<string, unknown>
  readonly DIRECT_TABLE: string
  readonly planBrief: (brief: Record<string, unknown>) => string
  readonly planFixtures: (
    plan: Record<string, unknown>,
    judge: string,
  ) => ReturnType<TestingPackage["script"]>
}
interface ExampleVerdict {
  readonly resolveVerdict: (input: { forecast: unknown; answer: string }) => {
    readonly level: Level
    readonly reason: string
    readonly raisedFrom?: Level | null
  } | null
  readonly raiseNote: (verdict: unknown) => string | null
}

type Tool<Out> = (input: unknown, context: unknown) => Promise<Out>

const load = <T>(file: string) => import(/* @vite-ignore */ pathToFileURL(file).href) as Promise<T>

/**
 * Sets the process's clock, which the tools and the example's scripts read, so
 * "1400Z" means the same flight whatever day this runs.
 */
function startClock(iso: string) {
  const RealDate = globalThis.Date
  let offset = RealDate.parse(iso) - RealDate.now()
  globalThis.Date = class extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(RealDate.now() + offset)
      else super(...(args as [number]))
    }
    static now() {
      return RealDate.now() + offset
    }
  } as DateConstructor
  return {
    set: (time: number) => {
      offset = time - RealDate.now()
    },
    restore: () => {
      globalThis.Date = RealDate
    },
  }
}

/** The model's brief in the example's own shape, with this case's call in it. */
function briefFor(scripts: ExampleScripts, { level, reason }: { level: Level; reason: string }) {
  const answer = JSON.parse(
    scripts.planBrief({
      ...scripts.DIRECT,
      reason,
      assumptions: [],
      closing: "Want me to file the plan, try another altitude, or re-brief closer to departure?",
    }),
  ) as { ui: [{ BottomLine: { props: { level: Level } } }] }
  answer.ui[0].BottomLine.props.level = level
  return JSON.stringify(answer)
}

export async function observe(testing: TestingPackage, webRoot: string) {
  const example = resolve(webRoot, "../../examples/navlog")
  const server = join(example, "server")
  const weather = await serveWeather()
  const before = {
    B4_AWC_BASE_URL: process.env.B4_AWC_BASE_URL,
    DATABASE_URL: process.env.DATABASE_URL,
  }
  const app = mkdtempSync(join(tmpdir(), "b4-blog-navlog-"))
  // Before anything loads: the example works out some of its dates on import.
  const clock = startClock(NOW)
  process.env.B4_AWC_BASE_URL = weather.url
  delete process.env.DATABASE_URL
  try {
    for (const name of ["src", "data", "package.json", "tsconfig.json", "b4.config.ts"])
      cpSync(join(server, name), join(app, name), { recursive: true })
    // Only the corpus: a developer's own copy may hold plans the agent saved.
    for (const name of ["AGENTS.md", "aircraft", "poh", "regs"])
      cpSync(join(server, "workspace", name), join(app, "workspace", name), { recursive: true })
    symlinkSync(join(server, "node_modules"), join(app, "node_modules"), "dir")

    const evals = join(app, "src/app/navlog/evals")
    const scripts = await load<ExampleScripts>(join(evals, "navlog-quality.fixtures.ts"))
    const { resolveVerdict, raiseNote } = await load<ExampleVerdict>(
      join(example, "web/app/lib/verdict.ts"),
    )
    const harness = await testing.createAgentHarness({
      appRoot: app,
      route: "/navlog#agent",
      responseSchema: JSON.parse(readFileSync(join(evals, "brief-schema.json"), "utf8")),
    })
    try {
      const plan = async (id: CaseId, minutesLater: number) => {
        const { arrival, level, reason } = CASES[id]
        // The example keeps a weather answer for five minutes, so each case
        // plans the same flight a little later, in a thread of its own.
        clock.set(Date.parse(NOW) + minutesLater * 60_000)
        weather.forecast(arrival)
        harness.reset()
        const run = await harness.run({
          input: PLAN,
          fixtures: scripts.planFixtures(
            {
              input: PLAN,
              departure: "1400Z",
              waypoints: [scripts.KSTP, scripts.KRST],
              navlogTable: scripts.DIRECT_TABLE,
              brief: briefFor(scripts, { level, reason }),
            },
            "no judge runs here",
          ),
        })
        const failed = run.toolResults.filter(({ isError }) => isError)
        if (failed.length > 0) throw new Error(`${id}: ${JSON.stringify(failed)}`)
        if (weather.unexpected.length > 0)
          throw new Error(`${id}: the weather stand-in was asked for ${weather.unexpected}`)
        const computed = JSON.parse(
          String(run.toolResults.find(({ name }) => name === "computeNavlog")?.content),
        ) as Computed
        const verdict = resolveVerdict({ forecast: computed.forecast, answer: run.finalMessage })
        const planned = {
          model: { level, reason },
          floor: computed.forecast.verdictFloor,
          airports: computed.forecast.airports.map((airport) => ({
            id: airport.id,
            atUtc: airport.atUtc,
            categoryNow: airport.categoryNow,
            categoryAtTime: airport.categoryAtTime,
            gustKt: airport.gustKt,
            taf: airport.taf?.raw,
          })),
          totals: computed.totals,
          shown: {
            level: verdict?.level,
            reason: verdict?.reason,
            raisedFrom: verdict?.raisedFrom ?? null,
            note: verdict ? raiseNote(verdict) : null,
          },
        }
        return { run, computed, planned }
      }

      const { run, computed, planned: clear } = await plan("clear", 0)

      // The pilot's second message, in the same thread.
      const filed = () => {
        const folder = join(app, "workspace/flight-plans")
        return existsSync(folder) ? readdirSync(folder) : []
      }
      const waiting = await harness.run({
        input: FILE,
        fixtures: testing
          .script()
          .user(FILE)
          .callsTool("fileFlightPlan", { flightPlan: computed.flightPlan })
          .replies("Recorded the flight plan. It was not transmitted."),
      })
      const filedWhileWaiting = filed()
      const interrupt = waiting.interrupts[0]
      if (interrupt?.kind !== "tool") throw new Error("the filing did not wait for a person")
      const asked = JSON.parse(interrupt.detail.argsPreview) as Pick<Computed, "flightPlan">
      const approved = await harness.resume({
        resume: [{ interruptId: interrupt.interruptId, status: "resolved", payload: "once" }],
      })

      // What the two tools do with a value the model copied wrong: one digit of
      // KRST's latitude, and the speed in the flight plan.
      const tools = join(app, "src/tools")
      const compute = await load<{ default: Tool<Computed> }>(join(tools, "computeNavlog.ts"))
      const file = await load<{ default: Tool<{ status: string }> }>(
        join(tools, "fileFlightPlan.ts"),
      )
      const sent = run.toolCalls.find(({ name }) => name === "computeNavlog")?.args as {
        readonly waypoints: readonly Waypoint[]
      }
      const waypoints = sent.waypoints.map((waypoint) =>
        waypoint.id === "KRST" ? { ...waypoint, lat: waypoint.lat + 1 } : waypoint,
      )
      const moved = await compute.default({ ...sent, waypoints }, {})
      const item15 = "N0999VFR DCT"
      const edited = await file.default(
        { flightPlan: { ...computed.flightPlan, item15 } },
        { fs: { writeFile: async () => {} } },
      )

      return {
        now: NOW,
        turn: {
          input: PLAN,
          toolCalls: run.toolCalls.map(({ name, args }) => ({ name, args })),
          toolResults: run.toolResults
            .filter(({ name }) => name !== "readDoc")
            .map(({ name, content }) => ({ name, content })),
          subagents: run.subagents.map(({ name, toolCalls, finalMessage }) => ({
            name,
            toolCalls,
            finalMessage,
          })),
          finalMessage: run.finalMessage,
        },
        filing: {
          input: FILE,
          flightPlan: asked.flightPlan,
          waitsOn: interrupt.detail.toolName,
          filedWhileWaiting,
          toolResults: approved.toolResults.map(({ name, content, isError }) => ({
            name,
            content,
            isError,
          })),
          filed: filed().map((name) => ({
            name,
            content: readFileSync(join(app, "workspace/flight-plans", name), "utf8"),
          })),
        },
        miscopied: {
          latitude: waypoints.map(({ lat }) => lat),
          distanceNm: moved.totals.distanceNm,
          floor: moved.forecast.verdictFloor,
          item15,
          filing: edited.status,
        },
        cases: {
          clear,
          gusts: (await plan("gusts", 10)).planned,
          stratus: (await plan("stratus", 20)).planned,
          careful: (await plan("careful", 30)).planned,
        },
      }
    } finally {
      await harness.close()
    }
  } finally {
    clock.restore()
    for (const [name, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
    await weather.close()
    rmSync(app, { recursive: true, force: true })
  }
}
