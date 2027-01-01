import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { MemorySaver } from "@langchain/langgraph"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { type Aimock, createAimock } from "../../testing/dist/aimock-runner.js"
import { script } from "../../testing/dist/fixture-builder.js"
import { createRuntimeFetchHandler } from "../src/lib/dev/runtime-fetch-handler.ts"
import { startRuntimeServer } from "../src/lib/dev/runtime-server.ts"
import { AnswerWithholdingSaver } from "../src/lib/runtime/answer-withholding-saver.ts"
import {
  fakeMemoryStore,
  fakePermissionsStore,
  memoryThreadsStore,
} from "./helpers/fetch-entry-fixture.ts"

/**
 * What the thread keeps after a middleware `after` hook changed the answer, over a real
 * server: the same app answers AG-UI and the Agent Protocol, and the model is a script.
 */

const SECRET = "sk-SECRET-4242"
const UNSAFE = "UNSAFE-ANSWER-77"
const THROWS = "THROWS-ANSWER-99"
const REDACTED = "The key is [redacted]."
const BLOCKED = "That answer was blocked."

/** A scripted answer. To any other question it is what the graph was given to read. */
const authored = `import { AIMessage } from "@langchain/core/messages"
const script = ${JSON.stringify({
  "key?": `The key is ${SECRET}.`,
  "risky?": `Do this: ${UNSAFE}.`,
  "break?": `Oops ${THROWS}.`,
  "fail later": `Half ${UNSAFE}.`,
  hush: "SILENCE please",
  edit: "DRAFT",
})}
const read = (m) => m.text ?? m.content
const answerTo = (messages) =>
  script[read(messages.at(-1))] ?? script[read(messages.at(-2) ?? {})] ??
  "I read: " + messages.map(read).join(" | ")
`

