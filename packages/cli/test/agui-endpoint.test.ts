import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { decode } from "@ag-ui/proto"
import { nativeThreadUUID } from "@b4run/ag-ui/view"
import { createSubagentsMarker } from "@b4run/core"
import {
  convertSubagentTaskToLangChain,
  type SubagentResolver,
  streamAgent,
} from "@b4run/langchain"
import {
  B4_TURN_METADATA_KEY,
  type MiddlewareAfterHook,
  type MiddlewareAfterRun,
  type MiddlewareHandler,
  readPersistedTurnEnd,
} from "@b4run/sdk"
import type { ThreadsStore } from "@b4run/sqlite-storage"
import { dispatchCustomEvent } from "@langchain/core/callbacks/dispatch"
import { AIMessage } from "@langchain/core/messages"
import type { RunnableConfig } from "@langchain/core/runnables"
import {
  Annotation,
  Command,
  END,
  interrupt as langGraphInterrupt,
  MemorySaver,
  START,
  StateGraph,
} from "@langchain/langgraph"
import { type BaseCheckpointSaver, emptyCheckpoint } from "@langchain/langgraph-checkpoint"
import { afterEach, expect, it, vi } from "vitest"
import { createAimock } from "../../testing/dist/aimock-runner.js"
import { script } from "../../testing/dist/fixture-builder.js"
import { handleAgUiRequest } from "../src/lib/dev/agui-handler.js"
import { createLiveTurnHub } from "../src/lib/dev/live-turn-hub.js"
import { createPendingResumeClaims } from "../src/lib/dev/pending-interrupts.js"
import { createRunRegistry } from "../src/lib/dev/run-registry.js"
import { createRuntimeRequestListener } from "../src/lib/dev/runtime-server.js"
import type { streamResolvedRoute } from "../src/lib/runtime/execute-route.js"

const cleanup: Array<() => Promise<void> | void> = []

afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn()
})

async function fixtureApp(overrides: Record<string, string> = {}): Promise<string> {
  const appRoot = await mkdtemp(join(tmpdir(), "b4-agui-"))
  cleanup.push(() => rm(appRoot, { force: true, recursive: true }))
  const files: Record<string, string> = {
    "b4.config.ts": "export default {}\n",
    "package.json": '{ "name": "agui-fixture", "type": "module" }\n',
    "src/app/chat/index.ts":
      'import { agent } from "@b4run/sdk"\nexport default agent({ model: "gpt-5-mini", systemPrompt: "You are helpful." })\n',
    ...overrides,
  }
  for (const [rel, body] of Object.entries(files)) {
    const p = join(appRoot, rel)
    await mkdir(join(p, ".."), { recursive: true })
    await writeFile(p, body, "utf8")
  }
  return appRoot
}

/** Agent route whose `deployProd` tool needs human approval, so the first call
 * to it parks the turn on a real checkpointer-backed HITL interrupt. Same shape
 * the Agent Protocol suite parks with, so both surfaces are proven against the
 * same kind of park rather than a hand-rolled interrupt chunk. */
const PARK_ROUTE = [
  'import { agent } from "@b4run/sdk"',
  "export default agent({",
  '  model: "gpt-5-mini",',
  '  systemPrompt: "You are a test agent. Use the provided tools when asked.",',
  '  tools: { approve: ["deployProd"] },',
  "})",
  "",
].join("\n")

const DEPLOY_TOOL = [
  "/** Deploy to an environment. */",
  "export default async function deployProd(input: { env: string }): Promise<string> {",
  "  return 'deployed to ' + input.env",
  "}",
  "",
].join("\n")

function parseSseEvents(text: string): Record<string, unknown>[] {
  return text.split("\n\n").flatMap((frame) => {
    const data = frame
      .split("\n")
      .find((line) => line.startsWith("data: "))
      ?.slice("data: ".length)
    return data ? [JSON.parse(data) as Record<string, unknown>] : []
  })
}

/**
 * Every frame of the HTTP+protobuf binding: a 4-byte unsigned big-endian
 * length, then exactly that many bytes of one event, frames abutting with no
 * separator. The whole body is read first, so frames split across transport
 * chunks arrive here whole.
 */
function parseProtoFrames(bytes: Uint8Array): Record<string, unknown>[] {
  const events: Record<string, unknown>[] = []
  let offset = 0
  while (offset < bytes.length) {
    if (bytes.length - offset < 4) throw new Error(`truncated length prefix at byte ${offset}`)
    const length = new DataView(bytes.buffer, bytes.byteOffset + offset, 4).getUint32(0, false)
    offset += 4
    if (bytes.length - offset < length) throw new Error(`truncated frame at byte ${offset}`)
    events.push(decode(bytes.subarray(offset, offset + length)) as Record<string, unknown>)
    offset += length
  }
  return events
}

async function postProtoRun(
  port: number,
  body: Record<string, unknown>,
): Promise<{ events: Record<string, unknown>[]; response: Response }> {
  const response = await requestRun(port, body, { accept: "application/vnd.ag-ui.event+proto" })
  const bytes = new Uint8Array(await response.arrayBuffer())
  return { events: parseProtoFrames(bytes), response }
}

async function postRun(
  port: number,
  body: Record<string, unknown>,
  headers: Record<string, string> = {},
): Promise<{ events: Record<string, unknown>[]; response: Response }> {
  const response = await requestRun(port, body, headers)
  return { events: parseSseEvents(await response.text()), response }
}

async function requestRun(
  port: number,
  body: Record<string, unknown>,
  headers: Record<string, string> = {},
  signal?: AbortSignal,
): Promise<Response> {
  const routeKey = encodeURIComponent("/chat#agent")
  return await fetch(`http://127.0.0.1:${port}/agui/${routeKey}`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "text/event-stream", ...headers },
    body: JSON.stringify({ state: {}, tools: [], context: [], forwardedProps: {}, ...body }),
    ...(signal ? { signal } : {}),
  })
}

