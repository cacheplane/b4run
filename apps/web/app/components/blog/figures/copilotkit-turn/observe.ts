import { execFileSync } from "node:child_process"
import { randomUUID } from "node:crypto"
import { mkdirSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { runTypegen, startRuntimeServer } from "@b4run/cli/runtime"
import { discoverRoutes } from "@b4run/core/node"
import type * as Testing from "@b4run/testing"

/*
 * The post's agent, and one scripted turn of it as its server streams it.
 * capture.mts records this and scenario.test.ts runs it again, both with this
 * workspace's packages.
 */

const INDEX = `import { agent } from "@b4run/sdk"

export default agent({
  model: "gpt-5.4-mini",
  reasoning: { openai: { effort: "low", summary: "auto" } },
  systemPrompt: "You help a cyclist plan day trips. Check before you answer.",
})
`

/** A tool that answers from a fixed table, with a sentence for the person watching. */
const tool = (about: string, input: string, output: string, result: string, labels: string) =>
  `import type { ToolDisplay } from "@b4run/sdk"

interface Input ${input}
interface Output ${output}

/** ${about} */
export default async (_input: Input): Promise<Output> => (${result})

export const display = ${labels} satisfies ToolDisplay<Input, Output>
`

const APP: Readonly<Record<string, string>> = {
  "package.json": JSON.stringify({ private: true, type: "module" }),
  "b4.config.ts": "export default {}\n",
  "src/app/trips/index.ts": INDEX,
  "src/app/trips/tools/findRoute.ts": tool(
    "Find a cycling route between two places.",
    "{ readonly from: string; readonly to: string }",
    "{ readonly miles: number }",
    "{ miles: 24 }",
    `{
  icon: "search",
  running: ({ to }) => \`Finding a route to \${to}\`,
  done: ({ to }, { miles }) => \`Found a \${miles} mile route to \${to}\`,
}`,
  ),
  "src/app/trips/tools/getForecast.ts": tool(
    "Get the forecast for a place and day.",
    "{ readonly place: string; readonly day: string }",
    "{ readonly windMph: number; readonly rain: boolean }",
    "{ windMph: 11, rain: false }",
    `{
  icon: "web",
  running: ({ day }) => \`Checking the forecast for \${day}\`,
  done: ({ day }, { windMph, rain }) =>
    \`Checked the forecast for \${day}: \${rain ? "rain" : "dry"}, \${windMph} mph wind\`,
}`,
  ),
  "src/app/trips/tools/checkClosures.ts": tool(
    "Check a route for closures.",
    "{ readonly to: string }",
    "{ readonly closed: readonly string[] }",
    `{ closed: ["the river path"] }`,
    `{
  icon: "search",
  running: () => "Checking for closures",
  done: (_input, { closed }) => \`Found \${closed.length} closure: \${closed.join(", ")}\`,
}`,
  ),
  "src/app/trips/tools/findTrain.ts": tool(
    "Find the last train back.",
    "{ readonly from: string; readonly day: string }",
    "{ readonly leaves: string }",
    `{ leaves: "18:40" }`,
    `{
  icon: "search",
  running: () => "Looking for the last train back",
  done: (_input, { leaves }) => \`Found the last train back at \${leaves}\`,
}`,
  ),
}

export const QUESTION = "Can I cycle to the lighthouse on Saturday?"
const REASONING = "Check the route, the weather, closures and a way back."
const ANSWER =
  "Yes. It's 24 miles and dry. The river path is closed, so take the road, and catch the 18:40 train back."

export interface RecordedEvent {
  readonly type: string
  readonly [field: string]: unknown
}

/** Every AG-UI event the server answers the question with. */
export async function observeRun(
  { createAimock, script }: Pick<typeof Testing, "createAimock" | "script">,
  appRoot: string,
): Promise<readonly RecordedEvent[]> {
  for (const [path, source] of Object.entries(APP)) {
    mkdirSync(dirname(join(appRoot, path)), { recursive: true })
    writeFileSync(join(appRoot, path), source)
  }
  const fixtures = script()
    .user(QUESTION)
    .callsTool("findRoute", { from: "town", to: "the lighthouse" })
    .callsTool("getForecast", { place: "the lighthouse", day: "Saturday" })
    .callsTool("checkClosures", { to: "the lighthouse" })
    .callsTool("findTrain", { from: "the lighthouse", day: "Saturday" })
    .replies(ANSWER)
    .build()
    // script() has no word for reasoning; the mock takes it beside the answer.
    .map((fixture, index) =>
      index === 0
        ? { ...fixture, response: { ...fixture.response, reasoning: REASONING } }
        : fixture,
    )
  const model = await createAimock({ fixtures })
  // Always the mock, whatever this shell has set.
  const { OPENAI_BASE_URL, OPENAI_API_KEY } = process.env
  process.env.OPENAI_BASE_URL = model.baseUrl
  process.env.OPENAI_API_KEY = "scripted"
  let server: Awaited<ReturnType<typeof startRuntimeServer>> | undefined
  try {
    await runTypegen({ appRoot, manifest: await discoverRoutes({ appRoot }) })
    server = await startRuntimeServer({ appRoot, port: 0 })
    const response = await fetch(`${server.url}/agui/${encodeURIComponent("/trips#agent")}`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "text/event-stream" },
      body: JSON.stringify({
        threadId: randomUUID(),
        runId: randomUUID(),
        state: {},
        messages: [{ id: "user-1", role: "user", content: QUESTION }],
        tools: [],
        context: [],
        forwardedProps: {},
      }),
    })
    const body = await response.text()
    if (!response.ok) throw new Error(`${response.status} ${body}`)
    return (
      body
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => JSON.parse(line.slice(5)) as RecordedEvent)
        // The end of a run repeats its whole state, which no chat here reads.
        .map(({ result: _state, ...event }) => event as RecordedEvent)
    )
  } finally {
    await server?.close()
    await model.close()
    if (OPENAI_BASE_URL === undefined) delete process.env.OPENAI_BASE_URL
    else process.env.OPENAI_BASE_URL = OPENAI_BASE_URL
    if (OPENAI_API_KEY === undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY = OPENAI_API_KEY
  }
}