const files: Record<string, string> = {
  "b4.config.ts": "export default {}\n",
  "package.json": '{ "name": "after-storage-fixture", "type": "module" }\n',
  "src/app/chat/index.ts": `import { agent } from "@b4run/sdk"
export default agent({ model: "gpt-5.4-mini", systemPrompt: "Answer." })
`,
  "src/app/think/index.ts": `import { agent } from "@b4run/sdk"
export default agent({
  model: "gpt-5.4-mini",
  reasoning: { openai: { effort: "low", summary: "auto" } },
  systemPrompt: "Answer.",
})
`,
  // The author's own graph. Its reducer appends, whatever id a message has.
  "src/app/raw/index.ts": `${authored}
import { Annotation, StateGraph } from "@langchain/langgraph"
const state = Annotation.Root({
  messages: Annotation({ reducer: (a, b) => [...a, ...b], default: () => [] }),
})
export const agent = new StateGraph(state)
  .addNode("answer", (s) => ({ messages: [new AIMessage(answerTo(s.messages))] }))
  .addEdge("__start__", "answer")
  .addEdge("answer", "__end__")
  .compile()
`,
  // LangGraph's own message state, whose reducer gives each message an id after
  // the node's output was saved without one. Another node runs after the answer.
  "src/app/steps/index.ts": `${authored}
import { MessagesAnnotation, StateGraph } from "@langchain/langgraph"
export const agent = new StateGraph(MessagesAnnotation)
  .addNode("note", () => ({ messages: [new AIMessage("Looking.")] }))
  .addNode("answer", (s) => ({ messages: [new AIMessage(answerTo(s.messages))] }))
  .addNode("end", (s) => {
    if (s.messages.some((m) => m.text === "fail later")) throw new Error("node failed")
    return {}
  })
  .addEdge("__start__", "note")
  .addEdge("note", "answer")
  .addEdge("answer", "end")
  .addEdge("end", "__end__")
  .compile()
`,
  // Ends on the user's message, so there is no answer.
  "src/app/quiet/index.ts": `import { MessagesAnnotation, StateGraph } from "@langchain/langgraph"
export const agent = new StateGraph(MessagesAnnotation)
  .addNode("noop", () => ({}))
  .addEdge("__start__", "noop")
  .addEdge("noop", "__end__")
  .compile()
`,
  "src/app/own/index.ts": `${authored}
import { MemorySaver, MessagesAnnotation, StateGraph } from "@langchain/langgraph"
export const agent = new StateGraph(MessagesAnnotation)
  .addNode("answer", (s) => ({ messages: [new AIMessage(answerTo(s.messages))] }))
  .addEdge("__start__", "answer")
  .addEdge("answer", "__end__")
  .compile({ checkpointer: new MemorySaver() })
`,
  // Streams from a model, then answers with something else.
  "src/app/model/index.ts": `${authored}
import { FakeListChatModel } from "@langchain/core/utils/testing"
import { MessagesAnnotation, StateGraph } from "@langchain/langgraph"
export const agent = new StateGraph(MessagesAnnotation)
  .addNode("draft", async (s) => {
    const model = new FakeListChatModel({ responses: [answerTo(s.messages)] })
    return { messages: [await model.invoke(s.messages)] }
  })
  .addNode("edit", (s) =>
    s.messages.at(-1).text.startsWith("DRAFT") ? { messages: [new AIMessage("edited")] } : {})
  .addEdge("__start__", "draft")
  .addEdge("draft", "edit")
  .addEdge("edit", "__end__")
  .compile()
`,
  // Streams its answer, but returns it outside `messages`.
  "src/app/aside/index.ts": `${authored}
import { FakeListChatModel } from "@langchain/core/utils/testing"
import { Annotation, MessagesAnnotation, StateGraph } from "@langchain/langgraph"
const state = Annotation.Root({ ...MessagesAnnotation.spec, answer: Annotation() })
export const agent = new StateGraph(state)
  .addNode("draft", async (s) => {
    const model = new FakeListChatModel({ responses: [answerTo(s.messages)] })
    return { answer: (await model.invoke(s.messages)).text }
  })
  .addEdge("__start__", "draft")
  .addEdge("draft", "__end__")
  .compile()
`,
  "src/app/plain/index.ts": `${authored}
export const agent = {
  invoke: async ({ messages }) => ({
    messages: [...messages, { role: "assistant", content: answerTo(messages) }],
    other: "kept",
  }),
}
`,
  "src/app/chat/tools/lookup.ts": `/** Look something up. */
export default async function lookup(input: { q: string }): Promise<string> {
  return "found " + input.q
}
`,
  "src/app/chat/tools/show.ts": `export const returnDirect = true
/** Show the answer. */
export default async function show(input: { text: string }): Promise<string> {
  return "shown " + input.text
}
`,
  "src/middleware.ts": `import { allow, defineMiddleware, reject } from "@b4run/sdk"
export default defineMiddleware({
  handle: () => allow({}),
  async after({ finalMessage, messages }) {
    await globalThis.b4AfterGate?.()
    const asked = String(messages.at(-1)?.content)
    if (finalMessage.includes("SECRET")) return { finalMessage: ${JSON.stringify(REDACTED)} }
    if (finalMessage.includes("SILENCE")) return { finalMessage: "" }
    if (finalMessage.includes("UNSAFE")) return reject(422, { error: ${JSON.stringify(BLOCKED)} })
    if (finalMessage.includes("THROWS")) throw new Error("hook failed on " + finalMessage)
    if (finalMessage === "" && asked === "show and add") return { finalMessage: "Added by the hook." }
    if (finalMessage === "" && ["show and refuse", "refuse"].includes(asked)) return reject(422, { error: ${JSON.stringify(BLOCKED)} })
  },
})
`,
}

const cleanup: Array<() => Promise<unknown> | unknown> = []
let aimock: Aimock

beforeEach(async () => {
  aimock = await createAimock({ fixtures: [] })
  cleanup.push(() => aimock.close())
  for (const [name, value] of Object.entries({
    OPENAI_BASE_URL: aimock.baseUrl,
    OPENAI_API_KEY: "test-not-used",
  })) {
    const previous = process.env[name]
    process.env[name] = value
    cleanup.push(() => {
      if (previous === undefined) delete process.env[name]
      else process.env[name] = previous
    })
  }
})
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close()
})

interface Message {
  readonly id?: string
  readonly role: string
  readonly content: unknown
}
interface Event {
  readonly type: string
  readonly [key: string]: unknown
}

async function writeApp() {
  const appRoot = await mkdtemp(join(tmpdir(), "b4-after-storage-"))
  cleanup.push(() =>
    rm(appRoot, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    }),
  )
  for (const [path, body] of Object.entries(files)) {
    await mkdir(dirname(join(appRoot, path)), { recursive: true })
    await writeFile(join(appRoot, path), body)
  }
  return appRoot
}