async function setupServer(
  fixtures: ReturnType<ReturnType<typeof script>["build"]>,
  overrides: Record<string, string> = {},
) {
  const aimock = await createAimock({ fixtures: [] })
  cleanup.push(() => aimock.close())
  const prevBaseUrl = process.env.OPENAI_BASE_URL
  const prevKey = process.env.OPENAI_API_KEY
  process.env.OPENAI_BASE_URL = aimock.baseUrl
  process.env.OPENAI_API_KEY = process.env.OPENAI_API_KEY ?? "test-not-used"
  cleanup.push(() => {
    if (prevBaseUrl === undefined) delete process.env.OPENAI_BASE_URL
    else process.env.OPENAI_BASE_URL = prevBaseUrl
    if (prevKey === undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY = prevKey
  })
  aimock.addFixtures(fixtures)

  const appRoot = await fixtureApp(overrides)
  const { listener, close } = await createRuntimeRequestListener({ appRoot })
  cleanup.push(() => close())

  const server: Server = createServer(listener)
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  cleanup.push(() => new Promise<void>((resolve) => server.close(() => resolve())))
  const { port } = server.address() as AddressInfo
  return { port }
}

interface ControlledServerOptions {
  readonly middleware?: MiddlewareHandler
  readonly middlewareAfter?: MiddlewareAfterHook
  readonly checkpointer?: BaseCheckpointSaver
  readonly streamRoute: typeof streamResolvedRoute
  readonly shutdownSignal?: AbortSignal
  readonly liveTurnHub?: ReturnType<typeof createLiveTurnHub>
  readonly runRegistry?: ReturnType<typeof createRunRegistry>
}

async function setupControlledServer(controlled: ControlledServerOptions): Promise<{
  readonly status: (id: string) => string | undefined
  readonly port: number
}> {
  const appRoot = await fixtureApp()
  const entries = ["chat", "prior", "other"].map((name) => ({
    assistantId: `/${name}#agent`,
    mode: "agent" as const,
    routeFile: join(appRoot, `src/app/${name}/index.ts`),
    routeId: `/${name}`,
    routePath: `src/app/${name}/index.ts`,
  }))
  const threads = new Map<string, { metadata: Record<string, unknown>; status: string }>()
  const resumeClaims = createPendingResumeClaims()
  const runRegistry = controlled.runRegistry ?? createRunRegistry()
  const server: Server = createServer((request, response) => {
    const requestOptions = {
      appRoot,
      checkpointer:
        controlled.checkpointer ??
        ({ getTuple: async () => undefined } as unknown as BaseCheckpointSaver),
      liveTurnHub: controlled.liveTurnHub ?? createLiveTurnHub(),
      middleware: controlled.middleware,
      ...(controlled.middlewareAfter
        ? { middlewareAfterFor: () => controlled.middlewareAfter }
        : {}),
      registry: {
        appRoot,
        entries,
        lookup: () => entries[0] ?? null,
      },
      resumeClaims,
      runRegistry,
      request,
      response,
      routeKey: "/chat#agent",
      signal: controlled.shutdownSignal ?? new AbortController().signal,
      streamRoute: controlled.streamRoute,
      threadAccess: undefined,
      threadsStore: {
        createThread: async ({ thread_id }: { thread_id?: string }) => {
          const threadId = thread_id ?? "generated"
          const now = new Date().toISOString()
          threads.set(threadId, { metadata: {}, status: "idle" })
          return {
            thread_id: threadId,
            created_at: now,
            updated_at: now,
            metadata: {},
            status: "idle" as const,
          }
        },
        getThread: async (threadId: string) => {
          const thread = threads.get(threadId)
          if (!thread) return undefined
          const now = new Date().toISOString()
          return {
            thread_id: threadId,
            created_at: now,
            updated_at: now,
            metadata: thread.metadata,
            status: thread.status as "idle" | "busy" | "interrupted",
          }
        },
        updateMetadata: async (threadId: string, patch: Record<string, unknown>) => {
          const thread = threads.get(threadId)
          if (thread) thread.metadata = { ...thread.metadata, ...patch }
        },
        updateStatus: async (threadId: string, status: string) => {
          const thread = threads.get(threadId)
          if (thread) thread.status = status
        },
      } as unknown as ThreadsStore,
    }
    void handleAgUiRequest(requestOptions).catch((error) => {
      response.statusCode = 500
      response.end(String(error))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  cleanup.push(() => new Promise<void>((resolve) => server.close(() => resolve())))
  return {
    status: (id) => threads.get(id)?.status,
    port: (server.address() as AddressInfo).port,
  }
}

async function parallelSubagentTask(firstInterruptObserved: Promise<void>) {
  const contribution = await createSubagentsMarker().load("/fixture", {
    subagentRegistry: [
      {
        description: "Fixture child.",
        name: "researcher",
        routeId: "/fixture/subagents/researcher",
        rule: { action: "allow" },
        source: "convention",
      },
    ],
  } as never)
  const placeholder = contribution.tools?.find(({ name }) => name === "task")
  if (!placeholder) throw new Error("Expected task placeholder")

  const ChildState = Annotation.Root({ messages: Annotation<unknown[]>() })
  const child = new StateGraph(ChildState)
    .addNode("approval", async (state, config) => {
      const input = String((state.messages[0] as { content?: unknown } | undefined)?.content)
      if (input === "B") {
        await firstInterruptObserved
        await dispatchCustomEvent(
          "b4.capability",
          { event: "native.progress", data: { input } },
          config,
        )
      }
      const decision = langGraphInterrupt({
        interruptId: `perm-child-${input}`,
        type: "permission-request",
        kind: "tool",
        detail: { suggestedPattern: input, toolName: "fixture" },
      })
      return { messages: [new AIMessage(`child:${input}:${decision}`)] }
    })
    .addEdge(START, "approval")
    .addEdge("approval", END)
    .compile()
  const resolver: SubagentResolver = async () => ({
    ok: true,
    child: {
      graph: child,
      routeId: "/parent/subagents/researcher",
      routeKey: "/parent/subagents/researcher#agent",
    },
  })
  return convertSubagentTaskToLangChain(placeholder, resolver)
}

function parallelSubagentRoot(
  task: Awaited<ReturnType<typeof parallelSubagentTask>>,
  checkpointer: MemorySaver,
) {
  const RootState = Annotation.Root({
    results: Annotation<string[]>({
      reducer: (left, right) => [...left, ...right],
      default: () => [],
    }),
  })
  const dispatch =
    (callId: string, input: string) => async (_state: unknown, config: RunnableConfig) => ({
      // The task tool returns a ToolMessage; the channel keeps its text.
      results: [
        String(
          (
            (await task.func({ input, subagent: "researcher" }, undefined, {
              ...config,
              toolCall: { id: callId },
            } as RunnableConfig)) as { content: unknown }
          ).content,
        ),
      ],
    })
  return new StateGraph(RootState)
    .addNode("first", dispatch("parallel-a", "A"))
    .addNode("second", dispatch("parallel-b", "B"))
    .addEdge(START, "first")
    .addEdge(START, "second")
    .addEdge("first", END)
    .addEdge("second", END)
    .compile({ checkpointer })
}

it("streams the canonical AG-UI lifecycle and successful result", async () => {
  const { port } = await setupServer(script().user("hello").replies("Hi there!").build())
  const { events, response } = await postRun(port, {
    threadId: "th1",
    runId: "rn1",
    messages: [{ id: "1", role: "user", content: "hello" }],
  })

  expect(response.status).toBe(200)
  expect(events.map((event) => event.type)).toEqual([
    "RUN_STARTED",
    "TEXT_MESSAGE_START",
    "TEXT_MESSAGE_CONTENT",
    "TEXT_MESSAGE_END",
    "RUN_FINISHED",
  ])
  expect(events[2]).toMatchObject({ delta: "Hi there!" })
  expect(events.at(-1)).toMatchObject({
    outcome: { type: "success" },
    result: expect.anything(),
    runId: "rn1",
    threadId: "th1",
  })
  expect(events.map((event) => event.type)).not.toContain("STATE_SNAPSHOT")
  expect(events.map((event) => event.type)).not.toContain("CUSTOM")
}, 60_000)

it("serves the HTTP+protobuf binding when Accept asks for it, with the same events", async () => {
  // aimock fixtures are matched, not consumed: one script serves both threads.
  const { port } = await setupServer(script().user("hello").replies("Hi there!").build())
  const sse = await postRun(port, {
    threadId: "th-sse",
    runId: "rn-sse",
    messages: [{ id: "1", role: "user", content: "hello" }],
  })
  const binary = await postProtoRun(port, {
    threadId: "th-proto",
    runId: "rn-proto",
    messages: [{ id: "1", role: "user", content: "hello" }],
  })

  expect(sse.response.headers.get("content-type")).toBe("text/event-stream")
  expect(binary.response.status).toBe(200)
  expect(binary.response.headers.get("content-type")).toBe("application/vnd.ag-ui.event+proto")
  expect(binary.response.headers.get("cache-control")).toBe("no-cache")
  // Negotiated from `accept`: both bindings say so to caches.
  expect(binary.response.headers.get("vary")).toBe("accept")
  expect(sse.response.headers.get("vary")).toBe("accept")
  expect(binary.events.map((event) => event.type)).toEqual(sse.events.map((event) => event.type))
  expect(binary.events[2]).toMatchObject({ delta: "Hi there!" })
  expect(binary.events.at(-1)).toMatchObject({
    outcome: { type: "success" },
    runId: "rn-proto",
    threadId: "th-proto",
  })
}, 60_000)

it("answers SSE to a client that does not admit protobuf, whatever else it lists", async () => {
  const { port } = await setupServer(script().user("hello").replies("Hi there!").build())
  const response = await requestRun(
    port,
    { threadId: "th2", runId: "rn2", messages: [{ id: "1", role: "user", content: "hello" }] },
    { accept: "text/event-stream, application/vnd.ag-ui.event+proto;q=0" },
  )
  expect(response.headers.get("content-type")).toBe("text/event-stream")
  expect(parseSseEvents(await response.text()).map((event) => event.type)).toContain("RUN_FINISHED")
}, 60_000)

it("collects and resumes interleaved native parallel subagent interrupts", async () => {
  let markFirstInterruptObserved: (() => void) | undefined
  const firstInterruptObserved = new Promise<void>((resolve) => {
    markFirstInterruptObserved = resolve
  })
  const checkpointer = new MemorySaver()
  const root = parallelSubagentRoot(
    await parallelSubagentTask(firstInterruptObserved),
    checkpointer,
  )
  const entry = {
    invoke: root.invoke.bind(root),
    streamEvents: (input: unknown, config: Record<string, unknown>) =>
      root.streamEvents(input as never, { ...config, version: "v2" }),
  }
  const nativeChunkTypes: string[] = []
  const streamRoute: typeof streamResolvedRoute = async function* (options) {
    const input = options.resume === undefined ? {} : new Command({ resume: options.resume })
    for await (const chunk of streamAgent({
      checkpointer,
      entry,
      input,
      routeParamNames: [],
      signal: options.signal ?? new AbortController().signal,
      ...(options.threadId ? { threadId: options.threadId } : {}),
      tools: [],
    })) {
      nativeChunkTypes.push(chunk.type)
      if (chunk.type === "interrupt") markFirstInterruptObserved?.()
      switch (chunk.type) {
        case "token":
          yield { type: "chunk", data: chunk.data }
          break
        case "tool_call": {
          const data = chunk.data as { id?: string; name: string; input: unknown }
          yield {
            type: "tool_call",
            ...(data.id ? { id: data.id } : {}),
            name: data.name,
            input: data.input,
          }
          break
        }
        case "tool_result": {
          const data = chunk.data as { id?: string; name: string; output: unknown }
          yield {
            type: "tool_result",
            ...(data.id ? { id: data.id } : {}),
            name: data.name,
            output: data.output,
          }
          break
        }
        case "done":
          yield { type: "done", output: chunk.data }
          break
        default:
          yield { type: chunk.type, data: chunk.data }
          break
      }
    }
  }
  const { port } = await setupControlledServer({ checkpointer, streamRoute })

  const first = await postRun(port, {
    threadId: "parallel-subagents",
    runId: "parallel-first",
    messages: [{ id: "1", role: "user", content: "delegate in parallel" }],
  })

  expect(first.response.status).toBe(200)
  const finished = first.events.filter(({ type }) => type === "RUN_FINISHED")
  expect(finished).toHaveLength(1)
  expect(finished[0]).not.toHaveProperty("result")
  const interrupts = (
    finished[0]?.outcome as { interrupts?: Array<{ id: string }>; type?: string } | undefined
  )?.interrupts
  expect(new Set(interrupts?.map(({ id }) => id))).toEqual(
    new Set(["perm-child-A", "perm-child-B"]),
  )
  const nativeInterruptIndexes = nativeChunkTypes.flatMap((type, index) =>
    type === "interrupt" ? [index] : [],
  )
  expect(nativeInterruptIndexes).toHaveLength(2)
  const [firstInterruptIndex, secondInterruptIndex] = nativeInterruptIndexes
  if (firstInterruptIndex === undefined || secondInterruptIndex === undefined) {
    throw new Error("Expected two native interrupt chunks")
  }
  expect(nativeChunkTypes.slice(firstInterruptIndex + 1, secondInterruptIndex)).toContain(
    "subagent.native.progress",
  )

  const resumed = await postRun(port, {
    threadId: "parallel-subagents",
    runId: "parallel-resume",
    messages: [],
    resume: [
      { interruptId: "perm-child-A", payload: "once", status: "resolved" },
      { interruptId: "perm-child-B", payload: "always", status: "resolved" },
    ],
  })

  expect(resumed.response.status).toBe(200)
  expect(resumed.events.at(-1)).toMatchObject({ outcome: { type: "success" } })
  const result = resumed.events.at(-1)?.result as { results?: string[] } | undefined
  expect(result?.results?.sort()).toEqual(["child:A:once", "child:B:always"])
}, 60_000)

it("forwards only the newest user message on a later turn", async () => {
  const routeInputs: unknown[] = []
  const streamRoute: typeof streamResolvedRoute = async function* (options) {
    routeInputs.push(options.input)
    yield { type: "done", output: { received: options.input } }
  }
  const { port } = await setupControlledServer({ streamRoute })

  await postRun(port, {
    threadId: "same-thread",
    runId: "run-1",
    messages: [{ id: "1", role: "user", content: "first" }],
  })
  const { events, response } = await postRun(port, {
    threadId: "same-thread",
    runId: "run-2",
    messages: [
      { id: "1", role: "user", content: "first" },
      { id: "2", role: "assistant", content: "one" },
      { id: "3", role: "user", content: "second" },
    ],
  })

  expect(response.status).toBe(200)
  expect(routeInputs).toEqual([
    { messages: [{ role: "user", content: "first" }] },
    { messages: [{ role: "user", content: "second" }] },
  ])
  expect(events.at(-1)).toMatchObject({
    result: { received: { messages: [{ role: "user", content: "second" }] } },
  })
}, 60_000)

it("rejects a concurrent AG-UI run on the same thread", async () => {
  let markStarted: (() => void) | undefined
  let releaseRoute: (() => void) | undefined
  const started = new Promise<void>((resolve) => {
    markStarted = resolve
  })
  const released = new Promise<void>((resolve) => {
    releaseRoute = resolve
  })
  cleanup.push(() => releaseRoute?.())

  const streamRoute: typeof streamResolvedRoute = async function* () {
    markStarted?.()
    await released
    yield { type: "done", output: { ok: true } }
  }
  const { port } = await setupControlledServer({ streamRoute })
  const body = {
    threadId: "concurrent-agui",
    runId: "run-1",
    messages: [{ id: "1", role: "user", content: "wait" }],
  }

  const first = await requestRun(port, body)
  await started
  const second = await requestRun(port, { ...body, runId: "run-2" })

  expect(second.status).toBe(409)
  await expect(second.json()).resolves.toMatchObject({
    error: { details: { code: "run_in_flight" } },
  })

  releaseRoute?.()
  await first.text()
}, 10_000)

it("streams a tool call's arguments as several TOOL_CALL_ARGS deltas on the wire", async () => {
  const input = { query: "pricing", limit: 5 }
  const streamRoute: typeof streamResolvedRoute = async function* () {
    yield { type: "tool_call_args", data: { id: "call-1", name: "lookup", delta: '{"query":' } }
    yield { type: "tool_call_args", data: { id: "call-1", name: "lookup", delta: '"pricing",' } }
    yield { type: "tool_call_args", data: { id: "call-1", name: "lookup", delta: '"limit":5}' } }
    yield { type: "tool_call", id: "call-1", name: "lookup", input }
    yield { type: "tool_result", id: "call-1", name: "lookup", output: { answer: "pricing" } }
    yield { type: "done", output: { ok: true } }
  }
  const { port } = await setupControlledServer({ streamRoute })
  const { events, response } = await postRun(port, {
    threadId: "stream-thread",
    runId: "stream-run",
    messages: [{ id: "1", role: "user", content: "look up pricing" }],
  })

  expect(response.status).toBe(200)
  const toolEvents = events.filter((event) => String(event.type).startsWith("TOOL_CALL"))
  expect(toolEvents.map((event) => event.type)).toEqual([
    "TOOL_CALL_START",
    "TOOL_CALL_ARGS",
    "TOOL_CALL_ARGS",
    "TOOL_CALL_ARGS",
    "TOOL_CALL_END",
    "TOOL_CALL_RESULT",
  ])
  expect(new Set(toolEvents.map((event) => event.toolCallId))).toEqual(new Set(["call-1"]))
  expect(
    toolEvents
      .filter((event) => event.type === "TOOL_CALL_ARGS")
      .map((event) => String(event.delta))
      .join(""),
  ).toBe(JSON.stringify(input))
})

it("preserves the upstream invocation id across canonical AG-UI tool events", async () => {
  const upstreamInvocationId = "upstream-invocation-42"
  const streamRoute: typeof streamResolvedRoute = async function* () {
    yield {
      type: "tool_call",
      id: upstreamInvocationId,
      name: "lookup",
      input: { query: "pricing" },
    }
    yield {
      type: "tool_result",
      id: upstreamInvocationId,
      name: "lookup",
      output: { answer: "pricing" },
    }
    yield { type: "done", output: { ok: true } }
  }
  const { port } = await setupControlledServer({ streamRoute })
  const { events, response } = await postRun(port, {
    threadId: "tool-thread",
    runId: "tool-run",
    messages: [{ id: "1", role: "user", content: "look up pricing" }],
  })

  expect(response.status).toBe(200)
  const toolEvents = events.filter((event) => String(event.type).startsWith("TOOL_CALL"))
  expect(toolEvents).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ type: "TOOL_CALL_START", toolCallId: upstreamInvocationId }),
      expect.objectContaining({ type: "TOOL_CALL_ARGS", toolCallId: upstreamInvocationId }),
      expect.objectContaining({ type: "TOOL_CALL_END", toolCallId: upstreamInvocationId }),
      expect.objectContaining({ type: "TOOL_CALL_RESULT", toolCallId: upstreamInvocationId }),
    ]),
  )
}, 60_000)