/** Two runs of the same script differ only in their ids and their clock. */
export const withoutIdsAndTimes = (events: readonly RecordedEvent[]): unknown =>
  JSON.parse(
    JSON.stringify(events)
      .replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, "id")
      .replace(/"(startedAt|settledAt)":\d+/g, '"$1":0'),
  )

interface Outline {
  readonly role: string
  /** The tools this message calls. */
  readonly calls: readonly string[]
}
/** One row of CopilotKit's message list, as its text. */
export interface DrawnRow {
  readonly kind: string
  readonly text: string
  readonly cards?: readonly string[]
  readonly block?: {
    readonly summary: string
    readonly meta: string
    readonly steps: readonly string[]
  }
  readonly copyButton?: boolean
}
export interface Drawn {
  readonly copilotkit: string
  readonly messages: readonly Outline[]
  readonly merged: readonly Outline[]
  readonly chats: Readonly<Record<string, readonly DrawnRow[]>>
}

/** What <CopilotChat> draws for these events, from the packages in `folder` if one is given. */
export function drawChats(events: readonly RecordedEvent[], folder?: string): Drawn {
  const script = fileURLToPath(new URL("./render-chat.mts", import.meta.url))
  const output = execFileSync(process.execPath, [script, ...(folder ? [folder] : [])], {
    input: JSON.stringify({ question: QUESTION, events }),
    encoding: "utf8",
    // React's act() needs a development build. tsx and Vitest options stay behind.
    env: { ...process.env, NODE_ENV: "test", NODE_OPTIONS: "" },
    stdio: ["pipe", "pipe", "ignore"],
  })
  return JSON.parse(output) as Drawn
}
