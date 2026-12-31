/*
 * Records what the 0.14 post's figures show, from the published packages.
 *
 *   pnpm --dir apps/web exec tsx app/components/blog/figures/release-0-14/capture.mts
 *
 * Installs the pinned versions from npm into a temporary folder, writes a small
 * flight-planning app there, and runs its real server against a scripted model
 * (no provider, no key). It then writes two files beside itself: capture.json,
 * the whole record, and moments.json, the part of it the figures show.
 *
 * The install takes the other dependencies as npm had them on the day after the
 * release. 0.14.0 accepts any LangGraph 1.x, and from LangGraph 1.7.0 it can no
 * longer read back a parked approval, as the post's last section says.
 */
import { type ChildProcess, execFileSync, spawn } from "node:child_process"
import { randomUUID } from "node:crypto"
import { once } from "node:events"
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { createInterface } from "node:readline"
import { setTimeout as delay } from "node:timers/promises"
import { fileURLToPath, pathToFileURL } from "node:url"

const VERSION = "0.14.0"
const DEPENDENCIES_AS_OF = "2026-10-10"
const PACKAGES = ["sdk", "core", "cli", "workspace", "testing", "ag-ui"].map(
  (name) => `@b4run/${name}`,
)
const CAPTURE = fileURLToPath(new URL("./capture.json", import.meta.url))
const MOMENTS = fileURLToPath(new URL("./moments.json", import.meta.url))
const REPO_ROOT = fileURLToPath(new URL("../../../../../../../", import.meta.url))

/** How long the recorded person takes to answer the approval. */
const DECIDING_MS = 1500

const LOOK_UP = "Look up KPAO and KSBA"
const PLAN = "Plan KPAO to KSBA and file it"
const PLANE = { aircraft: "N734ST", from: "KPAO", to: "KSBA" }

/** The tool as the post prints it: a fixed table stands in for an airport service. */
const LOOKUP_TOOL = `interface Airport {
  readonly name: string
  readonly elevationFt: number
}

const AIRPORTS: Readonly<Record<string, Airport>> = {
  KPAO: { name: "Palo Alto", elevationFt: 7 },
  KSBA: { name: "Santa Barbara", elevationFt: 14 },
}

/** Look up an airport by its ICAO identifier. */
export default async ({ id }: { readonly id: string }): Promise<Airport> => {
  const airport = AIRPORTS[id.toUpperCase()]
  if (!airport) throw new Error(\`No airport record for \${id}\`)
  return airport
}
`
const LOOKUP_DISPLAY = `
export const display = {
  icon: "web",
  running: ({ id }) => \`Looking up \${id.toUpperCase()}\`,
  done: ({ id }, airport) =>
    \`Looked up \${id.toUpperCase()} (\${airport.name}, field elevation \${airport.elevationFt} ft)\`,
} satisfies ToolDisplay<{ readonly id: string }, Airport>
`
const DISPLAY_IMPORT = `import type { ToolDisplay } from "@b4run/sdk"\n\n`
const FILE_TOOL = `${DISPLAY_IMPORT}interface Plan {
  readonly aircraft: string
  readonly from: string
  readonly to: string
}

/** Record a flight plan. */
export default async (_plan: Plan) => ({ recorded: true })

export const display = {
  icon: "write",
  running: ({ aircraft, from, to }) => \`File \${aircraft} from \${from} to \${to}\`,
  done: ({ aircraft, from, to }) => \`Recorded \${aircraft} from \${from} to \${to}\`,
} satisfies ToolDisplay<Plan>
`
const agentFile = (tools = "") => `import { agent } from "@b4run/sdk"

export default agent({
  model: "gpt-5.4-mini",${tools}
  systemPrompt: "You plan VFR flights.",
})
`
const APP: Readonly<Record<string, string>> = {
  "package.json": JSON.stringify({ private: true, type: "module" }),
  "b4.config.ts": "export default {}\n",
  // The same route twice: once with the tool's display, once without.
  "src/app/unlabelled/index.ts": agentFile(),
  "src/app/unlabelled/tools/lookupAirport.ts": LOOKUP_TOOL,
  "src/app/planner/index.ts": agentFile(
    `\n  tools: { approve: [{ tool: "fileFlightPlan", allowAlways: false }] },`,
  ),
  "src/app/planner/tools/lookupAirport.ts": DISPLAY_IMPORT + LOOKUP_TOOL + LOOKUP_DISPLAY,
  "src/app/planner/tools/fileFlightPlan.ts": FILE_TOOL,
}

/** One server process: it serves the app until it is killed. */
const SERVER = `import { startRuntimeServer } from "@b4run/cli/runtime"
const { url } = await startRuntimeServer({ appRoot: process.argv[2], port: 0 })
console.log("LISTENING " + url)
`