it("runs middleware before thread creation and exposes allowed context to the route", async () => {
  const appRoot = await fixtureApp({
    "src/app/context/index.ts":
      "export const graph = async (_input, ctx) => ({ middleware: ctx.middleware })\n",
    "src/middleware.ts": `
      export default (request) => request.headers["x-api-key"] === "secret"
        ? { action: "continue", context: { tenant: "acme" } }
        : { action: "reject", status: 401, body: { error: "missing api key" } }
    `,
  })
  const runtime = await createRuntimeRequestListener({ appRoot })
  cleanup.push(() => runtime.close())
  const server = createServer(runtime.listener)
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  cleanup.push(() => new Promise<void>((resolve) => server.close(() => resolve())))
  const port = (server.address() as AddressInfo).port
  const postContextRun = async (threadId: string, headers: Record<string, string> = {}) => {
    const response = await fetch(`http://127.0.0.1:${port}/agui/%2Fcontext%23graph`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "text/event-stream", ...headers },
      body: JSON.stringify({
        context: [],
        forwardedProps: {},
        messages: [{ id: "1", role: "user", content: "hello" }],
        runId: `run-${threadId}`,
        state: {},
        threadId,
        tools: [],
      }),
    })
    return { events: parseSseEvents(await response.text()), response }
  }

  const rejected = await postContextRun("middleware-rejected")
  expect(rejected.response.status).toBe(401)
  const rejectedThread = await nativeThread(port, "middleware-rejected")
  expect(rejectedThread.status).toBe(404)

  const allowed = await postContextRun("middleware-allowed", { "x-api-key": "secret" })
  expect(allowed.response.status).toBe(200)
  expect(allowed.events.at(-1)).toMatchObject({ result: { middleware: { tenant: "acme" } } })
})

