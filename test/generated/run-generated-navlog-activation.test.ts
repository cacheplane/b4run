import { randomUUID } from "node:crypto"
import { constants, existsSync } from "node:fs"
import { access, mkdir, readFile, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"

import { afterEach, describe, expect, test } from "vitest"
import { startAwcStub } from "../../docs/brand/demo/awc-stub.mjs"
import { assertScenarioCurrent, demoScenario } from "../../docs/brand/demo/scenario.mjs"
import { createArtifactRoot } from "../../packages/devkit/src/testing/index.ts"
import { createAimock, script } from "../../packages/testing/dist/index.js"
import { getTestRegistryUrl } from "../harness/local-registry.ts"
import {
  cleanupTrackedTempDirs,
  createTrackedTempDir,
  GENERATED_APP_UNSET_ENV,
  httpOkReadiness,
  installRegistryScaffolderWithNpm,
  markTrackedTempDirForPreserve,
  runGeneratedAppNpmCommand,
  runPackagedNpmCommand,
  type TrackedTempDir,
  withPackagedNpmServer,
} from "../harness/packaged-app.ts"
import { writeRegistryNpmrc } from "../harness/scaffold-packaging.ts"
import { runWorkbenchBrowserJourney } from "../harness/workbench-browser.ts"
import { runWorkbenchSuggestionJourneys } from "../harness/workbench-suggestions.ts"

const tempDirs: TrackedTempDir[] = []
// Measured on 2026-08-26, two-process session (macOS, node 24.19.0 / npm
// 11.17.0, warm npm cache, Verdaccio uplink already populated, box running
// other agents' builds). Body totals across three green runs: 174s / 203s /
// 230s. Per-command, from the 203s run:
//   root `npm install` 136.6s          `npm run build` 23.1s
//   `b4 dev` boot+readiness 4.9s     `npm start` boot+readiness 1.6s
//   dev session total 12.3s, of which the NESTED web client is:
//     `npm run dev:web` boot + /api/b4/agents/%2Fnavlog%23agent readiness  2.6s
//     the six web assertions (incl. a 3.8s cold /api/copilotkit compile) 3.9s
//     web teardown 87ms; the B4.run child's own teardown after it, 58ms
// So the web tier costs ~6.6s. Do not read a body total as a regression signal:
// `npm install` alone swung 92-137s across measurements, several times the
// web tier's whole cost.
// (2026-08-25 single-process reference, body 144s: install 92.2s, typegen 2.0s,
// check 1.2s, typecheck 4.0s, `npm test` 4.4s, eval 1.6s, verify 1.6s, build
// 16.1s, dev session 3.2s, start session 1.6s.)
// Raised from 600_000 because the workspace restructure added the web client's
// dependency set to the install and a `next build` to the build. A cold CI
// runner is the pessimistic case: ~3x on the network-bound install, ~4x on the
// rest. Off the 144s reference that landed near 350s; off the slowest install
// measured here it lands near 670s, which still leaves ~1.8x headroom.
const ACTIVATION_TIMEOUT_MS = 1_200_000
// Covers everything after the lifecycle deadline fires. The non-aborted cost is
// tiny — 87ms + 58ms + 29ms to reap all three children — but the ABORTED path is
// what this reserves for: each nesting level waits up to
// PACKAGED_NPM_ACTION_SETTLE_MS (5s) for its action to unwind, then up to a 2s
// grace plus a 2s force window per child, plus the transcript appends.
const ACTIVATION_CLEANUP_RESERVE_MS = 30_000
// The install is the one command with no headroom under the harness-wide
// PACKAGED_COMMAND_TIMEOUT_MS (180_000): 92.2-136.6s measured warm, and it
// resolves ~1.3GB across both workspace members through Verdaccio's npmjs
// uplink, so a cold registry plausibly overruns 180s. Nothing else does —
// `npm run build` measured 16.1-23.1s against that same 180s budget — so this
// is the only override.
const WORKSPACE_INSTALL_TIMEOUT_MS = 600_000
// The three Workbench suggestions send these exact texts (DemoSuggestions.tsx);
// W8 reuses the PLAN and FILE fixtures below for them.
const PLAN_PROMPT =
  "Plan a VFR flight from KSTP to KRST at 4500 feet, departing 1400Z, in N738ZU (172N, 2400 RPM, 50 gal usable), and save the navlog."
const FILE_PROMPT =
  "Plan KSTP to KRST at 4500 feet, departing 1400Z, in N738ZU (172N, 2400 RPM, 50 gal usable), then file the flight plan."
const PERF_INPUT =
  "KSTP and KRST, 4500 ft, 2400 RPM: takeoff, landing, cruise row and climb figures"
// One clock reading for the whole lane: the departure and the weather the
// loopback AWC stub serves (docs/brand/demo's scenario) are both built from
// it. computeNavlog fetches its forecast for the time each leg is flown, and
// the server child reads the real clock, so the departure must be the next
// 1400Z rather than a fixed date the stub's forecasts could not reach.
const SCENARIO = demoScenario({ now: Date.now() })
const DEPARTURE = new Date(SCENARIO.departureUtc)
const pad2 = (n: number): string => String(n).padStart(2, "0")
// `YYMMDD`, item 18's DOF and the recorded flight plan's file name.
const DOF = `${String(DEPARTURE.getUTCFullYear()).slice(-2)}${pad2(DEPARTURE.getUTCMonth() + 1)}${pad2(DEPARTURE.getUTCDate())}`
// Hermetic: computeNavlog's airport records and weather come from the loopback
// AWC stub (`B4_AWC_BASE_URL` on every server child), so no journey reaches
// aviationweather.gov; the stub's hits are asserted after the dev session.
const NAVLOG_INPUT = {
  aircraft: { tailNumber: "N738ZU", cruiseRpm: 2400, usableFuelGal: 50 },
  altitudeFt: 4500,
  departureTimeUtc: SCENARIO.departureUtc,
  waypoints: [
    { id: "KSTP", kind: "airport" },
    { id: "KRST", kind: "airport" },
  ],
  // No en-route stations: the forecast briefs the two airports.
  stations: [],
} as const
// The id computeNavlog returns for NAVLOG_INPUT on the stub's MSP 320/20 winds.
// The demo scenario scripts the same flight, and demo.test.mjs pins its id to
// the template's own.
const NAVLOG_ID = SCENARIO.navlogId
// fileFlightPlan's running label: the plan the server built (33 min en route;
// 50 gal at 7.025 GPH is 7 h 07 min of endurance), route last.
const FILING_LABEL = `file N738ZU VG C172/L SG/C KSTP1400 N0110VFR DCT KRST0033 DOF/${DOF} E/0707 P/1`
const FLIGHT_PLAN_PATH = `flight-plans/${DOF}-KSTP-KRST.txt`
const BUILT_PROMPT = "Built artifact environment smoke."
const BUILT_REPLY = "built-env-smoke-ok"
// The plan fixture's closing Prose. Named because W8 matches it on screen
// with `{ exact: true }` — changed punctuation there is a 45-second wait on
// text that is visibly rendered. Sources go only in Citations, so the Prose
// carries none.
const PLAN_TEXT =
  "KSTP and KRST are VFR. Want me to file the plan, try another altitude, or re-brief closer to departure?"
// The plan reply's POH source, as its Citations item serializes. The direct
// journeys find it in the reply's JSON and in the restored thread.
const PLAN_CITATION = { id: "c1", source: "poh/cruise-performance.md", locator: "Figure 5-7" }
const PLAN_CITATION_JSON = JSON.stringify(PLAN_CITATION)
// The plan fixture's final reply: a structured answer in the brief kit's shape
// (`app/brief/schema.ts`), as the model returns it under the response schema
// the web route sends. W8 renders it with the kit in Chromium and matches its
// Prose, PLAN_TEXT, on screen.
const PLAN_REPLY = JSON.stringify({
  ui: [
    {
      BottomLine: {
        props: { level: "GO", reason: "KSTP and KRST are VFR for the whole flight.", cite: [] },
      },
    },
    {
      KeyNumbers: {
        props: {
          items: [
            { label: "Distance", value: "66", unit: "nm", cite: [] },
            { label: "ETE", value: "0:33", unit: null, cite: [] },
            { label: "Fuel burned", value: "5.5", unit: "gal", cite: ["c1"] },
            { label: "Reserve", value: "6:20", unit: null, cite: [] },
          ],
        },
      },
    },
    {
      Citations: {
        props: {
          items: [PLAN_CITATION],
        },
      },
    },
    { Prose: { props: { markdown: PLAN_TEXT } } },
  ],
})
const PERF_REPLY =
  "Cruise 2400 RPM at 4500 ft: 64% BHP, 110 KTAS, 7.1 GPH [poh/cruise-performance.md, Figure 5-7]."
// The filing reply's visible text, which W8 matches on screen, and the reply
// itself: under the response schema a filing confirmation is a single Prose.
const FILE_TEXT = `Recorded the flight plan for N738ZU KSTP→KRST, departing 1400Z ${SCENARIO.departureUtc.slice(0, 10)}. This demo records it in the workspace; it does not transmit to Flight Service.`
const FILE_REPLY = JSON.stringify({ ui: [{ Prose: { props: { markdown: FILE_TEXT } } }] })
// The web hop's own journeys. Dedicated prompts, not PLAN_PROMPT/FILE_PROMPT:
// they keep the three direct journeys' aimock accounting untouched and remove
// any dependence on whether an aimock fixture is consumed or reusable.
const WEB_PROMPT = "Web hop smoke: outline the workbench check."
const WEB_REPLY = "Workbench reached the B4.run server through the CopilotKit runtime."
const WEB_TODOS = [
  { content: "Confirm the web client reaches the B4.run server", status: "completed" },
]
const WEB_GATED_PROMPT = "Web hop gate: record the flight plan for the workbench check."
const WEB_GATED_REPLY = "Recorded the flight plan after approval through the web client."
// W7's own journey. Distinct from every other registered prompt — aimock matches
// userMessage as a substring and breaks ties by registration order, so a prompt
// that is a prefix of another is a latent collision.
const BROWSER_PROMPT = "Workbench gate: compute the navlog for KSTP to KRST."
// Plain text, not a structured answer: W7 exercises the chat's markdown
// fallback, the path a thread from before the brief kit takes (a pre-kit
// answer, inline source and all).
const BROWSER_REPLY =
  "KSTP and KRST are VFR. 66 nm, 33 minutes, 5.5 gal burned, reserve about 6 hours. [poh/cruise-performance.md, Figure 5-7]"
// W8's third journey. The Workbench's "Teach it the aircraft" suggestion sends
// this exact text; memory is in candidate mode in the template, so the
// remember() call below becomes a row in the memory panel.
const TEACH_PROMPT =
  "My airplane is N738ZU, a Cessna 172N. I cruise at 2400 RPM with 50 gallons usable."
const TEACH_CONTENT = "N738ZU is a Cessna 172N, cruise 2400 RPM, 50 gal usable"
const TEACH_REPLY = "Remembered: N738ZU is a 172N, cruise 2400 RPM, 50 gallons usable."
// CopilotKit's fetch-router matches `agent/<agentId>/run`; `default` is the id
// the runtime route registers and every CopilotKit hook resolves.
const COPILOTKIT_RUN_PATH = "/api/copilotkit/agent/default/run"
// Where `CopilotChat` restores a thread: the runtime route's runner
// (`createB4AgentRunner`) replays it from B4.run's storage (`GET /threads/:uuid with the native selector`) as AG-UI events.
const COPILOTKIT_CONNECT_PATH = "/api/copilotkit/agent/default/connect"
// The web app mints a visitor for a request without this cookie, and a visitor
// can't continue another visitor's thread. A browser keeps the cookie, so the
// web hop sends one too.
const WEB_VISITOR_COOKIE = "b4_visitor=v-generated-app"
// The allowlisted read the generated app itself treats as "the B4.run server
// answered" (`lib/use-server-status.ts`'s SERVER_PROBE_PATH). A 2xx means the route's whole
// module graph compiled AND the proxy reached a B4.run server.
const WEB_READY_PATH = "/api/b4/agents/%2Fnavlog%23agent"
const todos = [
  {
    content:
      "Read the aircraft baseline, recall the pilot's overrides, and parse the route, altitude and departure time",
    status: "completed",
  },
  {
    content: "Find the weather stations along the route and look up POH performance",
    status: "in_progress",
  },
  {
    content: "Compute the navlog and its forecast and save it to the workspace",
    status: "pending",
  },
  { content: "Brief the pilot and file only on request", status: "pending" },
]
// computeNavlog's legs for NAVLOG_INPUT, as the saved navlog table.
const report = `# KSTP to KRST

| Leg | MH | GS | Dist | ETE | Fuel |
|---|---|---|---|---|---|
| KSTP-KRST climb | 158 | 80 | 8 | 6 | 2.3 |
| KSTP-KRST cruise | 161 | 129 | 58 | 27 | 3.2 |

[poh/cruise-performance.md, Figure 5-7]
`

type AgUiEvent = Record<string, unknown>
type AgUiIdKind = "interrupt" | "message" | "run" | "thread" | "tool-call"

interface AgUiExchange {
  readonly events: readonly AgUiEvent[]
  readonly rawSse: string
  readonly status: number
}

interface AgUiTranscriptRecorder {
  append(entry: unknown): Promise<void>
  registerServerUrl(url: string): void
}

function createPlanFixtures() {
  const root = script()
    .user(PLAN_PROMPT)
    .callsTool("recall", { query: "pilot aircraft overrides and preferences" })
    .callsTool("writeTodos", { todos })
    .callsTool("task", { subagent: "performance", input: PERF_INPUT })
    .callsTool("computeNavlog", NAVLOG_INPUT)
    .callsTool("writeFile", { path: "reports/KSTP-KRST.md", content: report })
    .replies(PLAN_REPLY)
    .build()
  const child = script()
    .user(PERF_INPUT)
    .callsTool("readDoc", { path: "poh/cruise-performance.md" })
    .replies(PERF_REPLY)
    .build()
  return [...root, ...child]
}

function createGatedAndBuiltFixtures() {
  return [
    // A plan is filed from a navlog computed in the same conversation, so each
    // gated journey computes one first.
    ...script()
      .user(FILE_PROMPT)
      .callsTool("computeNavlog", NAVLOG_INPUT)
      .callsTool("fileFlightPlan", { navlogId: NAVLOG_ID })
      .replies(FILE_REPLY)
      .build(),
    ...script().user(BUILT_PROMPT).replies(BUILT_REPLY).build(),
  ]
}

function createWebHopFixtures() {
  return [
    ...script()
      .user(WEB_PROMPT)
      .callsTool("writeTodos", { todos: WEB_TODOS })
      .replies(WEB_REPLY)
      .build(),
    ...script()
      .user(WEB_GATED_PROMPT)
      .callsTool("computeNavlog", NAVLOG_INPUT)
      .callsTool("fileFlightPlan", { navlogId: NAVLOG_ID })
      .replies(WEB_GATED_REPLY)
      .build(),
  ]
}

function createBrowserFixtures() {
  return script()
    .user(BROWSER_PROMPT)
    .callsTool("computeNavlog", NAVLOG_INPUT)
    .replies(BROWSER_REPLY)
    .build()
}

function createTeachFixture() {
  return script()
    .user(TEACH_PROMPT)
    .callsTool("remember", {
      data: { subject: "aircraft", predicate: "profile", value: "N738ZU 172N 2400 RPM 50 gal" },
      content: TEACH_CONTENT,
    })
    .replies(TEACH_REPLY)
    .build()
}

/**
 * aimock resolves a request by finding the first registered fixture whose
 * `match.userMessage` is a SUBSTRING of the incoming user message
 * (@copilotkit/aimock router.js:217-220) — so if one registered prompt contains
 * another, the shorter one silently answers the longer one's turns whenever it
 * was registered first. Registration order is not a contract worth relying on;
 * this returns every offending pair so a new fixture fails loudly here rather
 * than as an inexplicable journey mismatch a thousand lines later.
 */
function findPromptCollisions(
  fixtures: readonly { readonly match: { readonly userMessage?: string } }[],
): string[] {
  const prompts = [
    ...new Set(
      fixtures.flatMap((fixture) =>
        typeof fixture.match.userMessage === "string" ? [fixture.match.userMessage] : [],
      ),
    ),
  ]
  const collisions: string[] = []
  for (const outer of prompts) {
    for (const inner of prompts) {
      if (inner !== outer && outer.includes(inner)) {
        collisions.push(`"${inner}" is a substring of "${outer}"`)
      }
    }
  }
  return collisions
}

/**
 * `String(value)` throws on a null-prototype object or one whose `toString`
 * throws, and `flattenCause` renders inside the array literal that builds the
 * wrapper error — so an unprintable cause would otherwise replace the whole
 * diagnostic with a bare `TypeError`.
 */
function safeMessage(value: unknown): string {
  try {
    return value instanceof Error ? value.message : String(value)
  } catch {
    return "<unprintable cause>"
  }
}

const FLATTEN_CAUSE_MAX_DEPTH = 8

/**
 * Vitest's JSON reporter serialises `message` but not `cause`, so an error
 * wrapped for its file paths would reach CI with the real failure stripped.
 * Flattens the chain (and an AggregateError's branches) into text.
 */
function flattenCause(error: unknown, depth = 0): string[] {
  if (error === null || error === undefined) return []
  if (depth >= FLATTEN_CAUSE_MAX_DEPTH) {
    return [`caused by: <chain truncated at depth ${FLATTEN_CAUSE_MAX_DEPTH}>`]
  }
  // A primitive cause (`cause: "plain string"`) is worth reporting, but it has
  // no `cause` of its own to walk, so it terminates the chain here.
  const lines: string[] = [`caused by: ${safeMessage(error)}`]
  if (typeof error !== "object") return lines
  if (error instanceof AggregateError) {
    let branches: unknown[] = []
    try {
      branches = Array.from(error.errors)
    } catch {
      branches = []
    }
    for (const branch of branches) {
      lines.push(`  - ${safeMessage(branch)}`)
    }
  }
  let cause: unknown
  try {
    cause = (error as { cause?: unknown }).cause
  } catch {
    cause = undefined
  }
  lines.push(...flattenCause(cause, depth + 1))
  return lines
}

function correlateRootToolCalls(events: readonly AgUiEvent[]): Map<string, unknown> {
  const toolEvents = events.filter((event) =>
    ["TOOL_CALL_START", "TOOL_CALL_ARGS", "TOOL_CALL_END", "TOOL_CALL_RESULT"].includes(
      String(event.type),
    ),
  )
  const allStarts = events.flatMap((event, index) =>
    event.type === "TOOL_CALL_START" ? [{ event, index }] : [],
  )
  // `writeTodos` is absent by design: it presents once, as the b4.plan
  // activity, with no generic tool frames. `task` is an ordinary tool call
  // whose subagent is presented with SUBAGENT_* events; the child's own tool
  // calls are on the wire too, tagged with its subagentRunId.
  const starts = allStarts.filter(({ event }) => event.subagentRunId === undefined)
  expect(starts.map(({ event }) => event.toolCallName)).toEqual([
    "recall",
    "task",
    "computeNavlog",
    "writeFile",
  ])
  const childStarts = allStarts.filter(({ event }) => event.subagentRunId !== undefined)
  expect(childStarts.map(({ event }) => event.toolCallName)).toEqual(["readDoc"])
  expect(new Set(childStarts.map(({ event }) => event.subagentRunId))).toEqual(
    new Set(["call_task_0_2"]),
  )

  const startIds = allStarts.map(({ event }) => event.toolCallId)
  expect(startIds.every((id) => typeof id === "string")).toBe(true)
  expect(new Set(startIds).size).toBe(startIds.length)
  const knownIds = new Set(startIds)
  for (const event of toolEvents) {
    expect(typeof event.toolCallId).toBe("string")
    expect(knownIds.has(event.toolCallId)).toBe(true)
  }
  for (const { event } of allStarts) {
    expect(String(event.toolCallId)).toMatch(/^call_/)
  }
  // Every frame of a child's call carries the child's id; no root frame does.
  for (const { event: start } of allStarts) {
    for (const event of toolEvents.filter((event) => event.toolCallId === start.toolCallId)) {
      if (start.subagentRunId === undefined) {
        expect(event).not.toHaveProperty("subagentRunId")
      } else {
        expect(event.subagentRunId).toBe(start.subagentRunId)
      }
    }
  }

  // Root calls only: the child's calls repeat the root's tool names.
  const parsedArgsByName = new Map<string, unknown>()
  for (const { event: start } of starts) {
    const toolCallId = start.toolCallId
    const toolCallName = start.toolCallName
    if (typeof toolCallId !== "string" || typeof toolCallName !== "string") {
      throw new Error("AG-UI tool start omitted its string id or name")
    }
    const correlated = events.filter((event) => event.toolCallId === toolCallId)
    const argEvents = correlated.filter((event) => event.type === "TOOL_CALL_ARGS")
    expect(argEvents.length).toBeGreaterThan(0)
    expect(correlated.map((event) => event.type)).toEqual([
      "TOOL_CALL_START",
      ...argEvents.map(() => "TOOL_CALL_ARGS"),
      "TOOL_CALL_END",
      "TOOL_CALL_RESULT",
    ])
    const encodedArgs = argEvents
      .map((event) => {
        if (typeof event.delta !== "string") {
          throw new Error(`AG-UI ${toolCallName} args delta was not a string`)
        }
        return event.delta
      })
      .join("")
    // Every tool's input type resolves through the app's tsconfig (#759), so
    // ARGS are the model's parsed args with no ToolNode {input} wrapper.
    parsedArgsByName.set(toolCallName, JSON.parse(encodedArgs) as unknown)
  }
  return parsedArgsByName
}

/** The ROOT agent's prose: a subagent's text is on the wire too, tagged with its id. */
function reconstructAssistantText(events: readonly AgUiEvent[]): string {
  return events
    .filter((event) => event.type === "TEXT_MESSAGE_CONTENT" && event.subagentRunId === undefined)
    .map((event) => {
      if (typeof event.delta !== "string") {
        throw new Error("AG-UI text delta was not a string")
      }
      return event.delta
    })
    .join("")
}

function expectNoActivitySnapshots(events: readonly AgUiEvent[]): void {
  expect(events.filter((event) => event.type === "ACTIVITY_SNAPSHOT")).toEqual([])
}

function parseAgUiSse(rawSse: string): AgUiEvent[] {
  return rawSse.split(/\r?\n\r?\n/).flatMap((frame) =>
    frame.split(/\r?\n/).flatMap((line) => {
      if (!line.startsWith("data: ")) return []
      const decoded = JSON.parse(line.slice("data: ".length)) as unknown
      if (decoded === null || typeof decoded !== "object" || Array.isArray(decoded)) {
        throw new Error("AG-UI SSE data was not a JSON object")
      }
      return [decoded as AgUiEvent]
    }),
  )
}

function createAgUiTranscriptRecorder(options: {
  readonly aimockUrl: string
  readonly path: string
  readonly tempRoot: string
}): AgUiTranscriptRecorder {
  const ids: Record<AgUiIdKind, Map<string, string>> = {
    interrupt: new Map(),
    message: new Map(),
    run: new Map(),
    thread: new Map(),
    "tool-call": new Map(),
  }
  const replacements: Array<readonly [literal: string, marker: string]> = []
  const addReplacement = (literal: string, marker: string): void => {
    if (literal.length === 0 || replacements.some(([existing]) => existing === literal)) return
    replacements.push([literal, marker])
    replacements.sort(([left], [right]) => right.length - left.length)
  }
  if (options.tempRoot.startsWith("/var/")) {
    addReplacement(`/private${options.tempRoot}`, "<temp-root>")
  }
  addReplacement(options.tempRoot, "<temp-root>")
  addReplacement(options.aimockUrl, "<aimock-url>")
  addReplacement(new URL(options.aimockUrl).origin, "<aimock-origin>")

  const mappedId = (kind: AgUiIdKind, value: string): string => {
    const existing = ids[kind].get(value)
    if (existing !== undefined) return existing
    const mapped = `<${kind}-${ids[kind].size + 1}>`
    ids[kind].set(value, mapped)
    return mapped
  }
  const sanitizeString = (value: string): string => {
    let sanitized = value
    for (const [literal, marker] of replacements) {
      sanitized = sanitized.split(literal).join(marker)
    }
    for (const mapping of Object.values(ids)) {
      for (const [literal, marker] of mapping) {
        sanitized = sanitized.split(literal).join(marker)
      }
    }
    return sanitized
  }
  const sanitize = (value: unknown, parentKey?: string): unknown => {
    if (typeof value === "string") return sanitizeString(value)
    if (Array.isArray(value)) return value.map((entry) => sanitize(entry, parentKey))
    if (value === null || typeof value !== "object") return value

    const record = value as Record<string, unknown>
    const isMessage =
      (parentKey === "messages" || parentKey === "kwargs") && typeof record.id === "string"
    const isToolCall =
      (parentKey === "tool_calls" || parentKey === "tool_call_chunks") &&
      typeof record.id === "string"
    const isInterrupt =
      (parentKey === "interrupts" || parentKey === "resume") && typeof record.id === "string"
    return Object.fromEntries(
      Object.entries(record).map(([key, entry]) => {
        if (key === "rawSse" && typeof entry === "string") {
          for (const line of entry.split(/\r?\n/)) {
            if (!line.startsWith("data: ")) continue
            try {
              sanitize(JSON.parse(line.slice("data: ".length)) as unknown)
            } catch {
              // Cancellation can leave a partial frame; earlier complete frames still map.
            }
          }
          return [key, sanitizeString(entry)]
        }
        if (typeof entry === "string") {
          try {
            const decoded = JSON.parse(entry) as unknown
            if (decoded !== null && typeof decoded === "object") sanitize(decoded, key)
          } catch {
            // Most transcript strings are prose; parse only embedded JSON envelopes.
          }
        }
        let kind: AgUiIdKind | undefined
        if (key === "threadId" || key === "thread_id") kind = "thread"
        else if (
          key === "runId" ||
          key === "run_id" ||
          key === "parentRunId" ||
          key === "parent_run_id"
        ) {
          kind = "run"
        } else if (
          key === "messageId" ||
          key === "message_id" ||
          key === "parentMessageId" ||
          key === "parent_message_id"
        ) {
          kind = "message"
        } else if (
          key === "toolCallId" ||
          key === "tool_call_id" ||
          key === "callId" ||
          key === "call_id"
        ) {
          kind = "tool-call"
        } else if (key === "interruptId" || key === "interrupt_id") kind = "interrupt"
        else if (key === "id" && isMessage) kind = "message"
        else if (key === "id" && isToolCall) kind = "tool-call"
        else if (key === "id" && isInterrupt) kind = "interrupt"
        return [
          key,
          kind !== undefined && typeof entry === "string"
            ? mappedId(kind, entry)
            : sanitize(entry, key),
        ]
      }),
    )
  }

  const transcript: unknown[] = [
    sanitize({
      type: "context",
      tempRoot: options.tempRoot,
      aimockUrl: options.aimockUrl,
      aimockOrigin: new URL(options.aimockUrl).origin,
    }),
  ]
  return {
    async append(entry) {
      transcript.push(sanitize(entry))
      await writeFile(options.path, `${JSON.stringify(transcript, null, 2)}\n`, "utf8")
    },
    registerServerUrl(url) {
      const sequence =
        replacements.filter(([, marker]) => marker.startsWith("<server-url-")).length + 1
      addReplacement(url, `<server-url-${sequence}>`)
    },
  }
}

async function appendAgUiFailure(
  recorder: AgUiTranscriptRecorder,
  entry: unknown,
  originalError: unknown,
): Promise<never> {
  try {
    await recorder.append(entry)
  } catch (transcriptError) {
    throw new AggregateError(
      [originalError, transcriptError],
      "AG-UI request and transcript recording both failed",
      { cause: originalError },
    )
  }
  throw originalError
}

async function postAgui(options: {
  readonly baseUrl: string
  /**
   * Where to POST. Defaults to the B4.run server's own AG-UI route; the web hop
   * points it at CopilotKit's runtime instead. Nothing else changes: the
   * runtime accepts a plain AG-UI `RunAgentInput` — the same object built below
   * — and answers `text/event-stream` of raw `data: {...}` AG-UI frames.
   */
  readonly endpointPath?: string
  readonly messages: readonly {
    readonly content: string
    readonly id: string
    readonly role: string
  }[]
  readonly recorder: AgUiTranscriptRecorder
  readonly resumeFields?: Readonly<Record<string, unknown>>
  readonly runId: string
  readonly signal: AbortSignal
  readonly threadId: string
}): Promise<AgUiExchange> {
  const body = {
    threadId: options.threadId,
    runId: options.runId,
    messages: options.messages,
    state: {},
    tools: [],
    context: [],
    forwardedProps: {},
    ...options.resumeFields,
  }
  const routeKey = encodeURIComponent("/navlog#agent")
  const endpoint = new URL(options.endpointPath ?? `/agui/${routeKey}`, options.baseUrl)
  const requestSignal = AbortSignal.any([options.signal, AbortSignal.timeout(60_000)])
  await options.recorder.append({ type: "request", endpoint: endpoint.href, body })

  let response: Response | undefined
  let rawSse = ""
  let events: AgUiEvent[] = []
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: {
        accept: "text/event-stream",
        "content-type": "application/json",
        ...(options.endpointPath !== undefined ? { cookie: WEB_VISITOR_COOKIE } : {}),
      },
      body: JSON.stringify(body),
      signal: requestSignal,
    })
    if (response.body === null) throw new Error("AG-UI response omitted its SSE body")
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    try {
      while (true) {
        requestSignal.throwIfAborted()
        const chunk = await reader.read()
        if (chunk.done) break
        rawSse += decoder.decode(chunk.value, { stream: true })
      }
      rawSse += decoder.decode()
      requestSignal.throwIfAborted()
    } finally {
      reader.releaseLock()
    }
    events = parseAgUiSse(rawSse)
  } catch (error) {
    return await appendAgUiFailure(
      options.recorder,
      {
        type: "response-error",
        ...(response !== undefined ? { status: response.status } : {}),
        ...(rawSse.length > 0 ? { rawSse } : {}),
        error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
      },
      error,
    )
  }

  const transcriptEntry = {
    type: "response",
    status: response.status,
    events,
    rawSse,
  }
  if (!response.ok) {
    const error = new Error(`AG-UI request failed with HTTP ${response.status}`)
    return await appendAgUiFailure(options.recorder, transcriptEntry, error)
  }
  await options.recorder.append(transcriptEntry)
  return { events, rawSse, status: response.status }
}

