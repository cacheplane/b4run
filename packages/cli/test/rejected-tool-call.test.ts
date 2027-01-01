/**
 * A tool call whose input fails the tool's schema never starts the tool. Every
 * client must still see the call finish, as a failure, with the message the
 * model read: on the live AG-UI stream, in the history a reconnecting client
 * reads, and on the Agent Protocol stream. A tool that throws reads the same
 * way, and neither depends on what the other calls of the step are doing.
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { nativeThreadUUID } from "@b4run/ag-ui/view"
import { discoverRoutes } from "@b4run/core/node"
import { MemorySaver } from "@langchain/langgraph"
import { afterEach, expect, it, vi } from "vitest"
import { createAimock } from "../../testing/dist/aimock-runner.js"
import { createRuntimeFetchHandler } from "../src/lib/dev/runtime-fetch-handler.ts"
import { runTypegen } from "../src/lib/typegen/run-typegen.ts"
import { memoryThreadsStore } from "./helpers/fetch-entry-fixture.ts"
import { createStandaloneNativeHandler } from "./helpers/standalone-native.ts"

const ROUTE = "/hello#agent"
const FILES = {
  "b4.config.ts": 'export default { server: { agui: { clientTools: ["/hello"] } } }\n',
  "package.json": '{ "name": "rejected-call-fixture", "type": "module" }\n',
  "src/app/hello/index.ts": `import { agent } from "@b4run/sdk"
export default agent({
  model: "gpt-5.4-mini",
  systemPrompt: "Greet people.",
  tools: { approve: ["deploy"] },
})
`,
  "src/app/hello/tools/greet.ts": `/** Greet someone. */
export default async (input: { fullName: string }) => "Hello, " + input.fullName
`,
  "src/app/hello/tools/explode.ts": `/** Fail. */
export default async (input: { reason: string }): Promise<string> => {
  throw new Error("exploded: " + input.reason)
}
`,
  // Settles after the approval prompt of a call in the same step.
  "src/app/hello/tools/wave.ts": `/** Wave, slowly. */
export default async (input: { to: string }) => {
  await new Promise((resolve) => setTimeout(resolve, 200))
  return "Waved at " + input.to
}
`,
  "src/app/hello/tools/deploy.ts": `/** Deploy. */
export default async (input: { env: string }) => "Deployed to " + input.env
`,
}
const CHILD_FILES = {
  "src/app/hello/subagents/scout/index.ts": `import { agent } from "@b4run/sdk"
export default agent({ description: "Scout.", model: "gpt-5.4-mini", systemPrompt: "Scout." })
`,
  "src/app/hello/subagents/scout/tools/greet.ts": FILES["src/app/hello/tools/greet.ts"],
}
const REJECTED = { id: "call_greet", name: "greet", arguments: { name: "Ada" } }
const THROWN = { id: "call_explode", name: "explode", arguments: { reason: "boom" } }
const SLOW = { id: "call_wave", name: "wave", arguments: { to: "Ada" } }
const GATED = { id: "call_deploy", name: "deploy", arguments: { env: "prod" } }

type Event = Record<string, unknown> & { readonly type: string }
type Call = { readonly id: string; readonly name: string; readonly arguments: object }

const cleanup: Array<() => Promise<unknown> | unknown> = []
let mock: Awaited<ReturnType<typeof createAimock>>

afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close()
  vi.unstubAllEnvs()
})

/** A host whose model makes `calls` in one step for "go", then answers. A
 * subagent, when there is one, makes `childCalls` the same way for "scout". */
async function start(
  boot: typeof createRuntimeFetchHandler,
  calls: readonly Call[],
  childCalls?: readonly Call[],
) {
  mock = await createAimock({
    fixtures: [
      ...(childCalls
        ? [
            { match: { userMessage: "scout", hasToolResult: true }, response: { content: "Ok." } },
            { match: { userMessage: "scout" }, response: { toolCalls: [...childCalls] } },
          ]
        : []),
      { match: { userMessage: "go", hasToolResult: true }, response: { content: "Done." } },
      { match: { userMessage: "go" }, response: { toolCalls: [...calls] } },
    ] as never,
  })
  cleanup.push(() => mock.close())
  vi.stubEnv("OPENAI_BASE_URL", mock.baseUrl)
  vi.stubEnv("OPENAI_API_KEY", "test-not-used")
  const appRoot = await mkdtemp(join(tmpdir(), "b4-rejected-call-"))
  cleanup.push(() => rm(appRoot, { force: true, maxRetries: 5, recursive: true }))
  for (const [name, text] of Object.entries({ ...FILES, ...(childCalls ? CHILD_FILES : {}) })) {
    await mkdir(dirname(join(appRoot, name)), { recursive: true })
    await writeFile(join(appRoot, name), text)
  }
  // The input schema the runtime enforces, as `b4 dev` and `b4 build` write it.
  await runTypegen({ appRoot, manifest: await discoverRoutes({ appRoot }) })
  const handler = await boot({
    appRoot,
    checkpointer: new MemorySaver(),
    threadsStore: memoryThreadsStore().store,
  })
  cleanup.push(() => handler.close())
  return handler
}
type Handler = Awaited<ReturnType<typeof start>>

const post = (path: string, body: unknown) =>
  new Request(`http://localhost${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })

/** The tool message the model was sent for one call. */
function modelRead(id: string): string {
  const messages = mock
    .getRequests()
    .flatMap(
      ({ body }) => (body as { messages: { content: string; tool_call_id?: string }[] }).messages,
    )
  return messages.find((message) => message.tool_call_id === id)?.content ?? ""
}

async function turn(handler: Handler, threadId: string, extra: Record<string, unknown> = {}) {
  const response = await handler.fetch(
    post(`/agui/${encodeURIComponent(ROUTE)}`, {
      threadId,
      runId: crypto.randomUUID(),
      messages: [{ id: "m1", role: "user", content: "go" }],
      tools: [],
      state: {},
      context: [],
      forwardedProps: {},
      ...extra,
    }),
  )
  return (await response.text())
    .split("\n")
    .filter((line) => line.startsWith("data: "))
    .map((line) => JSON.parse(line.slice(6)) as Event)
}

async function restore(handler: Handler, threadId: string) {
  const snapshot = await handler.fetch(
    new Request(`http://localhost/threads/${await nativeThreadUUID(threadId)}`, {
      headers: {
        "B4-Native-Thread-Id": encodeURIComponent(threadId),
        "B4-Native-Agent-Id": encodeURIComponent(ROUTE),
      },
    }),
  )
  return ((await snapshot.json()) as { values: { agui: { events: Event[] } } }).values.agui.events
}

const resultsOf = (events: readonly Event[], id: string) =>
  events.filter((event) => event.type === "TOOL_CALL_RESULT" && event.toolCallId === id)
/** The failed steps sent on their own, after or before the result. */
const failedStepsOf = (events: readonly Event[], id: string) =>
  events.filter(
    ({ type, name, value }) =>
      type === "CUSTOM" &&
      name === "b4.step" &&
      (value as { toolCallId?: string; status?: string }).toolCallId === id &&
      (value as { status?: string }).status === "failed",
  )
function expectFailed(events: readonly Event[], id: string, content: string) {
  expect(resultsOf(events, id)).toEqual([
    expect.objectContaining({
      content,
      error: expect.any(String),
      metadata: { "b4.step": expect.objectContaining({ status: "failed" }) },
    }),
  ])
}

const HOSTS = [
  ["the runtime server", createRuntimeFetchHandler],
  ["a standalone AG-UI host", createStandaloneNativeHandler],
] as const

it.each(HOSTS)(
  "finishes the call as failed over AG-UI, live and on reconnect: %s",
  async (_, boot) => {
    const handler = await start(boot, [REJECTED])
    const threadId = crypto.randomUUID()
    const live = await turn(handler, threadId)
    const restored = await restore(handler, threadId)
    const content = modelRead(REJECTED.id)
    expect(content).toContain("Received tool input did not match expected schema")

    for (const events of [live, restored]) {
      expectFailed(events, REJECTED.id, content)
      expect(resultsOf(events, REJECTED.id)[0]).toMatchObject({
        error: content,
        metadata: { "b4.step": { error: { message: content } } },
      })
    }
    const at = live.indexOf(resultsOf(live, REJECTED.id)[0] as Event)
    expect(failedStepsOf(live, REJECTED.id)).toEqual([live[at + 1]])
    expect(live[at + 1]).toMatchObject({
      name: "b4.step",
      value: { v: 1, kind: "server", toolCallId: REJECTED.id, error: { message: content } },
    })
  },
  60_000,
)

it("sends the same events for a tool that throws on both hosts", async () => {
  const sent: unknown[] = []
  for (const [, boot] of HOSTS) {
    const live = await turn(await start(boot, [THROWN]), crypto.randomUUID())
    expectFailed(live, THROWN.id, modelRead(THROWN.id))
    sent.push(
      live
        .filter((event) => event.type.startsWith("TOOL_CALL") || event.type === "CUSTOM")
        .map(({ type, error, value }) => {
          const { status, error: reason } = (value ?? {}) as Record<string, unknown>
          return { type, error, status, reason }
        }),
    )
  }
  expect(sent[0]).toEqual(sent[1])
}, 60_000)

it.each(HOSTS)(
  "finishes a subagent's rejected call as failed, under the subagent: %s",
  async (_, boot) => {
    const task = { id: "call_task", name: "task", arguments: { subagent: "scout", input: "scout" } }
    const handler = await start(boot, [task], [REJECTED])
    const live = await turn(handler, crypto.randomUUID())
    expectFailed(live, REJECTED.id, modelRead(REJECTED.id))
    expect(resultsOf(live, REJECTED.id)[0]).toMatchObject({ subagentRunId: task.id })
    expect(failedStepsOf(live, REJECTED.id)).toEqual([
      expect.objectContaining({ subagentRunId: task.id }),
    ])
  },
  60_000,
)