const TASK_UUID_1 = "33a12321-3ec2-56a7-b4d7-0337886c4386"
const TASK_UUID_2 = "44b23432-4fd3-67b8-c5e8-1448997d5497"
const RESUME_KEY_1 = "3336d0e0a2d4f198ef9aecd09cd7ac27"
const RESUME_KEY_2 = "4447e1f1b3e5a209fa0bfde10de8bd38"

function checkpoint(pendingWrites: readonly unknown[]): BaseCheckpointSaver {
  return { getTuple: async () => ({ pendingWrites }) } as unknown as BaseCheckpointSaver
}

function interrupt(taskId: string, resumeKey: string, interruptId: string): unknown[] {
  return [taskId, "__interrupt__", { id: resumeKey, value: { interruptId } }]
}

async function postResumeCase(
  pendingWrites: readonly unknown[],
  resume: unknown,
): Promise<{ captured: unknown[]; events: Record<string, unknown>[]; response: Response }> {
  const captured: unknown[] = []
  const streamRoute: typeof streamResolvedRoute = async function* (options) {
    captured.push(options.resume)
    yield { type: "done", output: { resumed: true } }
  }
  const { port } = await setupControlledServer({
    checkpointer: checkpoint(pendingWrites),
    streamRoute,
  })
  const { events, response } = await postRun(port, {
    threadId: `resume-${Math.random()}`,
    runId: "resume-run",
    messages: [],
    ...(resume === undefined ? {} : { resume }),
  })
  return { captured, events, response }
}

it.each([
  ["no resume while pending", [interrupt(TASK_UUID_1, RESUME_KEY_1, "perm-1")], undefined],
  [
    "incomplete set",
    [
      interrupt(TASK_UUID_1, RESUME_KEY_1, "perm-1"),
      interrupt(TASK_UUID_2, RESUME_KEY_2, "perm-2"),
    ],
    [{ interruptId: "perm-1", status: "cancelled" }],
  ],
  [
    "unknown entry",
    [interrupt(TASK_UUID_1, RESUME_KEY_1, "perm-1")],
    [{ interruptId: "unknown", status: "cancelled" }],
  ],
  [
    "duplicate entry",
    [interrupt(TASK_UUID_1, RESUME_KEY_1, "perm-1")],
    [
      { interruptId: "perm-1", status: "cancelled" },
      { interruptId: "perm-1", status: "cancelled" },
    ],
  ],
  [
    "malformed checkpoint address",
    [interrupt(TASK_UUID_1, "not-a-resume-key", "perm-1")],
    [{ interruptId: "perm-1", status: "cancelled" }],
  ],
  [
    "duplicate checkpoint address",
    [
      interrupt(TASK_UUID_1, RESUME_KEY_1, "perm-1"),
      interrupt(TASK_UUID_2, RESUME_KEY_1, "perm-2"),
    ],
    [
      { interruptId: "perm-1", status: "cancelled" },
      { interruptId: "perm-2", status: "cancelled" },
    ],
  ],
] as const)("rejects %s with 409 before route execution", async (_name, writes, resume) => {
  const result = await postResumeCase(writes, resume)
  expect(result.response.status).toBe(409)
  expect(result.captured).toEqual([])
})