function assertSuccessfulTerminal(
  events: readonly AgUiEvent[],
  ids: { readonly runId: string; readonly threadId: string },
): void {
  expect(events[0]).toMatchObject({
    type: "RUN_STARTED",
    runId: ids.runId,
    threadId: ids.threadId,
  })
  expect(events.filter((event) => event.type === "RUN_ERROR")).toEqual([])
  const finished = events.filter((event) => event.type === "RUN_FINISHED")
  expect(finished).toHaveLength(1)
  expect(finished[0]).toMatchObject({
    runId: ids.runId,
    threadId: ids.threadId,
  })
  expect(finished[0]?.outcome).toEqual({ type: "success" })
  expect(events.at(-1)).toEqual(finished[0])
}

function assertSafeResearchJourney(
  events: readonly AgUiEvent[],
  ids: { readonly runId: string; readonly threadId: string },
): void {
  assertSuccessfulTerminal(events, ids)

  const parsedArgsByName = correlateRootToolCalls(events)
  // `task` is an ordinary tool call again, so its arguments reach the wire;
  // `writeTodos` presents only as the plan activity.
  expect(parsedArgsByName.get("task")).toEqual({ subagent: "performance", input: PERF_INPUT })
  expect(parsedArgsByName.has("writeTodos")).toBe(false)
  expect(parsedArgsByName.get("computeNavlog")).toEqual(NAVLOG_INPUT)
  const assistantText = reconstructAssistantText(events)
  expect(assistantText).toContain(PLAN_CITATION_JSON)
  expect(assistantText).not.toContain(PERF_REPLY)
  // The child's prose is on the wire, attributed to it — and only there.
  const childText = events
    .filter(
      (event) => event.type === "TEXT_MESSAGE_CONTENT" && event.subagentRunId === "call_task_0_2",
    )
    .map((event) => String(event.delta))
    .join("")
  expect(childText).toContain(PERF_REPLY)

  // The subagent's lifecycle: announced before anything is attributed to it,
  // closed with its result before the run ends.
  const kindsInOrder = events.map((event) => event.type)
  const started = kindsInOrder.indexOf("SUBAGENT_STARTED")
  const finished = kindsInOrder.indexOf("SUBAGENT_FINISHED")
  expect(started).toBeGreaterThan(-1)
  expect(finished).toBeGreaterThan(started)
  expect(events[started]).toMatchObject({
    subagentRunId: "call_task_0_2",
    name: "performance",
    parentToolCallId: "call_task_0_2",
  })
  expect(events[finished]).toMatchObject({
    subagentRunId: "call_task_0_2",
    result: PERF_REPLY,
    outcome: { type: "success" },
  })
  // Everything attributed to the child lies strictly between its lifecycle events.
  for (const [index, event] of events.entries()) {
    if (event.subagentRunId === undefined) continue
    if (event.type === "SUBAGENT_STARTED" || event.type === "SUBAGENT_FINISHED") continue
    expect(index).toBeGreaterThan(started)
    expect(index).toBeLessThan(finished)
  }
  expect(kindsInOrder).not.toContain("SUBAGENT_ERROR")

  const activities = events.filter((event) => event.type === "ACTIVITY_SNAPSHOT")
  // The plan is the only activity: the subagent is SUBAGENT_* events above.
  expect(activities).toEqual([
    {
      type: "ACTIVITY_SNAPSHOT",
      messageId: `b4:plan:${ids.runId}`,
      activityType: "b4.plan",
      replace: true,
      content: { todos },
    },
  ])

  // The generic frames for writeTodos are gone: the plan activity is the only
  // presentation of that work. The task call keeps its frames.
  const toolFrames = events.filter((event) =>
    ["TOOL_CALL_START", "TOOL_CALL_ARGS", "TOOL_CALL_END", "TOOL_CALL_RESULT"].includes(
      String(event.type),
    ),
  )
  expect(toolFrames.map((event) => event.toolCallId)).not.toContain("call_writeTodos_0_1")
  expect(toolFrames.map((event) => event.toolCallId)).toContain("call_task_0_2")
  expect(
    events.filter((event) => event.type === "TOOL_CALL_START").map((event) => event.toolCallName),
  ).not.toContain("writeTodos")

  const activityIndices = activities.map((activity) => events.indexOf(activity))
  const firstFinalTextIndex = events.findIndex(
    (event) => event.type === "TEXT_MESSAGE_CONTENT" && event.subagentRunId === undefined,
  )
  expect(firstFinalTextIndex).toBeGreaterThanOrEqual(0)
  expect(activityIndices.every((index) => index < firstFinalTextIndex)).toBe(true)

  const serializedActivityContent = JSON.stringify(activities.map((activity) => activity.content))
  for (const privateValue of [
    PERF_INPUT,
    PERF_REPLY,
    report,
    "poh/cruise-performance.md",
    "call_task_0_2",
    "call_readDoc_0_0",
    '"call_id"',
    '"route_id"',
    '"id"',
    '"input"',
    '"output"',
    '"final_message"',
  ]) {
    expect(serializedActivityContent).not.toContain(privateValue)
  }
  // Logical tool-call ids are the public tool identity now (amended AG-UI
  // orchestration projection design): present as toolCallId, but never
  // inside activity content.
  for (const activity of events.filter((event) => event.type === "ACTIVITY_SNAPSHOT")) {
    expect(JSON.stringify(activity.content)).not.toMatch(/call_[A-Za-z]+_\d+_\d+/)
  }
  // The only CUSTOM events are `b4.step` labels for displayed tool calls: at the
  // root, recall, task, computeNavlog and writeFile each carry one running and
  // one completed step; in the performance child, readDoc does, tagged with the
  // child's subagentRunId like the rest of its frames. Each completed step
  // precedes its call's TOOL_CALL_RESULT (LangChain emits the custom event
  // before on_tool_end). The suppressed root writeTodos call has no step.
  const rootCallId = (toolCallName: string): unknown =>
    events.find(
      (event) =>
        event.type === "TOOL_CALL_START" &&
        event.toolCallName === toolCallName &&
        event.subagentRunId === undefined,
    )?.toolCallId
  const customEvents = events.filter((event) => event.type === "CUSTOM")
  expect(customEvents.every((event) => event.name === "b4.step")).toBe(true)
  const childReadDocId = events.find(
    (event) =>
      event.type === "TOOL_CALL_START" &&
      event.toolCallName === "readDoc" &&
      event.subagentRunId === "call_task_0_2",
  )?.toolCallId
  const childSteps = customEvents.filter((event) => event.subagentRunId !== undefined)
  expect(childSteps.every((event) => event.subagentRunId === "call_task_0_2")).toBe(true)
  expect(childSteps.map((event) => event.value)).toEqual([
    {
      v: 1,
      kind: "server",
      toolCallId: childReadDocId,
      status: "running",
      startedAt: expect.any(Number),
      icon: "read",
      label: "Reading poh/cruise-performance.md",
    },
    {
      v: 1,
      kind: "server",
      toolCallId: childReadDocId,
      status: "completed",
      startedAt: expect.any(Number),
      settledAt: expect.any(Number),
      icon: "read",
      label: "Read poh/cruise-performance.md",
      sources: [],
    },
  ])
  const rootSteps = customEvents.filter((event) => event.subagentRunId === undefined)
  expect(rootSteps.map((event) => event.value)).toEqual([
    {
      v: 1,
      kind: "server",
      toolCallId: rootCallId("recall"),
      status: "running",
      startedAt: expect.any(Number),
      icon: "memory",
      label: "Recalling “pilot aircraft overrides and preferences”",
    },
    {
      v: 1,
      kind: "server",
      toolCallId: rootCallId("recall"),
      status: "completed",
      startedAt: expect.any(Number),
      settledAt: expect.any(Number),
      icon: "memory",
      label: "Checked memory, nothing relevant",
    },
    {
      v: 1,
      kind: "server",
      toolCallId: "call_task_0_2",
      status: "running",
      startedAt: expect.any(Number),
      icon: "agent",
      label: `Asking performance to ${PERF_INPUT}`,
    },
    {
      v: 1,
      kind: "server",
      toolCallId: "call_task_0_2",
      status: "completed",
      startedAt: expect.any(Number),
      settledAt: expect.any(Number),
      icon: "agent",
      label: "Heard back from performance",
    },
    {
      v: 1,
      kind: "server",
      toolCallId: rootCallId("computeNavlog"),
      status: "running",
      startedAt: expect.any(Number),
      icon: "tool",
      label: "Computing the navlog and forecast for 1 leg",
    },
    {
      v: 1,
      kind: "server",
      toolCallId: rootCallId("computeNavlog"),
      status: "completed",
      startedAt: expect.any(Number),
      settledAt: expect.any(Number),
      icon: "tool",
      // The stub's MSP 320/20 winds; the brand demo pins the same totals.
      label: "Computed the navlog and forecast: 66 nm, 33 min, 5.5 gal, reserve 380 min, GO floor",
      sources: [
        {
          id: `${rootCallId("computeNavlog")}:0`,
          kind: "record",
          title: "Figure 5-6 (poh/time-fuel-distance-to-climb.md)",
        },
        {
          id: `${rootCallId("computeNavlog")}:1`,
          kind: "record",
          title: "Figure 5-7 (poh/cruise-performance.md)",
        },
      ],
    },
    {
      v: 1,
      kind: "server",
      toolCallId: rootCallId("writeFile"),
      status: "running",
      startedAt: expect.any(Number),
      icon: "write",
      label: "Saving reports/KSTP-KRST.md",
    },
    {
      v: 1,
      kind: "server",
      toolCallId: rootCallId("writeFile"),
      status: "completed",
      startedAt: expect.any(Number),
      settledAt: expect.any(Number),
      icon: "write",
      label: "Saved reports/KSTP-KRST.md",
    },
  ])
  for (const completed of customEvents.filter(
    (event) => (event.value as { status?: unknown }).status === "completed",
  )) {
    const { toolCallId, ...storedStep } = completed.value as {
      toolCallId: unknown
      startedAt: number
      settledAt: number
    }
    const running = customEvents.find((event) => {
      const value = event.value as { toolCallId?: unknown; status?: unknown }
      return value.toolCallId === toolCallId && value.status === "running"
    })
    expect(storedStep.startedAt).toBe(
      (running?.value as { startedAt?: number } | undefined)?.startedAt,
    )
    expect(storedStep.settledAt).toBeGreaterThanOrEqual(storedStep.startedAt)
    const resultIndex = events.findIndex(
      (event) => event.type === "TOOL_CALL_RESULT" && event.toolCallId === toolCallId,
    )
    expect(resultIndex).toBeGreaterThan(events.indexOf(completed))
    expect(
      (events[resultIndex]?.metadata as Record<string, unknown> | undefined)?.["b4.step"],
    ).toEqual(storedStep)
  }
  const kinds = events.map((event) => event.type)
  expect(kinds).not.toContain("ACTIVITY_DELTA")
  expect(kinds).not.toContain("RAW")
  expect(kinds).not.toContain("STATE_SNAPSHOT")
}

