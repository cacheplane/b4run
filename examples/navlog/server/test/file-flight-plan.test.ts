import { type B4ToolContext, TOOL_DISPLAY_LABEL_MAX } from "@b4run/sdk"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { BASELINE_AIRCRAFT } from "../src/lib/aircraft.ts"
import type { VerdictFloor } from "../src/lib/forecast/types.ts"
import { MAX_POINTS_BETWEEN } from "../src/lib/fpl.ts"
import { computeNavlog } from "../src/lib/navlog.ts"
import { navlogIdOf, rememberNavlog } from "../src/lib/thread-navlogs.ts"
import fileFlightPlan, { display, type FileFlightPlanInput } from "../src/tools/fileFlightPlan.ts"

const GO: VerdictFloor = { level: "GO", reasons: [] }
const writeFile = vi.fn(async (_path: string, _content: string) => ({ bytesWritten: 1 }))
const inThread = (threadId?: string) =>
  ({
    signal: new AbortController().signal,
    fs: { writeFile },
    ...(threadId !== undefined ? { threadId } : {}),
  }) as unknown as B4ToolContext

const KSTP = { kind: "airport", lat: 44.9346, lon: -93.0603, magneticVariationDeg: 0 } as const
const KRST = { kind: "airport", lat: 43.9083, lon: -92.49, magneticVariationDeg: 0 } as const

/** What computeNavlog does at the end of a run: remember the navlog in its thread. */
function computed(
  threadId: string,
  options: { floor?: VerdictFloor; tailNumber?: string; destination?: string; via?: string[] } = {},
): string {
  const via = options.via ?? []
  const navlog = computeNavlog({
    aircraft: { ...BASELINE_AIRCRAFT, tailNumber: options.tailNumber ?? "N738ZU" },
    altitudeFt: 4500,
    departureTimeUtc: "2026-10-05T14:00:00Z",
    waypoints: [
      { id: "KSTP", elevationFt: 705, ...KSTP },
      ...via.map((id, i) => ({ id, ...KSTP, lat: KSTP.lat - (i + 1) / 10 })),
      { id: options.destination ?? "KRST", ...KRST },
    ],
    winds: [...via, "KRST"].map(() => ({ dirDegTrue: 320, speedKt: 20 })),
  })
  rememberNavlog(threadId, { navlog, floor: options.floor ?? GO, computedAtMs: Date.now() })
  return navlogIdOf(navlog)
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date("2026-10-05T12:00:00Z"))
  writeFile.mockClear()
})
afterEach(() => vi.useRealTimers())