it("rejects an invalid resolved payload with 400", async () => {
  const result = await postResumeCase(
    [interrupt(TASK_UUID_1, RESUME_KEY_1, "perm-1")],
    [{ interruptId: "perm-1", payload: "later", status: "resolved" }],
  )
  expect(result.response.status).toBe(400)
  expect(result.captured).toEqual([])
})

it("rejects resume when no interrupt is pending", async () => {
  const result = await postResumeCase([], [{ interruptId: "perm-1", status: "cancelled" }])
  expect(result.response.status).toBe(409)
  expect(result.captured).toEqual([])
})

it.each([
  {
    name: "one entry",
    writes: [interrupt(TASK_UUID_1, RESUME_KEY_1, "perm-1")],
    resume: [{ interruptId: "perm-1", payload: "once", status: "resolved" }],
    expected: { [RESUME_KEY_1]: "once" },
  },
  {
    name: "two entries",
    writes: [
      interrupt(TASK_UUID_1, RESUME_KEY_1, "perm-1"),
      interrupt(TASK_UUID_2, RESUME_KEY_2, "perm-2"),
    ],
    resume: [
      { interruptId: "perm-1", payload: "always", status: "resolved" },
      { interruptId: "perm-2", status: "cancelled" },
    ],
    expected: { [RESUME_KEY_1]: "always", [RESUME_KEY_2]: "deny" },
  },
])("passes the exact outer-keyed resume map for $name", async ({ expected, resume, writes }) => {
  const result = await postResumeCase(writes, resume)
  expect(result.response.status).toBe(200)
  expect(result.captured).toEqual([expected])
  expect(Object.keys(result.captured[0] as object)).not.toContain(TASK_UUID_1)
  expect(Object.keys(result.captured[0] as object)).not.toContain(TASK_UUID_2)
})

it("requests soft Stop on client disconnect and records its observed outcome", async () => {
  let observedSignal: AbortSignal | undefined
  let observedStop: AbortSignal | undefined
  let resolveRouteAborted: (() => void) | undefined
  const routeAborted = new Promise<void>((resolve) => {
    resolveRouteAborted = resolve
  })
  const streamRoute: typeof streamResolvedRoute = async function* (options) {
    observedSignal = options.signal
    observedStop = options.stopSignal
    yield { type: "chunk", data: "started" }
    await new Promise<void>((resolve) => {
      options.stopSignal?.addEventListener(
        "abort",
        () => {
          resolveRouteAborted?.()
          resolve()
        },
        { once: true },
      )
    })
    options.stopSignal?.throwIfAborted()
  }
  const { port, status } = await setupControlledServer({ streamRoute })
  const controller = new AbortController()
  const routeKey = encodeURIComponent("/chat#agent")
  const response = await fetch(`http://127.0.0.1:${port}/agui/${routeKey}`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "text/event-stream" },
    body: JSON.stringify({
      context: [],
      forwardedProps: {},
      messages: [{ id: "1", role: "user", content: "wait" }],
      runId: "disconnect-run",
      state: {},
      threadId: "disconnect-thread",
      tools: [],
    }),
    signal: controller.signal,
  })
  const reader = response.body?.getReader()
  if (!reader) throw new Error("Expected streaming response body")
  const decoder = new TextDecoder()
  let body = ""
  while (!body.includes("TEXT_MESSAGE_CONTENT")) {
    const next = await reader.read()
    if (next.done) throw new Error("Stream ended before route content")
    body += decoder.decode(next.value)
  }

  controller.abort()
  await routeAborted
  expect(observedSignal?.aborted).toBe(false)
  expect(observedStop?.aborted).toBe(true)

  await expect.poll(() => status("disconnect-thread")).toBe("interrupted")
})

it("holds a resume claim until a disconnected route source unwinds", async () => {
  let pendingWrites: readonly unknown[] = [interrupt(TASK_UUID_1, RESUME_KEY_1, "perm-1")]
  let calls = 0
  let markBlocked: (() => void) | undefined
  let releaseSource: (() => void) | undefined
  let markRouteAborted: (() => void) | undefined
  const blocked = new Promise<void>((resolve) => {
    markBlocked = resolve
  })
  const released = new Promise<void>((resolve) => {
    releaseSource = resolve
  })
  const routeAborted = new Promise<void>((resolve) => {
    markRouteAborted = resolve
  })
  cleanup.push(() => releaseSource?.())

  const streamRoute: typeof streamResolvedRoute = async function* (options) {
    calls += 1
    if (calls === 1) {
      options.stopSignal?.addEventListener("abort", () => markRouteAborted?.(), { once: true })
      yield { type: "chunk", data: "started" }
      markBlocked?.()
      await released
      return
    }
    yield { type: "done", output: { resumed: true } }
  }
  const { port } = await setupControlledServer({
    checkpointer: {
      getTuple: async () => ({ pendingWrites }),
    } as unknown as BaseCheckpointSaver,
    streamRoute,
  })
  const threadId = "resume-cleanup-thread"
  const body = {
    threadId,
    runId: "resume-cleanup-1",
    messages: [],
    resume: [{ interruptId: "perm-1", status: "cancelled" }],
  }
  const controller = new AbortController()
  const first = await requestRun(port, body, {}, controller.signal)
  await blocked
  controller.abort()
  await routeAborted

  pendingWrites = []
  const concurrentRun = await requestRun(port, {
    ...body,
    messages: [{ id: "2", role: "user", content: "new turn" }],
    resume: undefined,
    runId: "resume-cleanup-run-claim",
  })
  expect(concurrentRun.status).toBe(409)
  await expect(concurrentRun.json()).resolves.toMatchObject({
    error: { details: { code: "run_in_flight" } },
  })

  const concurrent = await requestRun(port, { ...body, runId: "resume-cleanup-2" })
  expect(concurrent.status).toBe(409)
  await expect(concurrent.json()).resolves.toMatchObject({
    error: { details: { code: "resume_in_progress" } },
  })

  pendingWrites = [interrupt(TASK_UUID_1, RESUME_KEY_1, "perm-1")]
  releaseSource?.()
  await expect
    .poll(async () => {
      const retry = await requestRun(port, { ...body, runId: "resume-cleanup-3" })
      if (retry.status === 200) await retry.text()
      else await retry.body?.cancel()
      return retry.status
    })
    .toBe(200)
  await first.body?.cancel().catch(() => undefined)
})

it.each(["existing", "empty"])(
  "anchors an %s thread with the single checkpoint read under the run slot",
  async (kind) => {
    const threadId = "anchor-thread"
    const config = { configurable: { thread_id: threadId, checkpoint_ns: "" } }
    const runRegistry = createRunRegistry()
    const liveTurnHub = createLiveTurnHub()
    const open = vi.spyOn(liveTurnHub, "open")
    const saver = new MemorySaver()
    const head = kind === "existing" ? emptyCheckpoint() : undefined
    const routes = ["/prior#agent", "/other#agent"]
    if (head) {
      const metadata = {
        source: "loop" as const,
        step: 1,
        parents: {},
        "b4:checkpoint-routes": { checkpointId: head.id, routes },
      }
      await saver.put(config, head, metadata)
    }
    const put = vi.spyOn(saver, "put")
    const read = saver.getTuple.bind(saver)
    const readsBeforeOpen: boolean[] = []
    vi.spyOn(saver, "getTuple").mockImplementation(async (request) => {
      const underSlot = runRegistry.has(threadId)
      if (!open.mock.calls.length) readsBeforeOpen.push(underSlot)
      // The previous run advanced the head between the peek and the slot.
      if (!underSlot && head) return { config, checkpoint: emptyCheckpoint() }
      return read(request)
    })
    const { port } = await setupControlledServer({
      checkpointer: saver,
      liveTurnHub,
      runRegistry,
      streamRoute: async function* () {
        yield { type: "done", output: { ok: true } }
      },
    })
    const { response } = await postRun(port, { threadId, runId: "anchor", messages: [] })
    expect(response.status).toBe(200)
    expect(open).toHaveBeenCalledWith(
      expect.objectContaining({
        anchorCheckpointId: head?.id ?? null,
        anchorRouteKeys: head ? routes : [],
      }),
    )
    expect(put).not.toHaveBeenCalled()
    expect(readsBeforeOpen).toEqual([false, true])
  },
)