function assertGatedResearchInterrupt(
  events: readonly AgUiEvent[],
  ids: { readonly runId: string; readonly threadId: string },
): { readonly gatedToolCallId: string; readonly interruptId: string } {
  expect(events[0]).toMatchObject({
    type: "RUN_STARTED",
    runId: ids.runId,
    threadId: ids.threadId,
  })
  expect(events.filter((event) => event.type === "RUN_ERROR")).toEqual([])
  const finished = events.filter((event) => event.type === "RUN_FINISHED")
  expect(finished).toHaveLength(1)
  expect(finished[0]).toMatchObject({
    outcome: { type: "interrupt" },
    runId: ids.runId,
    threadId: ids.threadId,
  })
  expect(finished[0]).not.toHaveProperty("result")
  expect(events.at(-1)).toEqual(finished[0])

  const outcome = finished[0]?.outcome as
    | { readonly interrupts?: readonly unknown[]; readonly type?: unknown }
    | undefined
  expect(outcome?.type).toBe("interrupt")
  expect(outcome?.interrupts).toHaveLength(1)
  const interrupt = outcome?.interrupts?.[0]
  if (interrupt === null || typeof interrupt !== "object" || Array.isArray(interrupt)) {
    throw new Error("Gated AG-UI journey omitted its permission interrupt")
  }
  const interruptRecord = interrupt as Record<string, unknown>
  const interruptId = interruptRecord.id
  const metadata = interruptRecord.metadata
  if (
    typeof interruptId !== "string" ||
    metadata === null ||
    typeof metadata !== "object" ||
    Array.isArray(metadata)
  ) {
    throw new Error("Gated AG-UI permission interrupt omitted its id or metadata")
  }
  expect(interruptRecord.reason).toBe("tool")
  expect(metadata).toMatchObject({
    interruptId,
    type: "permission-request",
    kind: "tool",
    detail: { toolName: "fileFlightPlan" },
  })

  const starts = events.filter((event) => event.type === "TOOL_CALL_START")
  expect(starts.map((event) => event.toolCallName)).toEqual(["computeNavlog", "fileFlightPlan"])
  const toolCallId = starts[1]?.toolCallId
  if (typeof toolCallId !== "string") {
    throw new Error("Gated fileFlightPlan start omitted its tool-call id")
  }
  expect(toolCallId).toBe("call_fileFlightPlan_0_1")
  const correlated = events.filter((event) => event.toolCallId === toolCallId)
  const argEvents = correlated.filter((event) => event.type === "TOOL_CALL_ARGS")
  expect(argEvents.length).toBeGreaterThan(0)
  expect(correlated.map((event) => event.type)).toEqual([
    "TOOL_CALL_START",
    ...argEvents.map(() => "TOOL_CALL_ARGS"),
    "TOOL_CALL_END",
  ])
  const encodedArgs = argEvents
    .map((event) => {
      if (typeof event.delta !== "string") {
        throw new Error("Gated fileFlightPlan args delta was not a string")
      }
      return event.delta
    })
    .join("")
  // The re-keyed projection announces root tool calls from the model turn,
  // so ARGS carry the model's parsed args directly (no ToolNode {input} wrapper).
  expect(JSON.parse(encodedArgs)).toEqual({ navlogId: NAVLOG_ID })
  // The navlog was computed; the gated call has not run.
  expect(
    events.filter((event) => event.type === "TOOL_CALL_RESULT" && event.toolCallId === toolCallId),
  ).toEqual([])
  expect(
    events.filter(
      (event) => event.type === "TOOL_CALL_START" && event.toolCallName === "writeFile",
    ),
  ).toEqual([])
  expect(events.filter((event) => event.type === "TEXT_MESSAGE_CONTENT")).toEqual([])
  expectNoActivitySnapshots(events)

  return { gatedToolCallId: toolCallId, interruptId }
}