async function boot() {
  const appRoot = await writeApp()
  const server = await startRuntimeServer({
    appRoot,
    host: "127.0.0.1",
    port: 0,
  })
  cleanup.push(() => server.close())
  const threadId = crypto.randomUUID()
  const thread = `/threads/${threadId}`
  const sent: unknown[] = []
  const send = (path: string, body?: unknown, headers: Record<string, string> = {}) =>
    fetch(server.url + path, {
      method: body === undefined ? "GET" : "POST",
      signal: AbortSignal.timeout(90_000),
      headers: {
        "content-type": "application/json",
        accept: "text/event-stream",
        ...headers,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })

  /** Every journal fact a reconnecting Agent Protocol client can replay from the start. */
  const replay = async () => {
    const head = (await (await send(thread)).json()) as {
      metadata: { b4: { throughSeq: number } }
    }
    const response = await send(`${thread}/stream`, {
      since: 0,
      channels: ["values", "updates", "messages", "tools", "checkpoints", "lifecycle", "custom"],
    })
    const text = response.body!.pipeThrough(new TextDecoderStream()).getReader()
    let wire = ""
    expect(response.status).toBe(200)
    while (!wire.includes(`.${head.metadata.b4.throughSeq}\n`)) {
      const { done, value } = await text.read()
      if (done) break
      wire += value
    }
    await text.cancel()
    return wire
  }

  return {
    appRoot,
    threadId,
    /** One AG-UI turn. */
    async agui(content: string, route = "chat") {
      const message = { id: crypto.randomUUID(), role: "user", content }
      sent.push(message)
      const response = await send(`/agui/%2F${route}%23agent`, {
        threadId,
        runId: crypto.randomUUID(),
        messages: sent,
        context: [],
        tools: [],
        forwardedProps: {},
        state: {},
      })
      const wire = await response.text()
      expect(response.status, wire).toBe(200)
      const events = wire
        .split("\n")
        .filter((line) => line.startsWith("data: "))
        .map((line) => JSON.parse(line.slice(6)) as Event)
      return { wire, events, last: events.at(-1)! }
    },
    /** One Agent Protocol turn. */
    async protocol(content: string) {
      const response = await send("/runs/wait", {
        thread_id: threadId,
        agent_id: "/chat#agent",
        input: { messages: [{ role: "user", content }] },
      })
      const text = await response.text()
      expect(response.status, text).toBe(200)
      return JSON.parse(text) as {
        run: { status: string }
        messages?: readonly Message[]
      }
    },
    /** Add what the client holds after a turn, as a client that sends its whole history does. */
    echo: (message: Message) => sent.push(message),
    async messages() {
      const state = (await (await send(thread)).json()) as {
        messages: readonly Message[]
      }
      return state.messages.map(({ role, content }) => ({ role, content }))
    },
    /** Every read a client has, as the bytes it gets. */
    async reads({ settled = true } = {}): Promise<Record<string, string>> {
      const text = async (path: string, headers?: Record<string, string>) => {
        const response = await send(path, undefined, headers)
        const body = await response.text()
        expect(response.status, `${path} ${body}`).toBe(200)
        return body
      }
      const runs = (await (
        await send("/runs/search", { thread_id: threadId })
      ).json()) as readonly { run_id: string }[]
      return {
        thread: await text(thread),
        history: await text(`${thread}/history?limit=100`),
        snapshot: await text(thread, {
          "B4-Native-Thread-Id": encodeURIComponent(threadId),
        }),
        runs: JSON.stringify(runs),
        ...(settled && {
          waits: (await Promise.all(runs.map(({ run_id }) => text(`/runs/${run_id}/wait`)))).join(),
        }),
        replay: await replay(),
      }
    },
  }
}

const shown = (events: readonly Event[]) =>
  events
    .filter(({ type }) => type === "TEXT_MESSAGE_CONTENT")
    .map(({ delta }) => delta)
    .join("")

/** What the model was sent on its latest call. */
const modelRead = () => JSON.stringify(aimock.getRequests().at(-1)?.body?.messages)

/** Files under `.b4` that hold the text, plain or as the byte arrays checkpoints are saved in. */
async function onDisk(appRoot: string, text: string) {
  const root = join(appRoot, ".b4")
  const bytes = [...Buffer.from(text)].join(",")
  const found: string[] = []
  for (const name of await readdir(root, { recursive: true })) {
    const body = await readFile(join(root, name), "latin1").catch(() => "")
    if (body.includes(text) || body.includes(bytes)) found.push(name)
  }
  return found
}

/** The model's reply to a second turn that has `turnIndex` assistant messages before it. */
const secondTurn = (turnIndex: number) => ({
  match: { userMessage: "and now?", turnIndex },
  response: { content: "Second answer." },
})

describe.each(["agui", "protocol"] as const)("the next turn over %s", (next) => {
  it("keeps the replacement, and only that", async () => {
    aimock.addFixtures([
      ...script().user("key?").replies(`The key is ${SECRET}.`).build(),
      secondTurn(1),
    ])
    const app = await boot()
    const first = await app.agui("key?")
    expect(shown(first.events)).toBe(REDACTED)
    expect(first.last.type).toBe("RUN_FINISHED")
    expect(first.wire).not.toContain(SECRET)
    expect(JSON.stringify(first.last.result)).toContain(REDACTED)
    const turn = [
      { role: "user", content: "key?" },
      { role: "assistant", content: REDACTED },
    ]
    expect(await app.messages()).toEqual(turn)
    for (const [read, body] of Object.entries(await app.reads()))
      expect(body, read).not.toContain(SECRET)

    const second = await app[next]("and now?")
    expect(JSON.stringify(second)).toContain("Second answer.")
    expect(JSON.stringify(second)).not.toContain(SECRET)
    expect(modelRead()).toContain(REDACTED)
    expect(modelRead()).not.toContain(SECRET)
    expect(await app.messages()).toEqual([
      ...turn,
      { role: "user", content: "and now?" },
      { role: "assistant", content: "Second answer." },
    ])
    for (const [read, body] of Object.entries(await app.reads()))
      expect(body, read).not.toContain(SECRET)
    expect(await onDisk(app.appRoot, SECRET)).toEqual([])
    // The search does find text in saved checkpoints.
    expect(await onDisk(app.appRoot, REDACTED)).not.toEqual([])
  }, 120_000)

  it("keeps a rejection as the words the client was shown, and the thread still works", async () => {
    aimock.addFixtures([
      ...script().user("risky?").replies(`Do this: ${UNSAFE}.`).build(),
      secondTurn(1),
    ])
    const app = await boot()
    const first = await app.agui("risky?")
    expect(first.last).toMatchObject({
      type: "RUN_ERROR",
      code: "middleware_rejected",
      message: BLOCKED,
    })
    expect(first.wire).not.toContain(UNSAFE)
    const turn = [
      { role: "user", content: "risky?" },
      { role: "assistant", content: BLOCKED },
    ]
    expect(await app.messages()).toEqual(turn)
    const reads = await app.reads()
    for (const [read, body] of Object.entries(reads)) expect(body, read).not.toContain(UNSAFE)
    // A client that reloads the conversation gets the same error, not a generic one.
    expect(reads.snapshot).toContain("middleware_rejected")

    const second = await app[next]("and now?")
    expect(JSON.stringify(second)).toContain("Second answer.")
    expect(modelRead()).toContain(BLOCKED)
    expect(modelRead()).not.toContain(UNSAFE)
    expect(await app.messages()).toEqual([
      ...turn,
      { role: "user", content: "and now?" },
      { role: "assistant", content: "Second answer." },
    ])
    expect(await onDisk(app.appRoot, UNSAFE)).toEqual([])
  }, 120_000)

  it("keeps nothing the hook failed to check", async () => {
    aimock.addFixtures([
      ...script().user("break?").replies(`Oops ${THROWS}.`).build(),
      secondTurn(0),
    ])
    const log = vi.spyOn(console, "error").mockImplementation(() => {})
    cleanup.push(() => log.mockRestore())
    const app = await boot()
    const first = await app.agui("break?")
    expect(first.last).toMatchObject({
      type: "RUN_ERROR",
      message: "Run execution failed",
    })
    // The thread records that an answer was withheld, not a failure the model would read as its own words.
    expect(await app.messages()).toEqual([
      { role: "user", content: "break?" },
      { role: "assistant", content: "" },
    ])
    expect(log.mock.calls.filter(([line]) => String(line).includes("after hook"))).toEqual([
      [
        "B4.run middleware after hook failed on /chat: Error: (message withheld: it quotes the answer)",
      ],
    ])
    for (const [read, body] of Object.entries(await app.reads()))
      expect(body, read).not.toContain(THROWS)
    expect(JSON.stringify(await app[next]("and now?"))).toContain("Second answer.")
    expect(modelRead()).not.toContain(THROWS)
    expect(modelRead()).not.toContain("Run execution failed")
    expect(await onDisk(app.appRoot, THROWS)).toEqual([])
  }, 120_000)
})

it("keeps tool calls and the text before them, and one copy of the message it left alone", async () => {
  aimock.addFixtures(
    script().user("find x").callsTool("lookup", { q: "x" }).replies("Found it.").build(),
  )
  const app = await boot()
  const { events, last } = await app.agui("find x")
  expect(shown(events)).toBe("Found it.")
  expect(last).toMatchObject({
    type: "RUN_FINISHED",
    outcome: { type: "success" },
  })
  expect((await app.messages()).map(({ role, content }) => [role, content])).toEqual([
    ["user", "find x"],
    ["assistant", ""],
    ["tool", '"found x"'],
    ["assistant", "Found it."],
  ])
}, 120_000)

it("keeps a replacement made after a tool call, in the same turn", async () => {
  aimock.addFixtures(
    script().user("find x").callsTool("lookup", { q: "x" }).replies(`It is ${SECRET}.`).build(),
  )
  const app = await boot()
  await app.agui("find x")
  expect((await app.messages()).at(-1)).toEqual({
    role: "assistant",
    content: REDACTED,
  })
  for (const [read, body] of Object.entries(await app.reads()))
    expect(body, read).not.toContain(SECRET)
}, 120_000)

it("keeps an empty message when the hook suppressed the answer", async () => {
  aimock.addFixtures([...script().user("hush").replies("SILENCE please").build(), secondTurn(0)])
  const app = await boot()
  const { events, wire } = await app.agui("hush")
  expect(shown(events)).toBe("")
  expect(wire).not.toContain("SILENCE")
  expect(await app.messages()).toEqual([
    { role: "user", content: "hush" },
    { role: "assistant", content: "" },
  ])
  expect(shown((await app.agui("and now?")).events)).toBe("Second answer.")
}, 120_000)

it("keeps what the hook added or refused after a returnDirect tool ended the run", async () => {
  const shows = (user: string) => script().user(user).callsTool("show", { text: "it" }).build()
  aimock.addFixtures([...shows("show only"), ...shows("show and add"), ...shows("show and refuse")])
  const silent = await boot()
  const quiet = await silent.agui("show only")
  expect(quiet.last.type).toBe("RUN_FINISHED")
  expect((await silent.messages()).at(-1)).toMatchObject({
    role: "tool",
    content: '"shown it"',
  })

  const added = await boot()
  const { events } = await added.agui("show and add")
  expect(shown(events)).toBe("Added by the hook.")
  expect((await added.messages()).slice(-2)).toEqual([
    { role: "tool", content: '"shown it"' },
    { role: "assistant", content: "Added by the hook." },
  ])

  const refused = await boot()
  expect((await refused.agui("show and refuse")).last).toMatchObject({
    type: "RUN_ERROR",
    message: BLOCKED,
  })
  expect((await refused.messages()).at(-1)).toEqual({
    role: "assistant",
    content: BLOCKED,
  })
}, 120_000)

it("keeps the same outcomes on a host that opens its own stores per request", async () => {
  aimock.addFixtures([
    ...script().user("key?").replies(`The key is ${SECRET}.`).build(),
    { match: { userMessage: "risky?", turnIndex: 1 }, response: { content: UNSAFE } },
    { match: { userMessage: "break?", turnIndex: 2 }, response: { content: `Oops ${THROWS}.` } },
    { match: { userMessage: "and now?", turnIndex: 2 }, response: { content: "Second answer." } },
  ])
  const log = vi.spyOn(console, "error").mockImplementation(() => {})
  cleanup.push(() => log.mockRestore())
  const checkpointer = new MemorySaver()
  const threadsStore = memoryThreadsStore().store
  const handler = await createRuntimeFetchHandler({
    appRoot: await writeApp(),
    requestStores: () => ({
      checkpointer,
      threadsStore,
      permissionsStore: fakePermissionsStore(),
      memoryStore: fakeMemoryStore(),
    }),
  })
  cleanup.push(() => handler.close())
  const turn = async (content: string) => {
    const response = await handler.fetch(
      new Request("http://localhost/agui/%2Fchat%23agent", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "text/event-stream" },
        body: JSON.stringify({
          threadId: "own-stores",
          runId: crypto.randomUUID(),
          messages: [{ id: crypto.randomUUID(), role: "user", content }],
          context: [],
          tools: [],
          forwardedProps: {},
          state: {},
        }),
      }),
    )
    return await response.text()
  }
  const replaced = await turn("key?")
  expect(replaced).toContain("RUN_FINISHED")
  expect(replaced).not.toContain(SECRET)
  expect(await turn("risky?")).toContain(BLOCKED)
  const threw = await turn("break?")
  expect(threw).toContain('"message":"Run execution failed"')
  expect(threw).not.toContain(THROWS)
  expect(await turn("and now?")).toContain("Second answer.")
  expect(modelRead()).toContain(REDACTED)
  expect(modelRead()).toContain(BLOCKED)
  const saved = JSON.stringify([checkpointer.storage, checkpointer.writes], (_key, value) =>
    value instanceof Uint8Array ? new TextDecoder().decode(value) : value,
  )
  expect(saved).toContain(REDACTED)
  expect(saved).not.toContain(SECRET)
  expect(saved).not.toContain(UNSAFE)
  // Includes the turn's own record of how it ended.
  expect(saved).toContain("Run execution failed")
  expect(saved).not.toContain(THROWS)
}, 120_000)