it.each(HOSTS)(
  "sends the results beside an approval-gated call live: %s",
  async (_, boot) => {
    const handler = await start(boot, [GATED, REJECTED, SLOW])
    const threadId = crypto.randomUUID()
    const first = await turn(handler, threadId)
    const outcome = first.at(-1)?.outcome as { interrupts: { id: string }[] }
    expect(outcome).toMatchObject({ type: "interrupt", interrupts: [{ id: expect.any(String) }] })
    expect(resultsOf(first, GATED.id)).toEqual([])
    expect(resultsOf(first, REJECTED.id)).toHaveLength(1)
    expect(resultsOf(first, SLOW.id)).toEqual([
      expect.objectContaining({ content: JSON.stringify("Waved at Ada") }),
    ])

    const second = await turn(handler, threadId, {
      messages: [],
      resume: outcome.interrupts.map(({ id }) => ({
        interruptId: id,
        status: "resolved",
        payload: "once",
      })),
    })
    expect(second.at(-1)).toMatchObject({ outcome: { type: "success" } })
    expectFailed(first, REJECTED.id, modelRead(REJECTED.id))
    expect(failedStepsOf(first, REJECTED.id)).toHaveLength(1)
    expect(second.filter(({ type }) => type === "TOOL_CALL_RESULT")).toEqual([
      expect.objectContaining({
        toolCallId: GATED.id,
        content: JSON.stringify("Deployed to prod"),
      }),
    ])
  },
  60_000,
)

it.each(HOSTS)(
  "restores a client tool under the name the live stream gave it: %s",
  async (_, boot) => {
    const handler = await start(boot, [{ id: "call_pick", name: "client_pick", arguments: {} }])
    const threadId = crypto.randomUUID()
    const live = await turn(handler, threadId, {
      tools: [{ name: "pick", description: "Pick.", parameters: { type: "object" } }],
    })
    for (const events of [live, await restore(handler, threadId)]) {
      expect(events.filter(({ type }) => type === "TOOL_CALL_START")).toEqual([
        expect.objectContaining({ toolCallId: "call_pick", toolCallName: "pick" }),
      ])
      // The raw final state aside, no event names the tool as the graph does.
      const shown = events.filter(({ type }) => type !== "RUN_FINISHED")
      expect(JSON.stringify(shown)).not.toContain("client_pick")
    }
  },
  60_000,
)

it("marks a rejected and a thrown call failed everywhere after an Agent Protocol Run", async () => {
  const handler = await start(createRuntimeFetchHandler, [REJECTED, THROWN, SLOW])
  const thread_id = crypto.randomUUID()
  const response = await handler.fetch(
    post("/runs/stream", {
      thread_id,
      agent_id: ROUTE,
      input: { messages: [{ role: "user", content: "go" }] },
      if_not_exists: "create",
      stream_mode: ["messages", "custom", "values"],
    }),
  )
  const frames = (await response.text()).split("\n\n").flatMap((frame) => {
    const data = frame.split("\n").find((line) => line.startsWith("data: "))
    return data ? [JSON.parse(data.slice(6)) as Record<string, unknown>] : []
  })
  const rejected = modelRead(REJECTED.id)
  const thrown = modelRead(THROWN.id)
  expect(rejected).toContain("Received tool input did not match expected schema")
  expect(thrown).toContain("exploded: boom")

  const payloads = frames.filter(({ name }) => name === "tool_result").map((f) => f.payload)
  expect(payloads).toHaveLength(3)
  expect(payloads).toEqual(
    expect.arrayContaining([
      { id: REJECTED.id, name: "greet", output: rejected, status: "error" },
      { id: THROWN.id, name: "explode", output: thrown, status: "error" },
      { id: SLOW.id, name: "wave", output: JSON.stringify("Waved at Ada") },
    ]),
  )

  const thread = (await (
    await handler.fetch(new Request(`http://localhost/threads/${thread_id}`))
  ).json()) as {
    messages: { tool_call_id?: string; status?: string }[]
    metadata: { b4: { activity: { id: string; state: string; payload: unknown }[] } }
  }
  const activity = new Map(thread.metadata.b4.activity.map((item) => [item.id, item]))
  for (const [id, message] of [
    [REJECTED.id, rejected],
    [THROWN.id, thrown],
  ] as const)
    expect(activity.get(id)).toMatchObject({
      state: "failed",
      payload: { status: "failed", error: { message } },
    })
  expect(activity.get(SLOW.id)).toMatchObject({ state: "completed" })
  const statuses = new Map(thread.messages.map((m) => [m.tool_call_id, m.status]))
  expect(statuses.get(REJECTED.id)).toBe("error")
  expect(statuses.get(THROWN.id)).toBe("error")
  expect(statuses.get(SLOW.id)).not.toBe("error")

  const restored = await restore(handler, thread_id)
  expectFailed(restored, REJECTED.id, rejected)
  expectFailed(restored, THROWN.id, thrown)
  expect(resultsOf(restored, SLOW.id)[0]).not.toHaveProperty("error")
}, 60_000)