function assertResumedGatedJourney(
  events: readonly AgUiEvent[],
  ids: { readonly runId: string; readonly threadId: string },
  gatedToolCallId: string,
): void {
  assertSuccessfulTerminal(events, ids)

  const starts = events.filter((event) => event.type === "TOOL_CALL_START")
  expect(starts.map((event) => event.toolCallName)).toEqual(["fileFlightPlan"])
  const toolCallId = starts[0]?.toolCallId
  if (typeof toolCallId !== "string") {
    throw new Error("Resumed fileFlightPlan start omitted its tool-call id")
  }
  expect(toolCallId).toBe(gatedToolCallId)
  const correlated = events.filter((event) => event.toolCallId === toolCallId)
  const argEvents = correlated.filter((event) => event.type === "TOOL_CALL_ARGS")
  // The initial gated journey already pins the complete argument JSON. A
  // checkpoint replay reuses that call without changing its parent or appending
  // a second copy of the arguments to the client's existing history.
  expect(starts[0]).not.toHaveProperty("parentMessageId")
  expect(argEvents).toEqual([])
  expect(correlated.map((event) => event.type)).toEqual([
    "TOOL_CALL_START",
    "TOOL_CALL_END",
    "TOOL_CALL_RESULT",
  ])

  const toolResult = correlated.find((event) => event.type === "TOOL_CALL_RESULT")
  if (toolResult === undefined || typeof toolResult.content !== "string") {
    throw new Error("Resumed fileFlightPlan omitted its string tool result")
  }
  // The wire carries the tool's output — the text the model saw — not the
  // serialized ToolMessage, so the resumed fileFlightPlan result parses
  // straight to the tool's JSON.
  expect(JSON.parse(toolResult.content)).toEqual({
    status: "recorded",
    path: FLIGHT_PLAN_PATH,
    transmitted: false,
  })
  const resultIndex = events.indexOf(toolResult)
  const firstTextIndex = events.findIndex((event) => event.type === "TEXT_MESSAGE_CONTENT")
  expect(resultIndex).toBeGreaterThanOrEqual(0)
  expect(firstTextIndex).toBeGreaterThan(resultIndex)
  expect(reconstructAssistantText(events)).toBe(FILE_REPLY)
  expectNoActivitySnapshots(events)
}

function assertBuiltArtifactJourney(
  events: readonly AgUiEvent[],
  ids: { readonly runId: string; readonly threadId: string },
): void {
  assertSuccessfulTerminal(events, ids)
  expect(events.filter((event) => event.type === "TOOL_CALL_START")).toEqual([])
  expect(reconstructAssistantText(events)).toBe(BUILT_REPLY)
  expectNoActivitySnapshots(events)
}

/**
 * W4 — B4.run's events survive a third-party runtime that re-validates and
 * re-encodes every frame.
 *
 * Deliberately without run/thread id equality on the terminal frames: CopilotKit
 * adds an `input` echo to RUN_STARTED, and id echo is a property of a
 * third-party runtime rather than of B4.run. The thread-state read at the call
 * site proves the id round-trip in a way that does not depend on it.
 */