it("keeps one copy when a client sends the streamed answer back", async () => {
  aimock.addFixtures([
    ...script().user("key?").replies(`The key is ${SECRET}.`).build(),
    secondTurn(1),
  ])
  const app = await boot()
  const { events, last } = await app.agui("key?")
  const streamed = events.find(({ type }) => type === "TEXT_MESSAGE_START")?.messageId as string
  const [, saved] = (last.result as { messages: Message[] }).messages
  // AG-UI numbers every streamed message itself, and a reload repeats those numbers.
  expect(streamed).not.toBe(saved?.id)
  const reads = await app.reads()
  expect(reads.snapshot).toContain(streamed)
  // The run's own record names the message the thread saved.
  expect(reads.replay).toMatch(new RegExp(`"message-start","id":"${saved?.id}"`))

  app.echo({ id: streamed, role: "assistant", content: REDACTED })
  await app.agui("and now?")
  expect((await app.messages()).map(({ content }) => content)).toEqual([
    "key?",
    REDACTED,
    "and now?",
    "Second answer.",
  ])
}, 120_000)

it("leaves reasoning out of the saved message, but not out of the run's events", async () => {
  aimock.addFixtures([
    {
      match: { userMessage: "key?" },
      // The mock streams `reasoning`; the fixture type doesn't list it.
      response: {
        content: `The key is ${SECRET}.`,
        ...{ reasoning: "Thinking about it." },
      },
    },
  ])
  const app = await boot()
  const { events, wire } = await app.agui("key?", "think")
  expect(shown(events)).toBe(REDACTED)
  expect(wire).toContain("Thinking about it.")
  const { thread, snapshot, replay } = await app.reads()
  expect(JSON.stringify(JSON.parse(thread ?? "").messages)).not.toContain("Thinking")
  expect(snapshot).toContain("Thinking about it.")
  expect(replay).toContain("Thinking about it.")
}, 120_000)