it("fails the run and releases its slot if the mandatory client park recheck fails", async () => {
  const saver = new MemorySaver()
  vi.spyOn(saver, "getTuple")
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error("checkpoint recheck failed"))
  const runRegistry = createRunRegistry()
  const liveTurnHub = createLiveTurnHub()
  const open = vi.spyOn(liveTurnHub, "open")
  const { port } = await setupControlledServer({
    checkpointer: saver,
    liveTurnHub,
    runRegistry,
    streamRoute: async function* () {
      yield { type: "done", output: { ok: true } }
    },
  })
  const response = await requestRun(port, { threadId: "recheck", runId: "run", messages: [] })
  expect(response.status).toBe(500)
  expect(await response.text()).toContain("checkpoint recheck failed")
  expect(open).not.toHaveBeenCalled()
  expect(runRegistry.activeCount()).toBe(0)
})

it("stamps a turn whose client disconnected as stopped, once the route source unwinds", async () => {
  let markBlocked: (() => void) | undefined
  let releaseSource: (() => void) | undefined
  let markRouteAborted: (() => void) | undefined
  const blocked = new Promise<void>((resolve) => {
    markBlocked = resolve
  })
  const released = new Promise<void>((resolve) => {
    releaseSource = resolve
  })
  const routeAborted = new Promise<void>((resolve) => {
    markRouteAborted = resolve
  })
  cleanup.push(() => releaseSource?.())
  // A real saver with a prior turn's head, and a route that writes its own
  // checkpoint before blocking, as the agent adapter does before the model
  // call: the stamp only ever lands on a head THIS turn wrote.
  const saver = new MemorySaver()
  const threadId = "disconnect-stamp-thread"
  const checkpoint = (id: string) => ({
    v: 4,
    id,
    ts: "2026-10-05T00:00:00.000Z",
    channel_values: { messages: [] },
    channel_versions: {},
    versions_seen: {},
  })
  const prior = await saver.put(
    { configurable: { thread_id: threadId, checkpoint_ns: "" } },
    checkpoint("c1") as never,
    { source: "loop", step: 0, parents: {} } as never,
  )
  const streamRoute: typeof streamResolvedRoute = async function* (options) {
    options.stopSignal?.addEventListener("abort", () => markRouteAborted?.(), { once: true })
    await saver.put(
      prior,
      checkpoint("c2") as never,
      { source: "loop", step: 1, parents: {} } as never,
    )
    yield { type: "chunk", data: "started", messageId: "m1" }
    markBlocked?.()
    await released
    options.stopSignal?.throwIfAborted()
    yield { type: "done", output: { ok: true } }
  }
  const readTurnEnd = async () => {
    const head = await saver.getTuple({ configurable: { thread_id: threadId, checkpoint_ns: "" } })
    return readPersistedTurnEnd(
      ((head?.metadata ?? {}) as Record<string, unknown>)[B4_TURN_METADATA_KEY],
    )
  }
  const runRegistry = createRunRegistry()
  const { port } = await setupControlledServer({ checkpointer: saver, runRegistry, streamRoute })

  const response = await requestRun(port, {
    threadId,
    runId: "disconnect-stamp-run",
    messages: [{ id: "1", role: "user", content: "wait" }],
  })
  expect(response.status).toBe(200)
  await blocked
  // The client goes away mid-turn: no cancel endpoint, no shutdown.
  await response.body?.cancel()
  await routeAborted

  // The route is still unwinding, so nothing is stamped yet (a stamp written
  // now could be buried by the route's own in-flight checkpoint put)...
  expect(await readTurnEnd()).toBeUndefined()
  releaseSource?.()
  // ...and the slot is held until the stamp has landed.
  await expect.poll(() => runRegistry.activeCount()).toBe(0)

  const turnEnd = await readTurnEnd()
  expect(turnEnd?.status).toBe("stopped")
  expect(turnEnd?.error).toBeUndefined()
  const head = await saver.getTuple({ configurable: { thread_id: threadId, checkpoint_ns: "" } })
  expect(head?.checkpoint.id).toBe("c2")
})

it("does not abort the route signal after a normal response", async () => {
  let routeSignal: AbortSignal | undefined
  const streamRoute: typeof streamResolvedRoute = async function* (options) {
    routeSignal = options.signal
    yield { type: "done", output: { ok: true } }
  }
  const { port } = await setupControlledServer({ streamRoute })

  const result = await postRun(port, {
    threadId: "normal-thread",
    runId: "normal-run",
    messages: [{ id: "1", role: "user", content: "hello" }],
  })

  expect(result.response.status).toBe(200)
  expect(routeSignal?.aborted).toBe(false)
})

it("stops listening to the shutdown signal after a normal response completes", async () => {
  let routeSignal: AbortSignal | undefined
  const streamRoute: typeof streamResolvedRoute = async function* (options) {
    routeSignal = options.signal
    yield { type: "done", output: { ok: true } }
  }
  const shutdownController = new AbortController()
  const { port } = await setupControlledServer({
    streamRoute,
    shutdownSignal: shutdownController.signal,
  })

  const result = await postRun(port, {
    threadId: "shutdown-release-thread",
    runId: "shutdown-release-run",
    messages: [{ id: "1", role: "user", content: "hello" }],
  })
  expect(result.response.status).toBe(200)
  expect(routeSignal?.aborted).toBe(false)

  shutdownController.abort()
  // Proxy for "the shutdown listener was removed after the request finished":
  // with the old AbortSignal.any composition the (already-finished) route
  // signal stayed subscribed to the shutdown signal forever, so this abort
  // would flip it to true. A removed listener leaves it false.
  expect(routeSignal?.aborted).toBe(false)
})

// ---------------------------------------------------------------------------
// A parked turn takes the NORMAL completion path here: the adapter yields the
// interrupt chunk and then `done`, so a drained stream is not evidence that the
// turn finished. AG-UI ends the run on client disconnect, but a park is durable
// state in the checkpointer and disconnecting does not un-park it — so every
// path out of the turn has to record the park, not only the one that drained.
// ---------------------------------------------------------------------------

async function postParkRun(
  port: number,
  threadId: string,
  message: string,
): Promise<{ events: Record<string, unknown>[]; response: Response }> {
  const response = await fetch(
    `http://127.0.0.1:${port}/agui/${encodeURIComponent("/park#agent")}`,
    {
      method: "POST",
      headers: { "content-type": "application/json", accept: "text/event-stream" },
      body: JSON.stringify({
        context: [],
        forwardedProps: {},
        messages: [{ id: "1", role: "user", content: message }],
        runId: "park-run",
        state: {},
        threadId,
        tools: [],
      }),
    },
  )
  return { events: parseSseEvents(await response.text()), response }
}

async function nativeThread(port: number, threadId: string): Promise<Response> {
  return fetch(`http://127.0.0.1:${port}/threads/${await nativeThreadUUID(threadId)}`, {
    headers: { "B4-Native-Thread-Id": encodeURIComponent(threadId) },
  })
}