interface Event {
  readonly type: string
  readonly name?: string
  readonly timestamp?: number
  readonly delta?: string
  readonly value?: { readonly status?: string; readonly label?: string }
  readonly outcome?: {
    readonly type: string
    readonly interrupts?: readonly { readonly id: string }[]
  }
}
interface Step {
  readonly kind: string
  readonly name: string
  readonly label?: string
  readonly status: string
  readonly args: string
  readonly steps?: readonly Step[]
}
interface Turns {
  readonly turns: readonly {
    readonly status: string
    readonly startedAt: number
    readonly endedAt?: number
    readonly text: string
    readonly steps: readonly Step[]
  }[]
}

let serverProcess: ChildProcess | undefined
async function stopServer() {
  const running = serverProcess
  serverProcess = undefined
  if (!running || running.exitCode !== null || running.signalCode !== null) return
  const exited = once(running, "exit")
  running.kill("SIGKILL")
  await exited
}

const folder = realpathSync(mkdtempSync(join(tmpdir(), "b4-blog-capture-")))
try {
  writeFileSync(join(folder, "package.json"), JSON.stringify({ private: true, type: "module" }))
  execFileSync(
    "npm",
    [
      "install",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
      "--save-exact",
      `--before=${DEPENDENCIES_AS_OF}`,
      ...PACKAGES.map((name) => `${name}@${VERSION}`),
      // @b4run/testing imports it.
      "vitest",
    ],
    { cwd: folder, stdio: "inherit" },
  )
  const { resolve } = createRequire(join(folder, "package.json"))
  const load = (specifier: string) => import(pathToFileURL(resolve(specifier)).href)
  const versionOf = (name: string): string =>
    JSON.parse(readFileSync(join(folder, "node_modules", name, "package.json"), "utf8")).version
  const packages = Object.fromEntries(
    [...PACKAGES, "@langchain/langgraph"].map((name) => [name, versionOf(name)]),
  )
  for (const name of PACKAGES) {
    if (packages[name] !== VERSION) throw new Error(`Installed ${name}@${packages[name]}`)
  }

  const appRoot = join(folder, "app")
  for (const [path, source] of Object.entries(APP)) {
    mkdirSync(dirname(join(appRoot, path)), { recursive: true })
    writeFileSync(join(appRoot, path), source)
  }

  const { createAimock, script } = await load("@b4run/testing")
  const { runTypegen } = await load("@b4run/cli/runtime")
  const { discoverRoutes } = await load("@b4run/core/node")
  const view = await load("@b4run/ag-ui/view")

  const lookups = (user: string) =>
    script()
      .user(user)
      .callsTool("lookupAirport", { id: PLANE.from })
      .callsTool("lookupAirport", { id: PLANE.to })
  const model = await createAimock({
    fixtures: [
      ...lookups(LOOK_UP).replies("Both airports are on file.").build(),
      ...lookups(PLAN)
        .callsTool("fileFlightPlan", PLANE)
        .replies("The flight plan is recorded.")
        .build(),
    ],
  })
  // Always the mock, whatever this shell has set.
  process.env.OPENAI_BASE_URL = model.baseUrl
  process.env.OPENAI_API_KEY = "scripted"
  await runTypegen({ appRoot, manifest: await discoverRoutes({ appRoot }) })
  writeFileSync(join(folder, "server.mjs"), SERVER)
  /** Starts the app in a process of its own, and answers with that process and its address. */
  const startServer = async () => {
    const child = spawn(process.execPath, [join(folder, "server.mjs"), appRoot], {
      stdio: ["ignore", "pipe", "inherit"],
    })
    serverProcess = child
    for await (const line of createInterface({ input: child.stdout })) {
      if (line.startsWith("LISTENING ")) {
        // Keep reading, so the server never waits on a full pipe.
        child.stdout.resume()
        return { pid: child.pid, url: line.slice("LISTENING ".length) }
      }
    }
    throw new Error("The server stopped before it was listening")
  }
  let server = await startServer()

  /** One AG-UI run, as a browser client sends it: every event it answers with. */
  const run = async (route: string, threadId: string, content: string, extra = {}) => {
    const response = await fetch(`${server.url}/agui/${encodeURIComponent(`${route}#agent`)}`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "text/event-stream" },
      body: JSON.stringify({
        threadId,
        runId: randomUUID(),
        state: {},
        messages: [{ id: "user-1", role: "user", content }],
        tools: [],
        context: [],
        forwardedProps: {},
        ...extra,
      }),
    })
    const body = await response.text()
    if (!response.ok) throw new Error(`${response.status} ${body}`)
    return body
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => JSON.parse(line.slice(5)) as Event)
  }
  const replayOf = async (threadId: string) => {
    const response = await fetch(`${server.url}/threads/${threadId}/events`)
    if (!response.ok) throw new Error(`${response.status} ${await response.text()}`)
    return (await response.json()) as { readonly events: readonly Event[]; warnings: string[] }
  }
  const fold = (events: readonly Event[], from: Turns = view.EMPTY_TURNS, options = {}): Turns =>
    events.reduce((turns, event) => view.reduceTurns(turns, event, options), from)

  /** A step as the activity kit words it, with its arguments as the kit lists them. */
  const stepOf = (step: Step) => ({
    tool: step.name,
    status: step.status,
    row: view.stepLabel(step) as string,
    fields: view.stepDetailView(step.args).input?.fields ?? [],
  })
  /** What the kit shows for a thread: merged steps, any approval card, and the reply. */
  const chatOf = (turns: Turns) => {
    const turn = turns.turns.at(-1)
    const [pending] = view.pendingApprovals(turns)
    return {
      items: (view.groupSteps(turn?.steps ?? []) as readonly Step[]).map((item) =>
        item.kind === "group"
          ? { row: item.label, status: "done", steps: (item.steps ?? []).map(stepOf) }
          : { ...stepOf(item), steps: [] },
      ),
      ...(pending
        ? {
            approval: {
              title: `${pending.agent} wants to ${pending.label}`,
              rows: view.approvalArgsRows(pending.approval.detail),
              offersAlways: pending.approval.offersAlways,
            },
          }
        : {}),
      reply: turn?.text ?? "",
    }
  }

  // Figure 1: the same two calls, on the route without `display` and the one with it.
  const labels = {
    withoutDisplay: chatOf(fold(await run("/unlabelled", randomUUID(), LOOK_UP))).items,
    withDisplay: chatOf(fold(await run("/planner", randomUUID(), LOOK_UP))).items,
  }

  // Figure 2: a run parks on an approval, and only the server keeps it.
  const threadId = randomUUID()
  const live = await run("/planner", threadId, PLAN)
  const replay = await replayOf(threadId)
  // The first server process is killed, so the second has only the files on disk.
  const firstPid = server.pid
  await stopServer()
  server = await startServer()
  const serverPids = [firstPid, server.pid]
  const replayAfterRestart = await replayOf(threadId)
  // The answer uses the approval as it came back, not as the first page saw it.
  const interrupt = replayAfterRestart.events.at(-1)?.outcome?.interrupts?.[0]
  if (!interrupt) throw new Error("The replayed thread has no parked approval")
  await delay(DECIDING_MS)
  const resumed = await run("/planner", threadId, PLAN, {
    resume: [{ interruptId: interrupt.id, status: "resolved", payload: "once" }],
  })
  const settled = await replayOf(threadId)
  // A replayed event carries its own time, which is the clock the kit's chat uses.
  const settledTurn = settled.events.reduce<Turns>(
    (turns, event) => view.reduceTurns(turns, event, { now: () => event.timestamp }),
    view.EMPTY_TURNS,
  ).turns[0]
  await stopServer()
  await model.close()

  const firstRunning = live.findIndex(({ value }) => value?.status === "running") + 1
  const secondDone = live.map(({ value }) => value?.status).lastIndexOf("completed") + 1
  if (firstRunning === 0 || secondDone <= firstRunning) throw new Error("Unexpected live run")
  const restored = fold(replayAfterRestart.events)
  /** Each moment: the events that reached the page in it, and the chat after them. */
  const moments = [
    {
      id: "looking",
      events: live.slice(0, firstRunning),
      turns: fold(live.slice(0, firstRunning)),
    },
    {
      id: "looked",
      events: live.slice(firstRunning, secondDone),
      turns: fold(live.slice(0, secondDone)),
    },
    { id: "asking", events: live.slice(secondDone), turns: fold(live) },
    { id: "reloaded", events: [], turns: view.EMPTY_TURNS as Turns },
    { id: "restored", events: replayAfterRestart.events, turns: restored },
    { id: "allowed", events: resumed, turns: fold(resumed, restored, { resuming: true }) },
  ].map(({ id, events, turns }) => ({ id, events, chat: chatOf(turns) }))

  writeFileSync(
    CAPTURE,
    JSON.stringify({
      packages,
      app: APP,
      prompts: { lookUp: LOOK_UP, plan: PLAN },
      labels,
      reload: {
        serverPids,
        moments,
        replay,
        replayAfterRestart,
        settled: {
          ...settled,
          chat: chatOf(fold(settled.events)),
          decidingMs: DECIDING_MS,
          startedAt: settledTurn?.startedAt,
          endedAt: settledTurn?.endedAt,
          summary: view.summaryLine(settledTurn, Date.now()),
        },
      },
    }),
  )
  // The events a chat's words come from: how the run starts and ends, each step's
  // label, and the reply. The rest of the recording stays in capture.json.
  const shown = moments.map(({ id, events, chat }) => ({
    id,
    received: events.length,
    events: events
      .filter(({ type }) => /^(RUN_\w+|CUSTOM|TEXT_MESSAGE_CONTENT)$/.test(type))
      .map(({ type, name, value, delta, outcome }) => ({
        type,
        detail: [name, value?.status, value?.label, delta, outcome?.type].filter(
          (part) => part !== undefined,
        ),
      })),
    chat,
  }))
  writeFileSync(MOMENTS, JSON.stringify({ prompt: PLAN, labels, moments: shown }))
  execFileSync(
    "pnpm",
    [
      "exec",
      "biome",
      "format",
      "--write",
      "--config-path",
      "packages/config-biome/biome.json",
      CAPTURE,
      MOMENTS,
    ],
    { cwd: REPO_ROOT, stdio: "inherit" },
  )
} finally {
  await stopServer()
  rmSync(folder, { recursive: true, force: true })
}