/** A turn against a host that opens its own stores per request. */
async function ownStores() {
  const checkpointer = new MemorySaver()
  const threadsStore = memoryThreadsStore().store
  const handler = await createRuntimeFetchHandler({
    appRoot: await writeApp(),
    requestStores: () => ({
      checkpointer,
      threadsStore,
      permissionsStore: fakePermissionsStore(),
      memoryStore: fakeMemoryStore(),
    }),
  })
  cleanup.push(() => handler.close())
  return async (route: string, content: string) => {
    const response = await handler.fetch(
      new Request(`http://localhost/agui/%2F${route}%23agent`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "text/event-stream" },
        body: JSON.stringify({
          threadId: `own-${route}`,
          runId: crypto.randomUUID(),
          messages: [{ id: crypto.randomUUID(), role: "user", content }],
          context: [],
          tools: [],
          forwardedProps: {},
          state: {},
        }),
      }),
    )
    const wire = await response.text()
    const events = wire
      .split("\n")
      .filter((line) => line.startsWith("data: "))
      .map((line) => JSON.parse(line.slice(6)) as Event)
    return { wire, events, last: events.at(-1)! }
  }
}

describe.each([
  { route: "raw", before: [] },
  { route: "steps", before: [{ role: "assistant", content: "Looking." }] },
])("an agent route that exports its own graph: $route", ({ route, before }) => {
  it.each([
    { asked: "key?", original: SECRET, kept: REDACTED, error: undefined },
    { asked: "risky?", original: UNSAFE, kept: BLOCKED, error: BLOCKED },
    { asked: "break?", original: THROWS, kept: "", error: "Run execution failed" },
    { asked: "hush", original: "SILENCE", kept: "", error: undefined },
  ])(
    "keeps what the hook decided on $asked",
    async ({ asked, original, kept, error }) => {
      const log = vi.spyOn(console, "error").mockImplementation(() => {})
      cleanup.push(() => log.mockRestore())
      const app = await boot()
      const first = await app.agui(asked, route)
      expect(first.wire).not.toContain(original)
      if (error === undefined) {
        expect(first.last.type).toBe("RUN_FINISHED")
        const { messages } = first.last.result as { messages: Message[] }
        expect(messages.at(-1)).toMatchObject({ role: "assistant", content: kept })
      } else expect(first.last).toMatchObject({ type: "RUN_ERROR", message: error })
      const turn = [
        { role: "user", content: asked },
        ...before,
        { role: "assistant", content: kept },
      ]
      expect(await app.messages()).toEqual(turn)
      for (const [read, body] of Object.entries(await app.reads()))
        expect(body, read).not.toContain(original)
      expect(await onDisk(app.appRoot, original)).toEqual([])
      if (kept) expect(await onDisk(app.appRoot, kept)).not.toEqual([])

      // The graph reads the decision on the next turn, and the thread takes one.
      const second = await app.agui("and now?", route)
      expect(second.last.type).toBe("RUN_FINISHED")
      const seen = [...turn, { role: "user", content: "and now?" }, ...before]
      expect(await app.messages()).toEqual([
        ...seen,
        { role: "assistant", content: `I read: ${seen.map(({ content }) => content).join(" | ")}` },
      ])
    },
    120_000,
  )
})