function assertWebHopJourney(events: readonly AgUiEvent[]): void {
  expect(events.filter((event) => event.type === "RUN_ERROR")).toEqual([])
  const finished = events.filter((event) => event.type === "RUN_FINISHED")
  expect(finished).toHaveLength(1)
  expect(finished[0]?.outcome).toEqual({ type: "success" })
  expect(events.at(-1)).toEqual(finished[0])
  expect(reconstructAssistantText(events)).toBe(WEB_REPLY)

  // CONTENT equality, not mere presence: a runtime that dropped `content` would
  // still emit the event, and this assertion would still be green.
  const activities = events.filter((event) => event.type === "ACTIVITY_SNAPSHOT")
  expect(activities).toHaveLength(1)
  expect(activities[0]).toMatchObject({
    activityType: "b4.plan",
    content: { todos: WEB_TODOS },
    replace: true,
  })
  expect(String(activities[0]?.messageId)).toMatch(/^b4:plan:/)
  expect(
    events.filter((event) => event.type === "TOOL_CALL_START").map((event) => event.toolCallName),
  ).not.toContain("writeTodos")
}

/**
 * W5, first half — the interrupt outcome survives the CopilotKit hop. Mirrors
 * `assertGatedResearchInterrupt` minus the run/thread id equality.
 */
function assertWebGatedInterrupt(events: readonly AgUiEvent[]): {
  readonly gatedToolCallId: string
  readonly interruptId: string
} {
  expect(events.filter((event) => event.type === "RUN_ERROR")).toEqual([])
  const finished = events.filter((event) => event.type === "RUN_FINISHED")
  expect(finished).toHaveLength(1)
  expect(finished[0]).toMatchObject({ outcome: { type: "interrupt" } })
  expect(events.at(-1)).toEqual(finished[0])

  const outcome = finished[0]?.outcome as
    | { readonly interrupts?: readonly unknown[]; readonly type?: unknown }
    | undefined
  expect(outcome?.interrupts).toHaveLength(1)
  const interrupt = outcome?.interrupts?.[0]
  if (interrupt === null || typeof interrupt !== "object" || Array.isArray(interrupt)) {
    throw new Error("Web gated journey omitted its permission interrupt")
  }
  const interruptRecord = interrupt as Record<string, unknown>
  const interruptId = interruptRecord.id
  if (typeof interruptId !== "string") {
    throw new Error("Web gated permission interrupt omitted its id")
  }
  expect(interruptRecord.reason).toBe("tool")
  expect(interruptRecord.metadata).toMatchObject({
    type: "permission-request",
    kind: "tool",
    detail: { toolName: "fileFlightPlan" },
  })

  const starts = events.filter((event) => event.type === "TOOL_CALL_START")
  expect(starts.map((event) => event.toolCallName)).toEqual(["computeNavlog", "fileFlightPlan"])
  const toolCallId = starts[1]?.toolCallId
  if (typeof toolCallId !== "string") {
    throw new Error("Web gated fileFlightPlan start omitted its tool-call id")
  }
  // The navlog was computed; the gated call has not run.
  expect(
    events.filter((event) => event.type === "TOOL_CALL_RESULT" && event.toolCallId === toolCallId),
  ).toEqual([])
  expect(events.filter((event) => event.type === "TEXT_MESSAGE_CONTENT")).toEqual([])
  expectNoActivitySnapshots(events)

  return { gatedToolCallId: toolCallId, interruptId }
}

/**
 * W5, second half — the resume envelope survives the hop and lands on the SAME
 * tool call. The serialized ToolMessage envelope is deliberately not re-checked:
 * `assertResumedGatedJourney` already pins that against the server directly.
 */
function assertWebResumedJourney(events: readonly AgUiEvent[], gatedToolCallId: string): void {
  expect(events.filter((event) => event.type === "RUN_ERROR")).toEqual([])
  const finished = events.filter((event) => event.type === "RUN_FINISHED")
  expect(finished).toHaveLength(1)
  expect(finished[0]?.outcome).toEqual({ type: "success" })
  expect(events.at(-1)).toEqual(finished[0])

  const starts = events.filter((event) => event.type === "TOOL_CALL_START")
  expect(starts.map((event) => event.toolCallName)).toEqual(["fileFlightPlan"])
  expect(starts[0]?.toolCallId).toBe(gatedToolCallId)
  const correlated = events.filter((event) => event.toolCallId === gatedToolCallId)
  const result = correlated.find((event) => event.type === "TOOL_CALL_RESULT")
  if (result === undefined) {
    throw new Error("Resumed web fileFlightPlan omitted its tool result")
  }
  const resultIndex = events.indexOf(result)
  const firstTextIndex = events.findIndex((event) => event.type === "TEXT_MESSAGE_CONTENT")
  expect(firstTextIndex).toBeGreaterThan(resultIndex)
  expect(reconstructAssistantText(events)).toBe(WEB_GATED_REPLY)
}

function assertRecordedServerExit(
  transcript: string,
  options: { readonly appRoot: string; readonly script: "dev" | "dev:web" | "start" },
): void {
  // `npm run dev` is a PREFIX of `npm run dev:web`, and the two-process dev
  // session records both. `lastIndexOf` on a bare prefix happens to land on the
  // right block today only because nesting appends the inner child FIRST — a
  // green-by-accident that would flip the day the ordering changes. Match the
  // whole command line instead.
  const lines = transcript.split("\n")
  const opening = `$ (cd ${options.appRoot} && npm run ${options.script}`
  const commandLineIndex = lines.findLastIndex(
    (line) =>
      line.startsWith(opening) && (line[opening.length] === " " || line[opening.length] === ")"),
  )
  expect(commandLineIndex).toBeGreaterThanOrEqual(0)
  // Bound the block at the NEXT recorded command too. Nesting appends the inner
  // (web) child FIRST, so a slice that ran to the end of the file would read the
  // SERVER block's exit line and pronounce the web child recorded no matter what
  // the web block actually says.
  const nextCommandOffset = lines
    .slice(commandLineIndex + 1)
    .findIndex((line) => /^\$ \(cd .+ && .+\)$/.test(line))
  const commandBlock = (
    nextCommandOffset < 0
      ? lines.slice(commandLineIndex)
      : lines.slice(commandLineIndex, commandLineIndex + 1 + nextCommandOffset)
  ).join("\n")
  expect(commandBlock).not.toContain("[exit pending")
  expect(commandBlock).not.toContain("[exit unavailable")
  expect(commandBlock).toMatch(/\[exit (?:-?\d+|null) signal (?:[A-Z0-9]+|none)\]/)
}

async function assertReadyHealth(baseUrl: string, signal: AbortSignal): Promise<void> {
  const healthSignal = AbortSignal.any([signal, AbortSignal.timeout(10_000)])
  const response = await fetch(new URL("/healthz", baseUrl), { signal: healthSignal })
  const body = (await response.json()) as unknown
  healthSignal.throwIfAborted()
  expect(response.status).toBe(200)
  expect(body).toEqual({ status: "ready" })
}

async function fetchWeb(baseUrl: string, path: string, signal: AbortSignal): Promise<Response> {
  // 60s, not the 10s `assertReadyHealth` uses: Next compiles route handlers
  // lazily and `/api/copilotkit/*` took 2.4-8.6s on its first hit, worst
  // immediately after a `next build` — which is exactly the sequence this lane
  // runs. Never request `/`: 15-36s cold, and a prior `next build` does not warm
  // the dev compile.
  return await fetch(new URL(path, baseUrl), {
    signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]),
  })
}

afterEach(async () => {
  await cleanupTrackedTempDirs(tempDirs)
})

// `flattenCause` renders inside the array literal that builds the wrapper error,
// so anything it throws replaces the entire diagnostic — the failure paths this
// lane preserves included.
describe("flattenCause", () => {
  test("reports a primitive cause instead of dropping it", () => {
    const error = new Error("outer", { cause: "plain string" })
    expect(flattenCause(error.cause)).toEqual(["caused by: plain string"])
    expect(flattenCause(new Error("outer", { cause: 42 }).cause)).toEqual(["caused by: 42"])
  })

  test("walks an object chain and stops at an absent cause", () => {
    const chained = new Error("top", { cause: new Error("middle", { cause: "bottom" }) })
    expect(flattenCause(chained)).toEqual([
      "caused by: top",
      "caused by: middle",
      "caused by: bottom",
    ])
    expect(flattenCause(undefined)).toEqual([])
    expect(flattenCause(null)).toEqual([])
  })

  test("renders an unprintable cause rather than throwing", () => {
    const nullPrototype = Object.assign(Object.create(null), { cause: "still walked" })
    expect(flattenCause(nullPrototype)).toEqual([
      "caused by: <unprintable cause>",
      "caused by: still walked",
    ])

    const hostile = {
      toString() {
        throw new Error("no primitive for you")
      },
    }
    expect(flattenCause(hostile)).toEqual(["caused by: <unprintable cause>"])

    const throwingMessage = new Error("ignored")
    Object.defineProperty(throwingMessage, "message", {
      get() {
        throw new Error("message getter exploded")
      },
    })
    expect(flattenCause(throwingMessage)).toEqual(["caused by: <unprintable cause>"])
  })

  test("renders AggregateError branches, including unprintable ones", () => {
    const aggregate = new AggregateError(
      [new Error("branch one"), "branch two", Object.create(null)],
      "all failed",
    )
    expect(flattenCause(aggregate)).toEqual([
      "caused by: all failed",
      "  - branch one",
      "  - branch two",
      "  - <unprintable cause>",
    ])
  })

  test("marks a truncated cause chain instead of silently stopping", () => {
    const cyclic: { cause?: unknown; message: string } = { message: "loop" }
    cyclic.cause = cyclic
    const lines = flattenCause(cyclic)
    expect(lines).toHaveLength(9)
    expect(lines[8]).toBe(`caused by: <chain truncated at depth ${FLATTEN_CAUSE_MAX_DEPTH}>`)
  })

  test("guards a throwing cause getter instead of letting it escape", () => {
    const error = new Error("outer")
    Object.defineProperty(error, "cause", {
      get() {
        throw new Error("cause getter exploded")
      },
    })
    expect(flattenCause(error)).toEqual(["caused by: outer"])
  })

  test("guards a throwing errors getter on an AggregateError-like object", () => {
    const hostile = Object.create(AggregateError.prototype) as AggregateError
    Object.defineProperty(hostile, "message", { value: "all failed" })
    Object.defineProperty(hostile, "errors", {
      get() {
        throw new Error("errors getter exploded")
      },
    })
    expect(flattenCause(hostile)).toEqual(["caused by: all failed"])
  })
})

// Proves the anchor before the lane has a second block to disambiguate: the
// `dev:web` line starts with the whole `npm run dev` prefix, so an unanchored
// `lastIndexOf` selects the WRONG block the moment a web child is recorded after
// the server child.
test("anchors the recorded server exit to a whole command line", () => {
  const appRoot = "/tmp/anchored-activation-app"
  const serverBlock = [
    `$ (cd ${appRoot} && npm run dev -- --port 4711)`,
    "b4 dev stdout",
    "[exit 0 signal none]",
    "",
  ]
  const leakedWebBlock = [
    `$ (cd ${appRoot} && npm run dev:web -- --port 4712 -H 127.0.0.1)`,
    "next dev stdout",
    "[exit pending signal pending]",
    "",
  ]

  // A `dev:web` block recorded AFTER the server block must not be mistaken for it.
  const webLast = [...serverBlock, ...leakedWebBlock].join("\n")
  assertRecordedServerExit(webLast, { appRoot, script: "dev" })
  expect(() => assertRecordedServerExit(webLast, { appRoot, script: "dev:web" })).toThrow()

  // And in the order nesting actually produces — inner (web) first, server last —
  // a web block whose own exit line never landed must not borrow the server's.
  const webFirst = [
    `$ (cd ${appRoot} && npm run dev:web -- --port 4712 -H 127.0.0.1)`,
    "next dev stdout",
    "",
    ...serverBlock,
  ].join("\n")
  assertRecordedServerExit(webFirst, { appRoot, script: "dev" })
  expect(() => assertRecordedServerExit(webFirst, { appRoot, script: "dev:web" })).toThrow()
})