async function threadStatus(port: number, threadId: string): Promise<string> {
  const response = await nativeThread(port, threadId)
  expect(response.status).toBe(200)
  return ((await response.json()) as { status: string }).status
}

/** Interrupt chunk in B4.run's own vocabulary — what `streamResolvedRoute` yields
 * when a turn parks, upstream of the AG-UI translation. */
function interruptChunk(interruptId: string) {
  return {
    type: "interrupt" as const,
    data: { interruptId, kind: "tool", type: "permission-request" },
  }
}

it("marks the thread interrupted when an AG-UI turn parks on a permission prompt", async () => {
  const { port } = await setupServer(
    script().user("deploy to staging").callsTool("deployProd", { env: "staging" }).build(),
    { "src/app/park/index.ts": PARK_ROUTE, "src/app/park/tools/deployProd.ts": DEPLOY_TOOL },
  )

  const { events, response } = await postParkRun(port, "agui-parked", "deploy to staging")

  expect(response.status).toBe(200)
  // Pins the premise rather than assuming it: without this the test passes
  // vacuously the day the fixture stops parking.
  expect(events.at(-1)).toMatchObject({ outcome: { type: "interrupt" } })
  expect(await threadStatus(port, "agui-parked")).toBe("interrupted")
}, 60_000)

it("returns the thread to idle when an AG-UI turn completes without parking", async () => {
  const { port } = await setupServer(script().user("hello").replies("Hi there!").build())

  const { events } = await postRun(port, {
    threadId: "agui-completed",
    runId: "completed-run",
    messages: [{ id: "1", role: "user", content: "hello" }],
  })

  // The other half of the rule: a turn that genuinely finished must not be
  // dressed up as interrupted just because the parked case now is.
  expect(events.at(-1)).toMatchObject({ outcome: { type: "success" } })
  expect(await threadStatus(port, "agui-completed")).toBe("idle")
}, 60_000)

it("keeps a parked thread interrupted when the turn then fails", async () => {
  const streamRoute: typeof streamResolvedRoute = async function* () {
    yield interruptChunk("perm-then-fail")
    throw new Error("route failed after parking")
  }
  const { port, status } = await setupControlledServer({ streamRoute })

  const { events } = await postRun(port, {
    threadId: "parked-then-failed",
    runId: "parked-then-failed-run",
    messages: [{ id: "1", role: "user", content: "deploy" }],
  })

  // toAguiEvents never throws into its consumer, so the failure arrives as a
  // RUN_ERROR and the handler's loop drains — the same status write covers both.
  expect(events.at(-1)).toMatchObject({ type: "RUN_ERROR" })
  expect(status("parked-then-failed")).toBe("interrupted")
})

it("keeps a parked thread interrupted when the client disconnects after the park", async () => {
  let markParked: (() => void) | undefined
  const parked = new Promise<void>((resolve) => {
    markParked = resolve
  })
  const streamRoute: typeof streamResolvedRoute = async function* (options) {
    yield interruptChunk("perm-then-disconnect")
    // Reached only once the consumer has pulled the interrupt chunk, so the
    // disconnect below is guaranteed to land AFTER the park was observed.
    markParked?.()
    await new Promise<void>((resolve) => {
      options.stopSignal?.addEventListener("abort", () => resolve(), { once: true })
    })
  }
  const { port, status } = await setupControlledServer({ streamRoute })
  const controller = new AbortController()

  const response = await requestRun(
    port,
    {
      threadId: "parked-then-disconnected",
      runId: "parked-then-disconnected-run",
      messages: [{ id: "1", role: "user", content: "deploy" }],
    },
    {},
    controller.signal,
  )
  expect(response.status).toBe(200)
  await parked
  controller.abort()

  // Ending the run does not end the wait for the human: the interrupt is
  // already in the checkpoint, so a client that reconnects must not be told
  // the agent finished.
  await expect.poll(() => status("parked-then-disconnected")).toBe("interrupted")
})

it.each(["failure", "cancellation", "shutdown"])(
  "preserves AG-UI %s in the terminal frame sent to attach viewers",
  async (mode) => {
    const liveTurnHub = createLiveTurnHub()
    const runRegistry = createRunRegistry()
    const shutdownController = new AbortController()
    let entered!: () => void
    const started = new Promise<void>((resolve) => {
      entered = resolve
    })
    let release!: () => void
    const blocked = new Promise<void>((resolve) => {
      release = resolve
    })
    const streamRoute: typeof streamResolvedRoute = async function* () {
      yield { type: "chunk", data: "before failure" }
      entered()
      await blocked
      throw new Error("route failed during live attach")
    }
    const { port } = await setupControlledServer({
      streamRoute,
      liveTurnHub,
      runRegistry,
      shutdownSignal: shutdownController.signal,
    })
    const running = postRun(port, {
      threadId: "attach-terminal",
      runId: "attach-terminal-run",
      messages: [{ id: "1", role: "user", content: "hello" }],
    })
    await started
    const attachment = liveTurnHub.attach("attach-terminal")
    try {
      if (!attachment) throw new Error("Expected live turn attachment")
      if (mode === "cancellation") {
        expect(runRegistry.cancel("attach-terminal")).toBe(true)
        release()
      } else if (mode === "shutdown") shutdownController.abort()
      else release()
      const { events } = await running
      if (mode === "shutdown") {
        // AG-UI 1.0: a cancel ends the run as cancelled, not as a failure.
        expect(events.map((event) => event.type)).not.toContain("RUN_ERROR")
        expect(events.at(-1)).toMatchObject({
          type: "RUN_FINISHED",
          outcome: { type: "cancelled" },
        })
      } else {
        expect(events.some((event) => event.type === "RUN_ERROR")).toBe(true)
      }
      expect(await attachment.next()).toEqual({
        type: "done",
        output:
          mode === "shutdown"
            ? { error: "Server shutting down" }
            : { error: "route failed during live attach" },
      })
      expect(await attachment.next()).toBeNull()
    } finally {
      release()
      attachment?.detach()
      await running
    }
  },
)

it("lets middleware validate detached client context before route execution", async () => {
  let receivedBody: unknown
  let receivedInput: unknown
  let receivedContext: unknown
  const { port } = await setupControlledServer({
    middleware: (request) => {
      const body = request.body as {
        state: { selectedId: string }
        extension: { schema: { type: string } }
        messages: [{ content: string }]
      }
      receivedBody = structuredClone(body)
      if (!body) return { action: "reject", status: 422 }
      body.messages[0].content = "changed by middleware"
      return { action: "continue", context: { selectedId: body.state.selectedId } }
    },
    streamRoute: async function* (options) {
      receivedInput = options.input
      receivedContext = options.middlewareContext
      yield { type: "done", data: {} }
    },
  })
  const body = {
    threadId: "body-context",
    runId: "body-run",
    state: { selectedId: "record-1" },
    extension: { schema: { type: "object" } },
    messages: [{ id: "message-1", role: "user", content: "review selection" }],
  }

  const { response } = await postRun(port, body)

  expect(response.status).toBe(200)
  expect(receivedBody).toMatchObject(body)
  expect(receivedInput).toEqual({ messages: [{ role: "user", content: "review selection" }] })
  expect(receivedContext).toEqual({ selectedId: "record-1" })
})