it("gives a changed answer the id the graph gave the original", async () => {
  const app = await boot()
  const { last } = await app.agui("key?", "steps")
  const { messages } = last.result as { messages: Message[] }
  expect(messages.map(({ content }) => content)).toEqual(["key?", "Looking.", REDACTED])
  const { replay, thread } = await app.reads()
  const id = messages.at(-1)?.id as string
  expect(id).toBeTruthy()
  expect((JSON.parse(thread ?? "") as { messages: Message[] }).messages.at(-1)?.id).toBe(id)
  expect(replay).toContain(id)
}, 120_000)

it("never shows the original while the hook is deciding", async () => {
  const app = await boot()
  // The hook waits here until the thread has been read.
  let read: () => void = () => {}
  const deciding = new Promise<void>((resolve) => {
    Object.assign(globalThis, {
      b4AfterGate: () => {
        resolve()
        return new Promise<void>((done) => {
          read = done
        })
      },
    })
  })
  cleanup.push(() => Reflect.deleteProperty(globalThis, "b4AfterGate"))
  const turn = app.agui("key?", "steps")
  await deciding
  const during = await app.reads({ settled: false })
  const saved = await onDisk(app.appRoot, SECRET)
  read()
  await turn
  // The turn is visible, and the answer isn't.
  expect(during.thread).toContain("key?")
  for (const [name, body] of Object.entries(during)) expect(body, name).not.toContain(SECRET)
  expect(saved).toEqual([])
}, 120_000)

