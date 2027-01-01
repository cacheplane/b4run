/**
 * A tool call whose input fails the tool's schema never starts the tool. Every
 * client must still see the call finish, as a failure, with the message the
 * model read: on the live AG-UI stream, in the history a reconnecting client
 * reads, and on the Agent Protocol stream.
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { nativeThreadUUID } from "@b4run/ag-ui/view"
import { discoverRoutes } from "@b4run/core/node"
import { MemorySaver } from "@langchain/langgraph"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createAimock } from "../../testing/dist/aimock-runner.js"
import { script } from "../../testing/dist/fixture-builder.js"
import { createRuntimeFetchHandler } from "../src/lib/dev/runtime-fetch-handler.ts"
import { runTypegen } from "../src/lib/typegen/run-typegen.ts"
import { memoryThreadsStore } from "./helpers/fetch-entry-fixture.ts"
import { createStandaloneNativeHandler } from "./helpers/standalone-native.ts"

const ROUTE = "/hello#agent"
const PROMPT = "Greet Ada"
const FILES = {
  "b4.config.ts": "export default {}\n",
  "package.json": '{ "name": "rejected-call-fixture", "type": "module" }\n',
  "src/app/hello/index.ts": `import { agent } from "@b4run/sdk"
export default agent({ model: "gpt-5.4-mini", systemPrompt: "Greet people." })
`,
  "src/app/hello/tools/greet.ts": `/** Greet someone. */
export default async (input: { fullName: string }) => "Hello, " + input.fullName
`,
}

type Event = Record<string, unknown> & { readonly type: string }

const cleanup: Array<() => Promise<unknown> | unknown> = []
let mock: Awaited<ReturnType<typeof createAimock>>

beforeEach(async () => {
  mock = await createAimock({
    fixtures: script().user(PROMPT).callsTool("greet", { name: "Ada" }).replies("Sorry.").build(),
  })
  cleanup.push(() => mock.close())
  vi.stubEnv("OPENAI_BASE_URL", mock.baseUrl)
  vi.stubEnv("OPENAI_API_KEY", "test-not-used")
})
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close()
  vi.unstubAllEnvs()
})

async function start(boot: typeof createRuntimeFetchHandler) {
  const appRoot = await mkdtemp(join(tmpdir(), "b4-rejected-call-"))
  cleanup.push(() => rm(appRoot, { force: true, maxRetries: 5, recursive: true }))
  for (const [name, text] of Object.entries(FILES)) {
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

const post = (path: string, body: unknown) =>
  new Request(`http://localhost${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })

/** The tool message the model was sent after the rejected call. */
function modelRead(): string {
  const body = mock.getRequests()[1]?.body as {
    messages: { role: string; content: string }[]
  }
  const text = body.messages.find(({ role }) => role === "tool")?.content ?? ""
  expect(text).toContain("Received tool input did not match expected schema")
  return text
}

it.each([
  ["the runtime server", createRuntimeFetchHandler],
  ["a standalone AG-UI host", createStandaloneNativeHandler],
] as const)(
  "finishes the call as failed over AG-UI, live and on reconnect: %s",
  async (_, boot) => {
    const handler = await start(boot)
    const threadId = crypto.randomUUID()
    const response = await handler.fetch(
      post(`/agui/${encodeURIComponent(ROUTE)}`, {
        threadId,
        runId: crypto.randomUUID(),
        messages: [{ id: "m1", role: "user", content: PROMPT }],
        tools: [],
        state: {},
        context: [],
        forwardedProps: {},
      }),
    )
    const live = (await response.text())
      .split("\n")
      .filter((line) => line.startsWith("data: "))
      .map((line) => JSON.parse(line.slice(6)) as Event)
    const snapshot = await handler.fetch(
      new Request(`http://localhost/threads/${await nativeThreadUUID(threadId)}`, {
        headers: {
          "B4-Native-Thread-Id": encodeURIComponent(threadId),
          "B4-Native-Agent-Id": encodeURIComponent(ROUTE),
        },
      }),
    )
    const restored = (await snapshot.json()) as { values: { agui: { events: Event[] } } }
    const content = modelRead()

    for (const events of [live, restored.values.agui.events]) {
      const call = events.find(({ type }) => type === "TOOL_CALL_START")
      const results = events.filter(({ type }) => type === "TOOL_CALL_RESULT")
      expect(results).toHaveLength(1)
      expect(results[0]).toMatchObject({
        toolCallId: call?.toolCallId,
        content,
        error: content,
        metadata: { "b4.step": { status: "failed", error: { message: content } } },
      })
    }
  },
  60_000,
)

it("carries the same tool message on the Agent Protocol stream and in the thread", async () => {
  const handler = await start(createRuntimeFetchHandler)
  const thread_id = crypto.randomUUID()
  const response = await handler.fetch(
    post("/runs/stream", {
      thread_id,
      agent_id: ROUTE,
      input: { messages: [{ role: "user", content: PROMPT }] },
      if_not_exists: "create",
      stream_mode: ["messages", "custom", "values"],
    }),
  )
  const wire = await response.text()
  const frames = wire.split("\n\n").flatMap((frame) => {
    const data = frame.split("\n").find((line) => line.startsWith("data: "))
    return data ? [JSON.parse(data.slice(6)) as Record<string, unknown>] : []
  })
  const content = modelRead()

  expect(frames.filter(({ name }) => name === "tool_result")).toEqual([
    expect.objectContaining({
      payload: expect.objectContaining({ name: "greet", output: content }),
    }),
  ])
  const thread = await handler.fetch(new Request(`http://localhost/threads/${thread_id}`))
  const text = await thread.text()
  expect(text).toContain(JSON.stringify(content))
}, 60_000)
