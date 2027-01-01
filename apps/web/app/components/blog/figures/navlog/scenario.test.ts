import { readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import * as testing from "@b4run/testing"
import { compile } from "@mdx-js/mdx"
import matter from "gray-matter"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { webContentRoot } from "../../../../../lib/content-root"
import capture from "./capture.json"
import { observe } from "./observe"
import {
  arrivalTime,
  OPENING_STEP,
  OPENING_VERDICT,
  PLAN_STEPS,
  VERDICT_COPY,
  VERDICTS,
} from "./scenario"
import shown from "./shown.json"
import { toShown } from "./to-shown"

interface MdxNode {
  readonly name?: string | null
  readonly children?: readonly MdxNode[]
}

const webRoot = resolve(webContentRoot(), "..")
const example = resolve(webRoot, "../../examples/navlog")
const { packages, ...recorded } = capture

describe("this workspace", () => {
  beforeEach(() => {
    vi.stubEnv("OPENAI_API_KEY", undefined)
    vi.stubEnv("OPENAI_BASE_URL", undefined)
    // Any day but the recording's: the run must set its own clock.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2031-03-05T17:20:00Z") })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
  })

  it("still plans, checks and files the flight as recorded, on any day", async () => {
    const observed = await observe(testing, webRoot)
    expect(observed).toEqual(recorded)
    expect(toShown(observed)).toEqual(shown)
  }, 180_000)
})

describe("one flight", () => {
  const values = (index: number) => PLAN_STEPS[index]?.fields.map(({ value }) => value)
  const argsOf = (name: string) =>
    recorded.turn.toolCalls.filter((call) => call.name === name).map(({ args }) => args)

  it("opens on the navlog, the step code decides", () => {
    expect(PLAN_STEPS[OPENING_STEP]?.title).toBe("Compute the navlog")
    expect(PLAN_STEPS.map(({ decider }) => decider)).toEqual([
      "model",
      "model",
      "code",
      "model",
      "person",
      "person",
    ])
  })

  it("is on one date throughout", () => {
    expect(recorded.now).toBe("2026-10-10T12:30:00.000Z")
    expect(recorded.turn.finalMessage).toContain('"departureUtc":"2026-10-10 1400Z"')
    const dates = JSON.stringify(recorded).match(/20\d\d-\d\d-\d\d/g) ?? []
    // The day of the flight, and the day after, when the forecasts end.
    expect([...new Set(dates)].sort()).toEqual(["2026-10-10", "2026-10-11"])
  })

  it("shows the recorded values", () => {
    expect(PLAN_STEPS.map((_, index) => values(index))).toEqual([
      [
        "lookupAirport(KSTP), lookupAirport(KRST)",
        "St Paul/St Paul Downtown Holman Fld, 705 ft",
        "Rochester Intl, 1317 ft",
      ],
      [
        "Performance for KSTP, KRST at 4500 ft, cruise 2400 RPM.",
        recorded.turn.subagents[0]?.finalMessage,
      ],
      [
        "KSTP to KRST, 4500 ft, 1400Z, 2400 RPM, 50 gal usable",
        "66 nm",
        "33 min",
        "5.5 gal",
        "380 min",
        "GO",
      ],
      ["GO: KSTP and KRST are both VFR right now.", "5.5 gal", "6:20"],
      [`fileFlightPlan(${recorded.filing.asked.navlogId})`, "None"],
      [
        "261010-KSTP-KRST.txt",
        recorded.filing.filed[0]?.content.trim(),
        '{"status":"recorded","path":"flight-plans/261010-KSTP-KRST.txt","transmitted":false}',
      ],
    ])
  })

  it("is right that the model sent no coordinate, time en route, fuel or winds", () => {
    const [sent] = argsOf("computeNavlog")
    expect(sent).toMatchObject({
      departureTimeUtc: "1400Z",
      waypoints: [
        { id: "KSTP", kind: "airport" },
        { id: "KRST", kind: "airport" },
      ],
    })
    expect(JSON.stringify(sent)).not.toMatch(/lat|lon|elevation/)
    expect(Object.keys(sent ?? {}).sort()).toEqual([
      "aircraft",
      "altitudeFt",
      "departureTimeUtc",
      "personsOnBoard",
      "stations",
      "waypoints",
    ])
  })

  it("wrote nothing until a person answered", () => {
    expect(recorded.filing.filedWhileWaiting).toEqual([])
    expect(recorded.filing.filed).toHaveLength(1)
  })
})

describe("the call and the floor", () => {
  it("only ever raises the model's call", () => {
    expect(OPENING_VERDICT).toBe("stratus")
    expect(
      VERDICTS.map(({ id, model, floor, shown: seen }) => [
        id,
        model.level,
        floor.level,
        seen.level,
      ]),
    ).toEqual([
      ["stratus", "GO", "NO-GO", "NO-GO"],
      ["gusts", "GO", "CAUTION", "CAUTION"],
      ["clear", "GO", "GO", "GO"],
      ["careful", "NO-GO", "GO", "NO-GO"],
    ])
  })

  it("says what the recording shows", () => {
    expect(VERDICTS.map(({ summary }) => summary)).toEqual([
      "KRST is VFR now and forecast IFR when the flight arrives. Code raises the GO to NO-GO.",
      "The forecast has gusts of 25 kt at KRST. Code raises the GO to CAUTION.",
      "None of the floor's rules objected, so the model's GO stands.",
      "The floor is GO, and the model's NO-GO still stands. Code never lowers a call.",
    ])
    expect(VERDICTS.map(arrivalTime)).toEqual(["1433Z", "1433Z", "1433Z", "1433Z"])
    for (const { airports } of Object.values(recorded.cases))
      expect(airports.map(({ categoryNow }) => categoryNow)).toEqual(["VFR", "VFR"])
  })
})

describe("the post", () => {
  const post = readFileSync(
    join(webContentRoot(), "blog/2026-10-10-how-we-built-navlog.mdx"),
    "utf8",
  )
  const source = (file: string) => readFileSync(join(example, file), "utf8")

  it.each(["WhoDecided", "VerdictFloor"])("uses %s once, inside a Figure", async (name) => {
    const parents: (string | null | undefined)[] = []
    const visit = (node: MdxNode) => {
      for (const child of node.children ?? []) {
        if (child.name === name) parents.push(node.name)
        visit(child)
      }
    }
    await compile(matter(post).content, {
      remarkPlugins: [() => (tree: unknown) => visit(tree as MdxNode)],
    })
    expect(parents).toEqual(["Figure"])
  })

  it("names the version that was recorded", () => {
    expect(new Set(Object.values(packages)).size).toBe(1)
    expect(post).toContain(`**B4.run ${packages["@b4run/core"]}**`)
  })

  it("shows the example's own code", () => {
    const blocks = [...post.matchAll(/```ts title="([^"]+)"\n([\s\S]*?)```/g)]
    expect(blocks.map(([, file]) => file)).toEqual([
      "server/src/tools/resolveDeparture.ts",
      "server/src/tools/computeNavlog.ts",
      "web/app/lib/verdict.ts",
      "server/src/app/navlog/index.ts",
    ])
    for (const [, file = "", code = ""] of blocks) expect(source(file)).toContain(code.trim())
  })

  it("names files that are there", () => {
    const tree = post.match(/```text\n([\s\S]*?)```/)?.[1] ?? ""
    expect(tree.match(/\w+\.ts/g)).toEqual([
      "index.ts",
      "computeNavlog.ts",
      "resolveDeparture.ts",
      "fileFlightPlan.ts",
    ])
    for (const file of [
      "src/app/navlog/index.ts",
      "src/app/navlog/evals/navlog-quality.eval.ts",
      "src/app/navlog/subagents/performance/index.ts",
      "src/tools/fileFlightPlan.ts",
    ])
      expect(source(join("server", file))).not.toBe("")
  })

  it("words a raised call as the app's card does", () => {
    const card = source("web/app/components/VerdictCard.tsx")
    expect(card).toContain("The agent said {raisedFrom}:")
    expect(VERDICT_COPY.agentSaid("GO")).toBe("The agent said GO:")
  })

  it("is right about the 39 hours", () => {
    expect(source("server/test/resolve-departure.test.ts")).toMatch(
      /0005Z on 8 Oct: a model that did this sum itself called\s+\/\/ "tomorrow 1500Z" 39 hours out/,
    )
    expect(post).toContain('"tomorrow 1500Z" was 39 hours away. It was 15.')
  })

  it("is right about the scorers", () => {
    const evals = source("server/src/app/navlog/evals/navlog-quality.eval.ts")
    expect(evals).toContain('name: "bottom-line-respects-floor"')
    expect(evals).toContain("sum - parsed.data.totals.fuelGal")
  })

  it("is right that the scripted evals can't fail the floor scorer", () => {
    const scripts = source("server/src/app/navlog/evals/navlog-quality.fixtures.ts")
    expect(scripts.match(/level: "[A-Z-]+"/g)).toEqual(['level: "NO-GO"'])
    expect(post).toContain("The scripted brief always says NO-GO")
  })

  it("is right about what the floor leaves out and what the subagent works out", () => {
    const floor = source("server/src/lib/forecast/verdict.ts")
    expect(floor).not.toMatch(/runway|crosswind|terrain/i)
    expect(post).toContain("It doesn't check runway length, crosswind or terrain")
    expect(source("server/src/app/navlog/subagents/performance/index.ts")).toContain(
      "Interpolate between rows",
    )
  })

  it("is right that a made-up latitude and speed have no effect", () => {
    const { miscopied, cases, filing } = recorded
    expect(miscopied.sentLatitude).toBe(44.9083)
    expect(miscopied.latitude).toEqual([44.9346, 43.9083])
    expect(miscopied.distanceNm).toBe(cases.clear.totals.distanceNm)
    expect(Number(miscopied.item15.slice(1, 5))).toBe(999)
    expect(Object.keys(miscopied.asked)).toEqual(["navlogId"])
    expect(miscopied.filed).toEqual(filing.filed)
    expect(post).toContain(`the distance is still ${miscopied.distanceNm} nm`)
    expect(post).toContain("Send a flight plan with a speed of 999 knots")
  })

  it("is right that a NO-GO is refused only after the person approves", () => {
    const { refusal, cases } = recorded
    expect(cases.stratus.floor.level).toBe("NO-GO")
    expect(refusal.askedFirst).toBe("fileFlightPlan")
    expect(refusal.result).toContain("the verdict floor is NO-GO, so this plan cannot be filed")
    expect(refusal.filed).toEqual([])
    expect(post).toContain("**The filing checks run after the pilot approves.**")
  })

  it("is right about the hour and about what is kept in memory", () => {
    const tool = source("server/src/tools/fileFlightPlan.ts")
    expect(tool).toContain("const MAX_NAVLOG_AGE_MIN = 60\n")
    expect(source("server/src/lib/thread-navlogs.ts")).toContain(
      "const threads = new Map<string, ThreadRecord>()",
    )
  })
})