it("saves no undecided answer when a graph fails after writing it", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {})
  cleanup.push(() => log.mockRestore())
  const app = await boot()
  const { last, wire } = await app.agui("fail later", "steps")
  expect(last).toMatchObject({ type: "RUN_ERROR", message: "Run execution failed" })
  expect(wire).not.toContain(UNSAFE)
  expect((await app.messages()).at(-1)).toEqual({ role: "assistant", content: "" })
  for (const [read, body] of Object.entries(await app.reads()))
    expect(body, read).not.toContain(UNSAFE)
  expect(await onDisk(app.appRoot, UNSAFE)).toEqual([])
}, 120_000)

it("asks about a graph that ended without an answer, and can add or refuse one", async () => {
  const added = await boot()
  const { last } = await added.agui("show and add", "quiet")
  const turn = [
    { role: "user", content: "show and add" },
    { role: "assistant", content: "Added by the hook." },
  ]
  expect((last.result as { messages: Message[] }).messages).toMatchObject(turn)
  expect(await added.messages()).toEqual(turn)
  expect((await added.agui("go on", "quiet")).last.type).toBe("RUN_FINISHED")
  expect(await added.messages()).toEqual([...turn, { role: "user", content: "go on" }])

  const refused = await boot()
  expect((await refused.agui("refuse", "quiet")).last).toMatchObject({ message: BLOCKED })
  expect((await refused.messages()).at(-1)).toEqual({ role: "assistant", content: BLOCKED })
  expect((await refused.agui("go on", "quiet")).last.type).toBe("RUN_FINISHED")
}, 120_000)