it("does not clone the request envelope when middleware is absent", async () => {
  const { port } = await setupControlledServer({
    streamRoute: async function* () {
      yield { type: "done", data: {} }
    },
  })
  const clone = vi.spyOn(globalThis, "structuredClone")
  try {
    const { response } = await postRun(port, {
      threadId: "no-middleware",
      runId: "no-middleware-run",
      messages: [],
      envelopeProbe: "no-body-copy",
    })

    expect(response.status).toBe(200)
    expect(
      clone.mock.calls.filter(
        ([value]) =>
          typeof value === "object" &&
          value !== null &&
          "envelopeProbe" in value &&
          value.envelopeProbe === "no-body-copy",
      ),
    ).toHaveLength(0)
  } finally {
    clone.mockRestore()
  }
})

// ---------------------------------------------------------------------------
// middleware `after` (issue #755): the final assistant message, validated or
// rewritten server-side with the middleware context, before the client sees
// its TEXT_MESSAGE_* frames and RUN_FINISHED.
// ---------------------------------------------------------------------------

/** A turn that talks, calls a tool, then answers — the answer is the final message. */
const afterHookRoute: typeof streamResolvedRoute = async function* () {
  yield { type: "chunk", data: "Looking", messageId: "m1" }
  yield { type: "message_end", data: { messageId: "m1" } }
  yield { type: "tool_call", id: "c1", name: "lookup", input: { q: "x" } }
  yield { type: "tool_result", id: "c1", name: "lookup", output: "42" }
  yield { type: "chunk", data: "The answer ", messageId: "m2" }
  yield { type: "chunk", data: "is 42.", messageId: "m2" }
  yield { type: "message_end", data: { messageId: "m2" } }
  yield { type: "done", output: { ok: true } }
}

const AFTER_HOOK_RUN = {
  threadId: "after-thread",
  runId: "after-run",
  messages: [{ id: "1", role: "user", content: "what is the answer?" }],
}

it("after hook: receives the final message with the middleware context, before RUN_FINISHED", async () => {
  const seen: MiddlewareAfterRun[] = []
  const { port } = await setupControlledServer({
    middleware: () => ({ action: "continue", context: { tenant: "acme" } }),
    middlewareAfter: (run) => {
      seen.push(run)
    },
    streamRoute: afterHookRoute,
  })
  const { events, response } = await postRun(port, AFTER_HOOK_RUN)
  expect(response.status).toBe(200)
  expect(seen).toEqual([
    {
      assistantId: "/chat#agent",
      context: { tenant: "acme" },
      finalMessage: "The answer is 42.",
      messages: [{ id: "1", role: "user", content: "what is the answer?" }],
      params: {},
      routeId: "/chat",
      runId: "after-run",
      threadId: "after-thread",
    },
  ])
  expect(events.map((event) => event.type)).toEqual([
    "RUN_STARTED",
    "TEXT_MESSAGE_START",
    "TEXT_MESSAGE_CONTENT",
    "TEXT_MESSAGE_END",
    "TOOL_CALL_START",
    "TOOL_CALL_ARGS",
    "TOOL_CALL_END",
    "TOOL_CALL_RESULT",
    "TEXT_MESSAGE_START",
    "TEXT_MESSAGE_CONTENT",
    "TEXT_MESSAGE_CONTENT",
    "TEXT_MESSAGE_END",
    "RUN_FINISHED",
  ])
  expect(events.at(-1)).toMatchObject({ outcome: { type: "success" }, result: { ok: true } })
})

it("after hook: a hook that returns nothing leaves the emitted events identical to no hook", async () => {
  const baseline = await setupControlledServer({ streamRoute: afterHookRoute })
  const hooked = await setupControlledServer({
    middlewareAfter: () => undefined,
    streamRoute: afterHookRoute,
  })
  // Message ids are minted per run, so they are the one thing allowed to differ.
  const stableIds = (sse: string) => sse.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, "<id>")
  const expected = stableIds(await (await requestRun(baseline.port, AFTER_HOOK_RUN)).text())
  const actual = stableIds(await (await requestRun(hooked.port, AFTER_HOOK_RUN)).text())
  expect(actual).toBe(expected)
})

it("after hook: replaces the final message; earlier text and tool frames are untouched", async () => {
  const { port } = await setupControlledServer({
    middlewareAfter: (run) => ({ finalMessage: `[checked] ${run.finalMessage}` }),
    streamRoute: afterHookRoute,
  })
  const { events } = await postRun(port, AFTER_HOOK_RUN)
  const text = events.filter((event) => event.type === "TEXT_MESSAGE_CONTENT")
  expect(text.map((event) => event.delta)).toEqual(["Looking", "[checked] The answer is 42."])
  expect(events.filter((event) => event.type === "TOOL_CALL_RESULT")).toHaveLength(1)
  expect(events.at(-1)).toMatchObject({ type: "RUN_FINISHED", outcome: { type: "success" } })
})

it("after hook: reject() ends the run with RUN_ERROR and no final text", async () => {
  const { port, status } = await setupControlledServer({
    middlewareAfter: () => ({
      action: "reject",
      body: { error: "unknown component <Chart>" },
      status: 422,
    }),
    streamRoute: afterHookRoute,
  })
  const { events, response } = await postRun(port, AFTER_HOOK_RUN)
  expect(response.status).toBe(200)
  expect(events.map((event) => event.type)).toEqual([
    "RUN_STARTED",
    "TEXT_MESSAGE_START",
    "TEXT_MESSAGE_CONTENT",
    "TEXT_MESSAGE_END",
    "TOOL_CALL_START",
    "TOOL_CALL_ARGS",
    "TOOL_CALL_END",
    "TOOL_CALL_RESULT",
    "RUN_ERROR",
  ])
  expect(events.at(-1)).toEqual({
    type: "RUN_ERROR",
    message: "unknown component <Chart>",
    code: "middleware_rejected",
  })
  expect(status("after-thread")).toBe("idle")
})

it("after hook: binds from a middleware file's lifecycle definition through the runtime", async () => {
  const appRoot = await fixtureApp({
    "src/app/context/index.ts":
      "export const graph = async (_input, ctx) => ({ middleware: ctx.middleware })\n",
    "src/middleware.ts": `
      export default {
        handle: (request) => ({ action: "continue", context: { tenant: request.headers["x-tenant"] } }),
        after: (run) => run.context?.tenant === "acme"
          ? { finalMessage: "validated for " + run.context.tenant }
          : { action: "reject", status: 403, body: "tenant mismatch" },
      }
    `,
  })
  const runtime = await createRuntimeRequestListener({ appRoot })
  cleanup.push(() => runtime.close())
  const server = createServer(runtime.listener)
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  cleanup.push(() => new Promise<void>((resolve) => server.close(() => resolve())))
  const port = (server.address() as AddressInfo).port
  const post = async (threadId: string, tenant: string) => {
    const response = await fetch(`http://127.0.0.1:${port}/agui/%2Fcontext%23graph`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "text/event-stream",
        "x-tenant": tenant,
      },
      body: JSON.stringify({
        context: [],
        forwardedProps: {},
        messages: [{ id: "1", role: "user", content: "hello" }],
        runId: `run-${threadId}`,
        state: {},
        threadId,
        tools: [],
      }),
    })
    return parseSseEvents(await response.text())
  }

  const accepted = await post("after-file-ok", "acme")
  expect(accepted.map((event) => event.type)).toEqual([
    "RUN_STARTED",
    "TEXT_MESSAGE_START",
    "TEXT_MESSAGE_CONTENT",
    "TEXT_MESSAGE_END",
    "RUN_FINISHED",
  ])
  expect(accepted[2]).toMatchObject({ delta: "validated for acme" })

  const rejected = await post("after-file-rejected", "other")
  expect(rejected.at(-1)).toEqual({
    type: "RUN_ERROR",
    message: "tenant mismatch",
    code: "middleware_rejected",
  })
})