test("activates the navlog scaffold (--template navlog) through the complete npm lifecycle", {
  timeout: ACTIVATION_TIMEOUT_MS,
}, async ({ signal: testSignal }) => {
  const tempRoot = await createTrackedTempDir("b4-generated-navlog-activation-", tempDirs)
  const appRoot = join(tempRoot, "app")
  const installerRoot = join(tempRoot, "installer")
  const expectedArtifactRoot = join(
    tempRoot,
    "artifacts/testing/generated-navlog-activation/navlog",
  )
  const commandsTranscriptPath = join(expectedArtifactRoot, "transcripts", "commands.log")
  const agUiTranscriptPath = join(expectedArtifactRoot, "transcripts", "ag-ui.json")
  // Repo-relative on purpose — `harness-verify` uploads `artifacts/testing/`
  // only, and the rest of this test's artifact root lives under os.tmpdir().
  const browserScreenshotPath = join(
    process.cwd(),
    "artifacts",
    "testing",
    "generated-navlog-activation",
    "workbench-browser.png",
  )
  // W7 needs a real Chromium. Check it before the scaffold and the installs so a
  // machine without one fails in seconds rather than after many minutes of work.
  // `@playwright/test` is imported dynamically because this file also holds pure
  // unit-ish assertions that must not pay for loading it.
  const { chromium } = await import("@playwright/test")
  if (!existsSync(chromium.executablePath())) {
    throw new Error(
      "Chromium is not installed for the Workbench browser gate; run: pnpm exec playwright install chromium",
    )
  }
  const childServer = {
    active: undefined as { stop(): Promise<void> } | undefined,
  }
  let aimock: Awaited<ReturnType<typeof createAimock>> | undefined
  let awcStub: Awaited<ReturnType<typeof startAwcStub>> | undefined
  let scenarioError: unknown
  let scenarioFailed = false
  let cleanupError: unknown
  let lifecycleDeadline: NodeJS.Timeout | undefined
  const inheritedRuntimeEnv = GENERATED_APP_UNSET_ENV.map((name) => ({
    hadOwnProperty: Object.hasOwn(process.env, name),
    name,
    value: Reflect.get(process.env, name),
  }))

  try {
    const lifecycleController = new AbortController()
    lifecycleDeadline = setTimeout(
      () =>
        lifecycleController.abort(
          new Error(
            `Generated navlog activation reached its command deadline with ${ACTIVATION_CLEANUP_RESERVE_MS}ms reserved for cleanup`,
          ),
        ),
      ACTIVATION_TIMEOUT_MS - ACTIVATION_CLEANUP_RESERVE_MS,
    )
    lifecycleDeadline.unref()
    const lifecycleSignal = AbortSignal.any([testSignal, lifecycleController.signal])

    Reflect.set(process.env, "B4_DEMO_DOCKER_SANDBOX", "1")
    Reflect.set(process.env, "OPENAI_BASE_URL", "http://127.0.0.1:1/v1")
    Reflect.set(process.env, "OPENAI_API_KEY", "ambient-secret")

    const artifactRoot = await createArtifactRoot({
      baseDir: tempRoot,
      runId: "generated-navlog-activation",
      lane: "navlog",
    })
    expect(artifactRoot).toBe(expectedArtifactRoot)
    await mkdir(dirname(commandsTranscriptPath), { recursive: true })
    await writeFile(agUiTranscriptPath, "", "utf8")

    // The scenario was built at module load. Its departure is an ISO instant,
    // so nothing re-resolves "1400Z" later, but a lane that loaded before a
    // 1400Z and starts after it would script yesterday's flight: refuse, as
    // the README capture does.
    assertScenarioCurrent(SCENARIO)
    awcStub = await startAwcStub({ now: SCENARIO.now })
    const activeAwcStub = awcStub
    aimock = await createAimock({ fixtures: [] })
    const registeredFixtures = [
      ...createPlanFixtures(),
      ...createGatedAndBuiltFixtures(),
      ...createWebHopFixtures(),
      // W7: the Workbench's own journey, driven from a real browser.
      ...createBrowserFixtures(),
      // W8's third journey; the other two reuse PLAN_PROMPT and FILE_PROMPT.
      ...createTeachFixture(),
    ]
    aimock.addFixtures(registeredFixtures)
    // Guard, not an assertion about today's fixtures: see findPromptCollisions.
    expect(findPromptCollisions(registeredFixtures)).toEqual([])
    const activeAimock = aimock
    const agUiRecorder = createAgUiTranscriptRecorder({
      aimockUrl: activeAimock.baseUrl,
      path: agUiTranscriptPath,
      tempRoot,
    })

    const npmVersion = await runPackagedNpmCommand({
      args: ["--version"],
      cwd: tempRoot,
      signal: lifecycleSignal,
      transcriptPath: commandsTranscriptPath,
    })
    expect(Number(process.versions.node.split(".")[0])).toBe(24)
    expect(Number(npmVersion.stdout.trim().split(".")[0])).toBe(11)

    const { installerDir } = await installRegistryScaffolderWithNpm({
      signal: lifecycleSignal,
      tempRoot,
      transcriptPath: commandsTranscriptPath,
    })
    expect(installerDir).toBe(installerRoot)
    const creatorResult = await runPackagedNpmCommand({
      args: ["exec", "--", "create-b4-app", appRoot, "--template", "navlog"],
      cwd: installerDir,
      signal: lifecycleSignal,
      transcriptPath: commandsTranscriptPath,
    })

    await expect(
      access(join(appRoot, "server/src/app/navlog/index.ts"), constants.F_OK),
    ).resolves.toBeUndefined()
    // Proves the NAVLOG template was generated, not the BASIC one: the basic
    // template's marker route must be absent from where the server actually
    // lives. Pointed at `server/` deliberately — asserting against the app root
    // would pass vacuously now that nothing but the orchestrator lives there.
    await expect(
      access(join(appRoot, "server/src/app/hello/index.ts"), constants.F_OK),
    ).rejects.toThrow()
    // The other half of the workspace: the scaffold ships a web client too.
    await expect(access(join(appRoot, "web/app/page.tsx"), constants.F_OK)).resolves.toBeUndefined()
    expect(creatorResult.stdout).toContain("(navlog template)")

    const scaffoldTranscript = await readFile(commandsTranscriptPath, "utf8")
    const creatorCommandLines = scaffoldTranscript
      .split("\n")
      .filter((line) => line.startsWith(`$ (cd ${installerDir} && npm exec `))
    expect(creatorCommandLines).toEqual([
      `$ (cd ${installerDir} && npm exec -- create-b4-app ${appRoot} --template navlog)`,
    ])

    await writeRegistryNpmrc(appRoot, getTestRegistryUrl())
    // The B4.run server lives in `server/`, and its `start` script is
    // `node --env-file-if-exists=.env …` resolved from ITS cwd. A `.env` left at
    // the workspace root is invisible to it: `npm run verify` starts warning
    // about missing environment variables, and the built-artifact journey boots
    // a server that never learns the aimock URL — which surfaces far away, as a
    // request-count mismatch on the aimock journal.
    const envContent = `OPENAI_BASE_URL=${aimock.baseUrl}\nOPENAI_API_KEY=test-not-used\n`
    await writeFile(join(appRoot, "server/.env"), envContent, "utf8")

    await runGeneratedAppNpmCommand({
      args: ["install"],
      cwd: appRoot,
      signal: lifecycleSignal,
      // The workspace install now resolves the web client's dependency set
      // (next, react, CopilotKit, tailwind) on top of the server's, through
      // Verdaccio's npmjs uplink. That overruns the shared per-command budget on
      // a cold registry cache, so this one call carries its own.
      timeoutMs: WORKSPACE_INSTALL_TIMEOUT_MS,
      transcriptPath: commandsTranscriptPath,
    })

    const rootManifest = JSON.parse(await readFile(join(appRoot, "package.json"), "utf8")) as {
      readonly scripts: Record<string, string>
      readonly workspaces: readonly string[]
    }
    const serverManifest = JSON.parse(
      await readFile(join(appRoot, "server/package.json"), "utf8"),
    ) as { readonly name: string; readonly scripts: Record<string, string> }
    const webManifest = JSON.parse(await readFile(join(appRoot, "web/package.json"), "utf8")) as {
      readonly name: string
    }
    expect(rootManifest.workspaces).toEqual(["server", "web"])
    // npm links every workspace member into the root `node_modules`. Following
    // those links is the proof both packages actually installed rather than the
    // web half being skipped as an unreferenced directory.
    for (const workspaceName of [serverManifest.name, webManifest.name]) {
      await expect(
        access(join(appRoot, "node_modules", workspaceName), constants.F_OK),
      ).resolves.toBeUndefined()
    }

    const typegenResult = await runGeneratedAppNpmCommand({
      args: ["run", "typegen"],
      cwd: appRoot,
      signal: lifecycleSignal,
      transcriptPath: commandsTranscriptPath,
    })
    expect(typegenResult.stdout).toContain("Wrote types for")
    const generatedTypesPath = join(appRoot, "server/.b4/b4.generated.d.ts")
    await expect(access(generatedTypesPath, constants.F_OK)).resolves.toBeUndefined()
    const generatedTypes = await readFile(generatedTypesPath, "utf8")
    const checkSentinel = "// sentinel: b4 check must not generate types\n"
    await writeFile(generatedTypesPath, checkSentinel, "utf8")

    const checkResult = await runGeneratedAppNpmCommand({
      args: ["run", "check"],
      cwd: appRoot,
      signal: lifecycleSignal,
      transcriptPath: commandsTranscriptPath,
    })
    expect(checkResult.stdout).toContain("B4.run app is valid:")
    expect(checkResult.stdout).not.toContain("Wrote types for")
    await expect(readFile(generatedTypesPath, "utf8")).resolves.toBe(checkSentinel)
    await writeFile(generatedTypesPath, generatedTypes, "utf8")
    await expect(readFile(generatedTypesPath, "utf8")).resolves.toBe(generatedTypes)

    await runGeneratedAppNpmCommand({
      args: ["run", "typecheck"],
      cwd: appRoot,
      signal: lifecycleSignal,
      transcriptPath: commandsTranscriptPath,
    })
    await runGeneratedAppNpmCommand({
      args: ["test"],
      cwd: appRoot,
      signal: lifecycleSignal,
      transcriptPath: commandsTranscriptPath,
    })
    // The eval's tools run for real, and computeNavlog fetches its forecast:
    // on the loopback stub, as for the servers below, never aviationweather.gov.
    await runGeneratedAppNpmCommand({
      args: ["run", "eval"],
      cwd: appRoot,
      env: {
        B4_AWC_BASE_URL: activeAwcStub.baseUrl,
        B4_GFS_BASE_URL: activeAwcStub.baseUrl,
      },
      signal: lifecycleSignal,
      transcriptPath: commandsTranscriptPath,
    })
    const verifyResult = await runGeneratedAppNpmCommand({
      args: ["run", "verify"],
      cwd: appRoot,
      signal: lifecycleSignal,
      transcriptPath: commandsTranscriptPath,
    })
    expect(verifyResult.stdout).not.toContain("Missing environment variables")
    // The workspace restructure hoisted every dependency to the root
    // node_modules while appRoot stayed at <app>/server, so verify's package
    // probe warned "Missing packages: @langchain/core, ..." on a fully installed
    // app — and this lane ran green through all of it because nothing asserted
    // on the deps warning. It does now.
    expect(verifyResult.stdout).not.toContain("Missing packages")
    await runGeneratedAppNpmCommand({
      args: ["run", "build"],
      cwd: appRoot,
      signal: lifecycleSignal,
      transcriptPath: commandsTranscriptPath,
    })

    // One root `npm run build` fans out across both workspace members, so both
    // halves must have produced their artifact.
    await expect(
      access(join(appRoot, "server/.b4/build/server.mjs"), constants.F_OK),
    ).resolves.toBeUndefined()
    await expect(access(join(appRoot, "web/.next"), constants.F_OK)).resolves.toBeUndefined()

    // The root manifest is pure orchestration: every entry delegates into a
    // workspace member. The trailing ` --` on each single-workspace delegator is
    // load-bearing — without it npm swallows the flag NAME out of
    // `npm run dev -- --port 4123` and `b4 dev` hard-errors — which is why the
    // harness can boot these apps at all. `packages/devkit/test/template-root-scripts.test.ts`
    // guards the rule at the template; this pins what a real scaffold produced.
    expect(rootManifest.scripts).toEqual({
      dev: "npm run dev --workspace server --",
      "dev:server": "npm run dev --workspace server --",
      "dev:web": "npm run dev --workspace web --",
      verify: "npm run verify --workspace server --",
      typegen: "npm run typegen --workspace server --",
      check: "npm run check --workspace server --",
      typecheck: "npm run typecheck --workspaces --if-present",
      test: "npm run test --workspaces --if-present",
      eval: "npm run eval --workspace server --",
      build: "npm run build --workspaces --if-present",
      start: "npm start --workspace server --",
      "memory:list": "npm run memory:list --workspace server --",
      "memory:approve": "npm run memory:approve --workspace server --",
    })
    // The delegation targets. Pinned separately so a rename on either side of
    // the hand-off reds here rather than silently going nowhere.
    expect(serverManifest.scripts).toEqual({
      dev: "b4 dev --port 3002",
      verify: "b4 verify",
      typegen: "b4 typegen",
      check: "b4 check",
      typecheck: "tsc --noEmit",
      test: "vitest run",
      eval: "b4 eval",
      build: "b4 build",
      start: "node --env-file-if-exists=.env .b4/build/server.mjs",
      "memory:list": "b4 memory list",
      "memory:approve": "b4 memory approve",
    })
    await expect(
      readFile(join(appRoot, "server/src/app/navlog/index.ts"), "utf8"),
    ).resolves.toContain("recursionLimit: 100")

    const safeThreadId = `safe-thread-${randomUUID()}`
    const safeRunId = `safe-run-${randomUUID()}`
    const safeMessageId = `safe-message-${randomUUID()}`
    const gatedThreadId = `gated-thread-${randomUUID()}`
    const gatedRunId = `gated-run-${randomUUID()}`
    const gatedMessageId = `gated-message-${randomUUID()}`
    const resumeRunId = `resume-run-${randomUUID()}`
    const builtThreadId = `built-thread-${randomUUID()}`
    const builtRunId = `built-run-${randomUUID()}`
    const builtMessageId = `built-message-${randomUUID()}`
    const webThreadId = `web-thread-${randomUUID()}`
    const webRunId = `web-run-${randomUUID()}`
    const webMessageId = `web-message-${randomUUID()}`
    const webGatedThreadId = `web-gated-thread-${randomUUID()}`
    const webGatedRunId = `web-gated-run-${randomUUID()}`
    const webGatedMessageId = `web-gated-message-${randomUUID()}`
    const webResumeRunId = `web-resume-run-${randomUUID()}`
    let devServerUrl: string | undefined
    let webClientUrl: string | undefined
    const devResult = await withPackagedNpmServer(
      {
        appRoot,
        script: "dev",
        signal: lifecycleSignal,
        env: {
          OPENAI_BASE_URL: activeAimock.baseUrl,
          OPENAI_API_KEY: "test-not-used",
          // computeNavlog's weather, on loopback (template `server/src/lib/awc.ts`
          // and `gfs.ts`).
          B4_AWC_BASE_URL: activeAwcStub.baseUrl,
          B4_GFS_BASE_URL: activeAwcStub.baseUrl,
        },
        transcriptPath: commandsTranscriptPath,
      },
      async ({ url }) => {
        devServerUrl = url
        agUiRecorder.registerServerUrl(url)
        const safeJourney = await postAgui({
          baseUrl: url,
          messages: [{ id: safeMessageId, role: "user", content: PLAN_PROMPT }],
          recorder: agUiRecorder,
          runId: safeRunId,
          signal: lifecycleSignal,
          threadId: safeThreadId,
        })
        expect(safeJourney.status).toBe(200)
        assertSafeResearchJourney(safeJourney.events, {
          runId: safeRunId,
          threadId: safeThreadId,
        })

        const gatedJournalStart = activeAimock.getRequests().length
        const gatedJourney = await postAgui({
          baseUrl: url,
          messages: [{ id: gatedMessageId, role: "user", content: FILE_PROMPT }],
          recorder: agUiRecorder,
          runId: gatedRunId,
          signal: lifecycleSignal,
          threadId: gatedThreadId,
        })
        expect(gatedJourney.status).toBe(200)
        expect(activeAimock.getRequests()).toHaveLength(gatedJournalStart + 2)
        const { gatedToolCallId, interruptId } = assertGatedResearchInterrupt(gatedJourney.events, {
          runId: gatedRunId,
          threadId: gatedThreadId,
        })

        const resumeJournalStart = activeAimock.getRequests().length
        const resumedJourney = await postAgui({
          baseUrl: url,
          messages: [],
          recorder: agUiRecorder,
          resumeFields: {
            resume: [{ interruptId, status: "resolved", payload: "once" }],
          },
          runId: resumeRunId,
          signal: lifecycleSignal,
          threadId: gatedThreadId,
        })
        expect(resumedJourney.status).toBe(200)
        expect(activeAimock.getRequests()).toHaveLength(resumeJournalStart + 1)
        expect(resumeRunId).not.toBe(gatedRunId)
        assertResumedGatedJourney(
          resumedJourney.events,
          {
            runId: resumeRunId,
            threadId: gatedThreadId,
          },
          gatedToolCallId,
        )

        // The generated web client, against the SAME B4.run server. Nested rather
        // than sequential: the server is already BOUND when the web child
        // allocates its port, and LIFO teardown kills the web half first.
        const webResult = await withPackagedNpmServer(
          {
            appRoot,
            env: {
              B4_SERVER_URL: url,
              // Both route handlers read B4_SERVER_URL at module scope under
              // `runtime = "nodejs"`, and Next does NOT inline it — the built
              // chunk carries `process.env.B4_SERVER_URL??"http://127.0.0.1:3002"`
              // verbatim — so injecting it at spawn is what points this child at
              // this server rather than at that hard-coded default.
              //
              // Without the two below, the CopilotKit runtime prints "anonymous
              // telemetry enabled" and makes an outbound call, in a lane whose
              // whole claim is that a generated app inherits no ambient
              // endpoints or credentials.
              COPILOTKIT_TELEMETRY_DISABLED: "true",
              DO_NOT_TRACK: "1",
            },
            // Next has no `/healthz`, and readying on its stdout is not merely
            // imprecise — it is wrong in a way that HANGS: `Ready in Xms` prints
            // 12-29s before the process can serve, and a request issued at that
            // line blocked 20.7s. A 2xx on the proxy route means the route's
            // whole module graph compiled AND the proxy reached a B4.run server.
            readiness: httpOkReadiness(WEB_READY_PATH),
            script: "dev:web",
            signal: lifecycleSignal,
            transcriptPath: commandsTranscriptPath,
          },
          async ({ url: webUrl }) => {
            webClientUrl = webUrl
            agUiRecorder.registerServerUrl(webUrl)
            expect(new URL(webUrl).port).not.toBe(new URL(url).port)

            const webIdleJournalStart = activeAimock.getRequests().length

            // W1 — the allowlist denies by default in a real Next process.
            const denied = await fetchWeb(webUrl, "/api/b4/threads", lifecycleSignal)
            expect(denied.status).toBe(403)
            await expect(denied.json()).resolves.toEqual({ error: "Not proxied" })
            // The thread-state read is no longer proxied either: a thread is
            // restored through the CopilotKit runtime's connect (W2), never by
            // the browser reading raw checkpoints.
            const deniedState = await fetchWeb(
              webUrl,
              `/api/b4/threads/${encodeURIComponent(safeThreadId)}/state`,
              lifecycleSignal,
            )
            expect(deniedState.status).toBe(403)

            // W2 — the runtime route reached THIS server. A mis-wired
            // B4_SERVER_URL cannot pass: only this server has a checkpoint for
            // the thread the safe journey just drove, so a stray B4.run server
            // on the hard-coded :3002 default replays nothing here while W1 and
            // W3 stay green. Do not weaken the replayed run to a "200" check —
            // the connect answers 200 for a thread it knows nothing about.
            const restored = await postAgui({
              baseUrl: webUrl,
              endpointPath: COPILOTKIT_CONNECT_PATH,
              messages: [],
              recorder: agUiRecorder,
              runId: `connect-${randomUUID()}`,
              signal: lifecycleSignal,
              threadId: safeThreadId,
            })
            expect(restored.status).toBe(200)
            const restoredStarts = restored.events.filter((event) => event.type === "RUN_STARTED")
            expect(restoredStarts.length).toBeGreaterThan(0)
            for (const started of restoredStarts) expect(started.threadId).toBe(safeThreadId)
            expect(reconstructAssistantText(restored.events)).toContain(PLAN_CITATION_JSON)
            expect(restored.events.filter((event) => event.type === "RUN_ERROR")).toEqual([])
            // An unknown thread replays as an empty stream: the 200 alone is
            // not evidence, the replayed run above is.
            const absent = await postAgui({
              baseUrl: webUrl,
              endpointPath: COPILOTKIT_CONNECT_PATH,
              messages: [],
              recorder: agUiRecorder,
              runId: `connect-${randomUUID()}`,
              signal: lifecycleSignal,
              threadId: `absent-${randomUUID()}`,
            })
            expect(absent.status).toBe(200)
            expect(absent.events.filter((event) => event.type === "RUN_STARTED")).toEqual([])

            // W3 — the CopilotKit runtime is mounted at the basePath the client
            // uses, under the agent id every hook resolves. Never assert
            // `agents.default.className`: it is MINIFIED and varies by build.
            const info = await fetchWeb(webUrl, "/api/copilotkit/info", lifecycleSignal)
            expect(info.status).toBe(200)
            const infoBody = (await info.json()) as {
              readonly agents?: Record<string, unknown>
              readonly mode?: unknown
              readonly telemetryDisabled?: unknown
            }
            expect(Object.keys(infoBody.agents ?? {})).toContain("default")
            expect(infoBody.mode).toBe("sse")
            expect(infoBody.telemetryDisabled).toBe(true)

            // W6 — the web tier's ONLY path to a model is through B4.run, and only
            // for an actual run. Nothing above may move the journal.
            expect(activeAimock.getRequests()).toHaveLength(webIdleJournalStart)

            // W4 — Next route -> CopilotRuntime -> HttpAgent -> B4.run /agui ->
            // LangGraph -> aimock, and back. The +2 is one tool turn plus one
            // text turn. `assertWebHopJourney` already proves the run reached a
            // model — `WEB_REPLY` exists nowhere but the fixture — so what this
            // adds is the EXACT count: a run the hop invoked twice would land
            // +4 with the same reply text and pass every other assertion here.
            // If it ever disagrees, correct the constant rather than loosening
            // it to a lower bound.
            const webJournalStart = activeAimock.getRequests().length
            const webJourney = await postAgui({
              baseUrl: webUrl,
              endpointPath: COPILOTKIT_RUN_PATH,
              messages: [{ id: webMessageId, role: "user", content: WEB_PROMPT }],
              recorder: agUiRecorder,
              runId: webRunId,
              signal: lifecycleSignal,
              threadId: webThreadId,
            })
            expect(webJourney.status).toBe(200)
            expect(activeAimock.getRequests()).toHaveLength(webJournalStart + 2)
            assertWebHopJourney(webJourney.events)
            // Our thread id survived the hop into B4.run's checkpointer: the
            // connect replays it, opening on the prompt this hop sent.
            const webRestored = await postAgui({
              baseUrl: webUrl,
              endpointPath: COPILOTKIT_CONNECT_PATH,
              messages: [],
              recorder: agUiRecorder,
              runId: `connect-${randomUUID()}`,
              signal: lifecycleSignal,
              threadId: webThreadId,
            })
            expect(webRestored.status).toBe(200)
            const webRestoredStart = webRestored.events.find(
              (event) => event.type === "RUN_STARTED",
            ) as
              | {
                  readonly threadId?: unknown
                  readonly input?: { readonly messages?: readonly { readonly content?: unknown }[] }
                }
              | undefined
            expect(webRestoredStart?.threadId).toBe(webThreadId)
            expect(webRestoredStart?.input?.messages?.[0]?.content).toBe(WEB_PROMPT)

            // W5 — the interrupt outcome and the resume envelope survive the
            // hop. Highest-risk contract in the app; it regressed once.
            const webGatedJournalStart = activeAimock.getRequests().length
            const webGated = await postAgui({
              baseUrl: webUrl,
              endpointPath: COPILOTKIT_RUN_PATH,
              messages: [{ id: webGatedMessageId, role: "user", content: WEB_GATED_PROMPT }],
              recorder: agUiRecorder,
              runId: webGatedRunId,
              signal: lifecycleSignal,
              threadId: webGatedThreadId,
            })
            expect(webGated.status).toBe(200)
            expect(activeAimock.getRequests()).toHaveLength(webGatedJournalStart + 2)
            const webInterrupt = assertWebGatedInterrupt(webGated.events)

            const webResumeJournalStart = activeAimock.getRequests().length
            const webResumed = await postAgui({
              baseUrl: webUrl,
              endpointPath: COPILOTKIT_RUN_PATH,
              messages: [],
              recorder: agUiRecorder,
              resumeFields: {
                resume: [
                  { interruptId: webInterrupt.interruptId, status: "resolved", payload: "once" },
                ],
              },
              runId: webResumeRunId,
              signal: lifecycleSignal,
              threadId: webGatedThreadId,
            })
            expect(webResumed.status).toBe(200)
            expect(activeAimock.getRequests()).toHaveLength(webResumeJournalStart + 1)
            expect(webResumeRunId).not.toBe(webGatedRunId)
            assertWebResumedJourney(webResumed.events, webInterrupt.gatedToolCallId)

            // W7 — the Workbench, in a real browser. Everything above proves the
            // web tier over HTTP; this proves the page renders, sends, streams,
            // settles, persists the thread, and restores it after a reload —
            // the README recording's journey, now required. The +2 is the
            // browser fixture's computeNavlog turn plus its reply, the browser's
            // only path to a model being the B4 server behind the CopilotKit
            // route. `chromium` comes from the preflight import at the top of
            // this test rather than a second one here.
            const browserJournalStart = activeAimock.getRequests().length
            const browserResult = await runWorkbenchBrowserJourney(
              {
                webUrl,
                prompt: BROWSER_PROMPT,
                tools: ["computeNavlog"],
                answer: BROWSER_REPLY,
                // Repo-relative, not the harness's os.tmpdir() artifact root:
                // harness-verify uploads only `artifacts/testing/`, so a
                // screenshot written anywhere else never reaches CI.
                screenshotPath: browserScreenshotPath,
                signal: lifecycleSignal,
              },
              { chromium },
            )
            expect(browserResult.threadId).toMatch(
              /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
            )
            expect(activeAimock.getRequests()).toHaveLength(browserJournalStart + 2)

            // W8 — the three empty-state suggestions, in the same browser. Each
            // starts a new conversation, so each is its own thread and its own
            // exact journal delta: Plan = 8 (the root fixture's 6 turns plus the
            // performance subagent's 2), File = 3 (computeNavlog, fileFlightPlan,
            // then the resumed reply after Allow once), Teach = 2 (remember + reply).
            // The activity cards, the permission gate and the memory panel are
            // the surfaces a template or CopilotKit bump breaks first.
            const suggestionsJournalStart = activeAimock.getRequests().length
            await runWorkbenchSuggestionJourneys(
              {
                webUrl,
                screenshotDir: dirname(browserScreenshotPath),
                // fileFlightPlan's running label, as the card's infinitive title.
                approvalTitle: `The agent wants to ${FILING_LABEL}`,
                // What the single-Prose filing reply shows on screen.
                gatedReply: FILE_TEXT,
                // What the structured reply shows on screen: its Prose.
                planReply: PLAN_TEXT,
                teachContent: TEACH_CONTENT,
                signal: lifecycleSignal,
              },
              { chromium },
            )
            expect(activeAimock.getRequests()).toHaveLength(suggestionsJournalStart + 13)

            return { webInterruptId: webInterrupt.interruptId }
          },
        )
        return { interruptId, ...webResult }
      },
    )
    if (devServerUrl === undefined) throw new Error("Generated dev server did not start")
    if (webClientUrl === undefined) throw new Error("Generated web client did not start")
    // computeNavlog's weather came from the loopback stub: the winds aloft, the
    // METARs and TAFs at both ends, both advisory feeds, and the airport records
    // computeNavlog looks up for itself.
    for (const product of ["airport", "metar", "taf", "winds", "gairmet", "airsigmet"] as const) {
      expect(activeAwcStub.hits[product], product).toBeGreaterThanOrEqual(1)
    }

    const transcriptAfterDev = await readFile(commandsTranscriptPath, "utf8")
    assertRecordedServerExit(transcriptAfterDev, { appRoot, script: "dev" })
    // W6, second half — the SECOND child dies too, and its own block says so.
    assertRecordedServerExit(transcriptAfterDev, { appRoot, script: "dev:web" })
    // A leak canary, not a proof of the strip. It says only that nothing echoed
    // the ambient key into a transcript this lane preserves under its temp root
    // and names in the failure message (CI uploads only `artifacts/testing/`) —
    // which holds largely because the web tier has no model path except through
    // B4.run, so there is little to echo it. Breaking `GENERATED_APP_UNSET_ENV`
    // for `dev:web` leaves this green; the assertion that actually fails is
    // `observed.runtimeEnv` in `test/harness/packaged-app.test.ts:1114`. Kept
    // anyway: it is nearly free and mirrors the same sweep over the AG-UI
    // transcript below.
    expect(transcriptAfterDev).not.toContain("ambient-secret")
    expect(transcriptAfterDev).not.toContain(`$ (cd ${appRoot} && npm run start`)

    let builtServerUrl: string | undefined
    const builtJourney = await withPackagedNpmServer(
      {
        appRoot,
        script: "start",
        signal: lifecycleSignal,
        env: {
          HOST: "127.0.0.1",
          B4_AWC_BASE_URL: activeAwcStub.baseUrl,
          B4_GFS_BASE_URL: activeAwcStub.baseUrl,
        },
        unsetEnv: ["OPENAI_BASE_URL", "OPENAI_API_KEY"],
        transcriptPath: commandsTranscriptPath,
      },
      async ({ url }) => {
        builtServerUrl = url
        agUiRecorder.registerServerUrl(url)
        await assertReadyHealth(url, lifecycleSignal)

        const builtJournalStart = activeAimock.getRequests().length
        const journey = await postAgui({
          baseUrl: url,
          messages: [{ id: builtMessageId, role: "user", content: BUILT_PROMPT }],
          recorder: agUiRecorder,
          runId: builtRunId,
          signal: lifecycleSignal,
          threadId: builtThreadId,
        })
        expect(activeAimock.getRequests()).toHaveLength(builtJournalStart + 1)
        return journey
      },
    )
    if (builtServerUrl === undefined) throw new Error("Generated built server did not start")
    expect(builtJourney.status).toBe(200)
    assertBuiltArtifactJourney(builtJourney.events, {
      runId: builtRunId,
      threadId: builtThreadId,
    })

    const transcriptAfterStart = await readFile(commandsTranscriptPath, "utf8")
    assertRecordedServerExit(transcriptAfterStart, { appRoot, script: "start" })
    const reportPath = join(appRoot, "server/workspace/reports/KSTP-KRST.md")
    await expect(access(reportPath, constants.F_OK)).resolves.toBeUndefined()
    // computeNavlog writes the report from the values it computed; the
    // model's own writeFile to reports/ does not replace it.
    const savedReport = await readFile(reportPath, "utf8")
    expect(savedReport).toContain("N738ZU, 4500 ft, departing")
    expect(savedReport).toContain("| KSTP | KRST | cruise |")
    expect(savedReport).toMatch(/^Totals: \d+ nm, \d+ min, /m)
    // The approved fileFlightPlan wrote its FPL message into the workspace.
    await expect(
      readFile(join(appRoot, "server/workspace", FLIGHT_PLAN_PATH), "utf8"),
    ).resolves.toContain("(FPL-N738ZU-VG")

    const sanitizedAgUiTranscript = await readFile(agUiTranscriptPath, "utf8")
    expect(() => JSON.parse(sanitizedAgUiTranscript)).not.toThrow()
    expect(sanitizedAgUiTranscript).toContain("<temp-root>")
    expect(sanitizedAgUiTranscript).toContain("<server-url-1>")
    // The web client registers second, so the built server takes the third slot.
    expect(sanitizedAgUiTranscript).toContain("<server-url-2>")
    if (builtServerUrl !== devServerUrl && builtServerUrl !== webClientUrl) {
      expect(sanitizedAgUiTranscript).toContain("<server-url-3>")
    }
    expect(sanitizedAgUiTranscript).toContain("<aimock-url>")
    expect(sanitizedAgUiTranscript).toContain("<aimock-origin>")
    expect(sanitizedAgUiTranscript).toContain("<thread-1>")
    expect(sanitizedAgUiTranscript).toContain("<run-1>")
    expect(sanitizedAgUiTranscript).toContain("<message-1>")
    expect(sanitizedAgUiTranscript).toContain("<tool-call-1>")
    expect(sanitizedAgUiTranscript).toContain("<interrupt-1>")
    for (const unsanitized of [
      tempRoot,
      `/private${tempRoot}`,
      devServerUrl,
      webClientUrl,
      builtServerUrl,
      activeAimock.baseUrl,
      new URL(activeAimock.baseUrl).origin,
      safeThreadId,
      safeRunId,
      safeMessageId,
      gatedThreadId,
      gatedRunId,
      gatedMessageId,
      resumeRunId,
      devResult.interruptId,
      builtThreadId,
      builtRunId,
      builtMessageId,
      webThreadId,
      webRunId,
      webMessageId,
      webGatedThreadId,
      webGatedRunId,
      webGatedMessageId,
      webResumeRunId,
      devResult.webInterruptId,
      "test-not-used",
      "ambient-secret",
    ]) {
      expect(sanitizedAgUiTranscript).not.toContain(unsanitized)
    }
    expect(sanitizedAgUiTranscript).not.toContain("OPENAI_API_KEY")
    expect(sanitizedAgUiTranscript).not.toContain("OPENAI_BASE_URL")
  } catch (error) {
    scenarioFailed = true
    scenarioError = error
  } finally {
    if (lifecycleDeadline !== undefined) clearTimeout(lifecycleDeadline)
    const cleanupErrors: unknown[] = []
    try {
      await childServer.active?.stop()
    } catch (error) {
      cleanupErrors.push(error)
    }
    try {
      await aimock?.close()
    } catch (error) {
      cleanupErrors.push(error)
    }
    try {
      await awcStub?.close()
    } catch (error) {
      cleanupErrors.push(error)
    }
    if (cleanupErrors.length > 0) {
      cleanupError =
        cleanupErrors.length === 1
          ? cleanupErrors[0]
          : new AggregateError(cleanupErrors, "Generated navlog activation cleanup failed")
    }
    for (const inherited of inheritedRuntimeEnv) {
      if (inherited.hadOwnProperty) {
        Reflect.set(process.env, inherited.name, inherited.value)
      } else {
        Reflect.deleteProperty(process.env, inherited.name)
      }
    }
  }

  if (scenarioFailed || cleanupError !== undefined) {
    markTrackedTempDirForPreserve(tempDirs, tempRoot)
    const cause =
      scenarioFailed && cleanupError !== undefined
        ? new AggregateError(
            [scenarioError, cleanupError],
            "Generated navlog activation and cleanup both failed",
          )
        : scenarioFailed
          ? scenarioError
          : cleanupError
    throw new Error(
      [
        "Generated navlog activation failed; preserved its temporary root.",
        `App root: ${appRoot}`,
        `Commands transcript: ${commandsTranscriptPath}`,
        `AG-UI transcript: ${agUiTranscriptPath}`,
        `Browser screenshot (if W7 failed): ${browserScreenshotPath}`,
        `Browser screenshots (if W8 failed): ${join(dirname(browserScreenshotPath), "workbench-browser-plan.png")}, ${join(dirname(browserScreenshotPath), "workbench-browser-gate.png")}, ${join(dirname(browserScreenshotPath), "workbench-browser-teach.png")}`,
        // Vitest's JSON reporter drops `cause`, so CI would otherwise see only
        // the paths above and never the failure that produced them.
        ...flattenCause(cause),
      ].join("\n"),
      { cause },
    )
  }
})