describe("fileFlightPlan", () => {
  it("records the computed plan and says it was recorded, not transmitted", async () => {
    const navlogId = computed("file")
    const out = await fileFlightPlan({ navlogId }, inThread("file"))
    expect(writeFile).toHaveBeenCalledWith(
      "flight-plans/261005-KSTP-KRST.txt",
      "(FPL-N738ZU-VG\n-C172/L-SG/C\n-KSTP1400\n-N0110VFR DCT\n-KRST0033\n-DOF/261005\n-E/0707 P/1)\n",
    )
    expect(out).toEqual({
      status: "recorded",
      path: "flight-plans/261005-KSTP-KRST.txt",
      transmitted: false,
    })
  })

  it("adds the pilot's own items and nothing else", async () => {
    const navlogId = computed("pilot")
    await fileFlightPlan(
      { navlogId, personsOnBoard: 3, remarks: "STUDENT SOLO, FIRST LEG." },
      inThread("pilot"),
    )
    const message = writeFile.mock.calls[0]?.[1]
    expect(message).toContain("-DOF/261005 RMK/STUDENT SOLO, FIRST LEG.\n-E/0707 P/3)")
    expect(message).toContain("-N0110VFR DCT\n")
  })

  it("has no way to take a changed item 15: a plan the model sends is not read", async () => {
    const navlogId = computed("altered")
    const altered = { navlogId, item15: "N0999VFR DCT", flightPlan: { item15: "N0999VFR DCT" } }
    await fileFlightPlan(altered as FileFlightPlanInput, inThread("altered"))
    expect(writeFile.mock.calls[0]?.[1]).toContain("-N0110VFR DCT\n")
  })

  it("refuses a NO-GO floor with its reasons", async () => {
    const floor: VerdictFloor = {
      level: "NO-GO",
      reasons: ["KRST IFR at ETA", "reserve 20 min, under 45"],
    }
    const navlogId = computed("no-go", { floor })
    await expect(fileFlightPlan({ navlogId }, inThread("no-go"))).rejects.toThrow(
      "the verdict floor is NO-GO, so this plan cannot be filed: KRST IFR at ETA; reserve 20 min, under 45",
    )
    expect(writeFile).not.toHaveBeenCalled()
  })

  it("files a CAUTION floor: the pilot decides", async () => {
    const floor: VerdictFloor = { level: "CAUTION", reasons: ["forecast preliminary"] }
    const navlogId = computed("caution", { floor })
    await expect(fileFlightPlan({ navlogId }, inThread("caution"))).resolves.toMatchObject({
      status: "recorded",
    })
  })

  it("refuses an id from another conversation, an unknown id, and a call outside one", async () => {
    const navlogId = computed("owner")
    computed("other", { destination: "KMSP" })
    const refused = `no navlog ${navlogId} was computed in this conversation`
    await expect(fileFlightPlan({ navlogId }, inThread("other"))).rejects.toThrow(refused)
    await expect(fileFlightPlan({ navlogId }, inThread("new"))).rejects.toThrow(refused)
    await expect(fileFlightPlan({ navlogId }, inThread())).rejects.toThrow(refused)
    await expect(
      fileFlightPlan({ navlogId: "KSTP-KRST-00000000" }, inThread("owner")),
    ).rejects.toThrow("no navlog KSTP-KRST-00000000 was computed in this conversation")
    expect(writeFile).not.toHaveBeenCalled()
  })

  it("refuses a navlog an hour old, and files it once it is computed again", async () => {
    const navlogId = computed("stale")
    vi.setSystemTime(new Date("2026-10-05T12:59:00Z"))
    await expect(fileFlightPlan({ navlogId }, inThread("stale"))).resolves.toBeDefined()
    vi.setSystemTime(new Date("2026-10-05T13:00:00Z"))
    await expect(fileFlightPlan({ navlogId }, inThread("stale"))).rejects.toThrow(
      /computed 60 minutes ago.*compute the navlog again/,
    )
    computed("stale")
    await expect(fileFlightPlan({ navlogId }, inThread("stale"))).resolves.toBeDefined()
  })

  it("refuses an item the form cannot take, before writing anything", async () => {
    const bad = async (threadId: string, input: Partial<FileFlightPlanInput>, navlogId: string) =>
      fileFlightPlan({ navlogId, ...input }, inThread(threadId))
    const plain = computed("bad")
    await expect(bad("bad", { personsOnBoard: 9 }, plain)).rejects.toThrow(/item 19 must be/)
    await expect(bad("bad", { remarks: "X)\n(FPL-N1" }, plain)).rejects.toThrow(/item 18 must be/)
    const tail = computed("bad", { tailNumber: "N738-ZU" })
    await expect(bad("bad", {}, tail)).rejects.toThrow(/item 7 must be/)
    const destination = computed("bad", { destination: "../x" })
    await expect(bad("bad", {}, destination)).rejects.toThrow(/item 16 must be/)
    expect(writeFile).not.toHaveBeenCalled()
  })

  it("refuses a departure that has passed", async () => {
    vi.setSystemTime(new Date("2026-10-05T13:30:00Z"))
    const navlogId = computed("passed")
    vi.setSystemTime(new Date("2026-10-05T14:01:00Z"))
    await expect(fileFlightPlan({ navlogId }, inThread("passed"))).rejects.toThrow(
      "this navlog's departure, 2026-10-05T14:00:00.000Z, has passed",
    )
    expect(display.running({ navlogId })).toBe(
      "File nothing: the departure, 2026-10-05T14:00:00.000Z, has passed",
    )
    expect(writeFile).not.toHaveBeenCalled()
  })

  it("files remarks exactly as the card's row shows them, or not at all", async () => {
    const navlogId = computed("remarks")
    const lower = { navlogId, remarks: "Student solo" }
    expect(display.running(lower)).toMatch(/^File nothing: item 18 must be/)
    await expect(fileFlightPlan(lower, inThread("remarks"))).rejects.toThrow(/item 18 must be/)
  })
})

describe("the approval card's title", () => {
  it("shows every item code built, the pilot's people on board included", () => {
    const navlogId = computed("card")
    expect(display.running({ navlogId, personsOnBoard: 2, remarks: "SOLO" })).toBe(
      "File N738ZU VG C172/L SG/C KSTP1400 N0110VFR DCT KRST0033 DOF/261005 E/0707 P/2",
    )
  })

  it("holds the longest route computeNavlog accepts, uncut", async () => {
    const via = Array.from({ length: MAX_POINTS_BETWEEN }, (_, i) => `ABCD${i}`)
    const navlogId = computed("longest", { tailNumber: "N738ZUX", via })
    const title = display.running({ navlogId })
    expect(title.length).toBeLessThanOrEqual(TOOL_DISPLAY_LABEL_MAX)
    await fileFlightPlan({ navlogId }, inThread("longest"))
    const filed = writeFile.mock.calls[0]?.[1] ?? ""
    for (const item of filed.replace(/^\(FPL-|\)\s*$/g, "").split(/\n?-/)) {
      expect(title).toContain(item)
    }
  })

  it("says first that nothing will be filed, and never repeats a made-up id", () => {
    expect(display.running({ navlogId: "KSTP-KRST-00000000" })).toBe(
      "File nothing: no computed navlog KSTP-KRST-00000000",
    )
    const padded = `N738ZU VG C172/L SG/C KSTP1400 N0110VFR DCT KRST0033${" ".repeat(90)}`
    expect(display.running({ navlogId: padded })).toBe(
      "File nothing: no computed navlog with that id",
    )
  })

  it("does not repeat a made-up id when the call fails either", async () => {
    await expect(
      fileFlightPlan({ navlogId: "RECORDED N738ZU" }, inThread("made-up")),
    ).rejects.toThrow(/^no navlog with that id was computed in this conversation/)
  })
})