it("decides the result of a plain function, whose messages no thread keeps", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {})
  cleanup.push(() => log.mockRestore())
  const app = await boot()
  const own = await ownStores()
  for (const turn of [
    (content: string) => app.agui(content, "plain"),
    (content: string) => own("plain", content),
  ]) {
    const replaced = await turn("key?")
    expect(replaced.wire).not.toContain(SECRET)
    expect(shown(replaced.events)).toBe(REDACTED)
    expect(replaced.last).toMatchObject({ type: "RUN_FINISHED" })
    expect(JSON.stringify(replaced.last.result)).toContain(REDACTED)
    expect(JSON.stringify(replaced.last.result)).toContain('"other":"kept"')
    const refused = await turn("risky?")
    expect(refused.last).toMatchObject({ type: "RUN_ERROR", message: BLOCKED })
    expect(refused.wire).not.toContain(UNSAFE)
    const threw = await turn("break?")
    expect(threw.last).toMatchObject({ type: "RUN_ERROR", message: "Run execution failed" })
    expect(threw.wire).not.toContain(THROWS)
    const kept = await turn("go on")
    expect(kept.last.type).toBe("RUN_FINISHED")
    expect(JSON.stringify(kept.last.result)).toContain("I read: go on")
  }
  const reads = await app.reads()
  expect((JSON.parse(reads.thread ?? "") as { messages?: Message[] }).messages ?? []).toEqual([])
  for (const [read, body] of Object.entries(reads))
    for (const original of [SECRET, UNSAFE, THROWS]) expect(body, read).not.toContain(original)
  for (const original of [SECRET, UNSAFE, THROWS])
    expect(await onDisk(app.appRoot, original)).toEqual([])
}, 120_000)

it("streams and returns one answer for a graph on a host that opens its own stores", async () => {
  const turn = await ownStores()
  const answer = async (content: string) => {
    const { events, last } = await turn("model", content)
    const { messages } = last.result as { messages: { kwargs?: Message; content?: unknown }[] }
    const final = messages.at(-1)
    return { shown: shown(events), saved: final?.kwargs?.content ?? final?.content }
  }
  expect(await answer("key?")).toEqual({ shown: REDACTED, saved: REDACTED })
  expect(await answer("fine")).toEqual({ shown: "I read: fine", saved: "I read: fine" })
  // What streamed was a draft. The client gets the message the run ended on.
  expect(await answer("edit")).toEqual({ shown: "edited", saved: "edited" })
  const refused = await turn("model", "risky?")
  expect(refused.last).toMatchObject({ type: "RUN_ERROR", message: BLOCKED })
  expect(refused.wire).not.toContain(UNSAFE)
}, 120_000)

it("checks and delivers the text a graph streamed when its messages end without an answer", async () => {
  const turn = await ownStores()
  const kept = await turn("aside", "fine")
  expect(shown(kept.events)).toBe("I read: fine")
  expect(kept.last.type).toBe("RUN_FINISHED")
  const replaced = await turn("aside", "key?")
  expect(shown(replaced.events)).toBe(REDACTED)
  expect(JSON.stringify((replaced.last.result as { messages: unknown }).messages)).toContain(
    REDACTED,
  )
  const refused = await turn("aside", "risky?")
  expect(refused.last).toMatchObject({ type: "RUN_ERROR", message: BLOCKED })
  expect(refused.wire).not.toContain(UNSAFE)
}, 120_000)

it("logs when a failed graph's steps can't be saved", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {})
  cleanup.push(() => log.mockRestore())
  const abandon = vi
    .spyOn(AnswerWithholdingSaver.prototype, "abandon")
    .mockRejectedValue(new TypeError("no room"))
  cleanup.push(() => abandon.mockRestore())
  const app = await boot()
  const { last } = await app.agui("fail later", "steps")
  expect(last).toMatchObject({ type: "RUN_ERROR", message: "Run execution failed" })
  expect(log.mock.calls.map(([line]) => line)).toContain(
    "B4.run could not save the steps of a failed run on /steps#agent: TypeError: no room",
  )
}, 120_000)

it("does not write into a graph's own checkpointer, or change only half of what it returns", async () => {
  // The default storage refuses the route before it runs.
  const app = await boot()
  await expect(app.agui("key?", "own")).rejects.toThrow("not_supported")
  const turn = await ownStores()
  const { last } = await turn("own", "key?")
  expect(last.type).toBe("RUN_FINISHED")
  expect(JSON.stringify(last.result)).toContain(SECRET)
}, 120_000)
