import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { MemorySaver } from "@langchain/langgraph"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createRuntimeFetchHandler } from "../src/lib/dev/runtime-fetch-handler.ts"
import { startRuntimeServer } from "../src/lib/dev/runtime-server.ts"
import { AnswerWithholdingSaver } from "../src/lib/runtime/answer-withholding-saver.ts"
import {
  fakeMemoryStore,
  fakePermissionsStore,
  memoryThreadsStore,
} from "./helpers/fetch-entry-fixture.ts"

/**
 * `after: { routes, run }`: a route outside the list gets what an app with no
 * `after` hook gets, over real servers. The model is a local HTTP server that
 * can stop half way through its answer.
 */

const ANSWER = "Hello there."
const CHECKED = "[checked]"

const agentRoute = `import { agent } from "@b4run/sdk"
export default agent({ model: "gpt-5.4-mini", systemPrompt: "Answer." })
`
/** Answers, then does slow work that a client may want to watch. */
const graphRoute = `import { AIMessage } from "@langchain/core/messages"
import { MessagesAnnotation, StateGraph } from "@langchain/langgraph"
export const agent = new StateGraph(MessagesAnnotation)
  .addNode("answer", () => ({ messages: [new AIMessage(${JSON.stringify(ANSWER)})] }))
  .addNode("slow", async () => { await globalThis.b4SlowNode?.(); return {} })
  .addEdge("__start__", "answer")
  .addEdge("answer", "slow")
  .addEdge("slow", "__end__")
  .compile()
`
const plainRoute = `export const agent = {
  invoke: async ({ messages }) => ({
    messages: [...messages, { role: "assistant", content: ${JSON.stringify(ANSWER)} }],
  }),
}
`

const files: Record<string, string> = {
  "b4.config.ts": "export default {}\n",
  "package.json": '{ "name": "after-routes-fixture", "type": "module" }\n',
  "src/app/chat/index.ts": agentRoute,
  "src/app/open/index.ts": agentRoute,
  "src/app/support/[tenant]/index.ts": plainRoute,
  "src/app/jobs/[tenant]/index.ts": plainRoute,
  "src/app/graph/index.ts": graphRoute,
  "src/app/long/index.ts": graphRoute,
  // Calls its subagent, which answers; then it answers itself.
  "src/app/lead/index.ts": agentRoute,
  "src/app/lead/subagents/helper/index.ts": agentRoute.replace(
    "model:",
    'description: "Helps.", model:',
  ),
  "src/app/flow/index.ts": `export async function workflow() { return { done: true } }\n`,
}

const HOOK = `(run) => {
    (globalThis.b4Asked ??= []).push(run.routeId)
    return { finalMessage: ${JSON.stringify(CHECKED)} }
  }`
const middleware = (after: string | undefined) => `import { allow } from "@b4run/sdk"
export default { handle: () => allow({}), ${after === undefined ? "" : `after: ${after},`} }
`
const LISTED = `{ routes: ["/chat", "/graph", "/support/[tenant]"], run: ${HOOK} }`

const shared = globalThis as {
  b4Asked?: string[]
  b4SlowNode?: () => Promise<void>
}
const cleanup: Array<() => Promise<unknown> | unknown> = []
/** When set, the model stops after its first token until this settles. */
let modelPause: Promise<void> | undefined

beforeEach(async () => {
  shared.b4Asked = []
  modelPause = undefined
  const model = createServer(async (request, response) => {
    let asked = ""
    for await (const chunk of request) asked += chunk
    response.writeHead(200, { "content-type": "text/event-stream" })
    const send = (delta: object, finish: string | null = null) =>
      response.write(
        `data: ${JSON.stringify({
          id: "c1",
          object: "chat.completion.chunk",
          created: 1,
          model: "gpt-5.4-mini",
          choices: [{ index: 0, delta, finish_reason: finish }],
        })}\n\n`,
      )
    if (asked.includes('"name":"task"') && !asked.includes('"role":"tool"')) {
      const call = { name: "task", arguments: '{"subagent":"helper","input":"help"}' }
      send({
        role: "assistant",
        tool_calls: [{ index: 0, id: "t1", type: "function", function: call }],
      })
      send({}, "tool_calls")
      return response.end("data: [DONE]\n\n")
    }
    send({ role: "assistant", content: "Hello " })
    await modelPause
    send({ content: "there." })
    send({}, "stop")
    response.end("data: [DONE]\n\n")
  })
  await new Promise<void>((resolve) => model.listen(0, "127.0.0.1", resolve))
  cleanup.push(
    () =>
      new Promise((resolve) => {
        model.close(resolve)
        model.closeAllConnections()
      }),
  )
  vi.stubEnv("OPENAI_BASE_URL", `http://127.0.0.1:${(model.address() as AddressInfo).port}/v1`)
  vi.stubEnv("OPENAI_API_KEY", "test-not-used")
})
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close()
  vi.unstubAllEnvs()
  delete shared.b4Asked
  delete shared.b4SlowNode
})

async function writeApp(after: string | undefined) {
  const appRoot = await mkdtemp(join(tmpdir(), "b4-after-routes-"))
  cleanup.push(() => rm(appRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))
  for (const [path, body] of Object.entries({
    ...files,
    "src/middleware.ts": middleware(after),
  })) {
    await mkdir(dirname(join(appRoot, path)), { recursive: true })
    await writeFile(join(appRoot, path), body)
  }
  return appRoot
}

type Send = (path: string, init?: RequestInit) => Promise<Response>

async function durable(after: string | undefined): Promise<Send> {
  const appRoot = await writeApp(after)
  const server = await startRuntimeServer({ appRoot, host: "127.0.0.1", port: 0 })
  cleanup.push(() => server.close())
  return (path, init) => fetch(server.url + path, { signal: AbortSignal.timeout(60_000), ...init })
}

async function perRequestStores(after: string | undefined): Promise<Send> {
  const stores = {
    checkpointer: new MemorySaver(),
    threadsStore: memoryThreadsStore().store,
    permissionsStore: fakePermissionsStore(),
    memoryStore: fakeMemoryStore(),
  }
  const handler = await createRuntimeFetchHandler({
    appRoot: await writeApp(after),
    requestStores: () => stores,
  })
  cleanup.push(() => handler.close())
  return (path, init) => handler.fetch(new Request(`http://localhost${path}`, init))
}

const run = (send: Send, agentId: string, threadId: string = crypto.randomUUID()) =>
  send(`/agui/${encodeURIComponent(agentId)}`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "text/event-stream" },
    body: JSON.stringify({
      threadId,
      runId: crypto.randomUUID(),
      messages: [{ id: crypto.randomUUID(), role: "user", content: "hi" }],
      context: [],
      tools: [],
      forwardedProps: {},
      state: {},
    }),
  })

/** The wire with every minted id replaced by the order it first appeared in. */
function stableIds(wire: string) {
  const seen: string[] = []
  return wire
    .replace(/"(timestamp|created_at)":("[^"]*"|\d+)/g, '"$1":0')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (id) => {
      if (!seen.includes(id)) seen.push(id)
      return `<id ${seen.indexOf(id)}>`
    })
}

/** A promise, and the function that settles it. Settled on cleanup, so no test can hang a server. */
function gate() {
  let open = () => {}
  const promise = new Promise<void>((resolve) => {
    open = resolve
  })
  cleanup.push(() => open())
  return { promise, open: () => open() }
}

const lanes = [
  { lane: "the default storage", boot: durable },
  { lane: "stores opened per request", boot: perRequestStores },
]

describe.each(lanes)("after: { routes, run } on $lane", ({ boot }) => {
  it("sends an unlisted route exactly what an app with no after hook sends", async () => {
    const withoutHook = await boot(undefined)
    const send = await boot(LISTED)
    for (const agentId of ["/open#agent", "/long#agent", "/jobs/acme#agent", "/flow#workflow"]) {
      const expected = stableIds(await (await run(withoutHook, agentId)).text())
      expect(expected, agentId).toContain("RUN_FINISHED")
      expect(stableIds(await (await run(send, agentId)).text()), agentId).toBe(expected)
    }
    expect(shared.b4Asked).toEqual([])
  }, 120_000)

  it("runs the hook on a listed route, by its registered id", async () => {
    const send = await boot(LISTED)
    for (const agentId of ["/chat#agent", "/graph#agent", "/support/acme#agent"]) {
      const wire = await (await run(send, agentId)).text()
      expect(wire, agentId).toContain(CHECKED)
      expect(wire, agentId).not.toContain(ANSWER)
    }
    expect(shared.b4Asked).toEqual(["/chat", "/graph", "/support/[tenant]"])
  }, 120_000)

  it("runs a plain after function on every route", async () => {
    const send = await boot(HOOK)
    for (const agentId of ["/chat#agent", "/open#agent", "/long#agent", "/jobs/acme#agent"])
      expect(await (await run(send, agentId)).text(), agentId).toContain(CHECKED)
    expect(shared.b4Asked).toEqual(["/chat", "/open", "/long", "/jobs/[tenant]"])
  }, 120_000)

  it("goes by the route the run was sent to, not by the subagents it calls", async () => {
    const list = (route: string) => `{ routes: ["${route}"], run: ${HOOK} }`
    const child = await (
      await run(await boot(list("/lead/subagents/helper")), "/lead#agent")
    ).text()
    expect(child).toContain('"toolCallName":"task"')
    expect(child).toContain("RUN_FINISHED")
    expect(shared.b4Asked).toEqual([])
    const parent = await (await run(await boot(list("/lead")), "/lead#agent")).text()
    expect(parent).toContain(CHECKED)
    expect(shared.b4Asked).toEqual(["/lead"])
  }, 120_000)

  it("streams an unlisted agent's text while the model is still writing", async () => {
    const send = await boot(LISTED)
    const pause = gate()
    modelPause = pause.promise
    const reader = (await run(send, "/open#agent"))
      .body!.pipeThrough(new TextDecoderStream())
      .getReader()
    let wire = ""
    while (!wire.includes('"delta":"Hello "')) {
      const { done, value } = await reader.read()
      if (done) break
      wire += value
    }
    expect(wire).toContain('"delta":"Hello "')
    expect(wire).not.toContain("there.")
    pause.open()
    for (let next = await reader.read(); !next.done; next = await reader.read()) wire += next.value
    expect(wire).toContain("RUN_FINISHED")
  }, 60_000)
})

it("shows an unlisted graph's steps as they happen, and a listed graph's only at the end", async () => {
  const withhold = vi.spyOn(AnswerWithholdingSaver.prototype, "put")
  cleanup.push(() => withhold.mockRestore())
  // The second app decides the same thing inside the hook, which is too late to stop the holding.
  const [send, sendByHook] = [
    await durable(LISTED),
    await durable(`async (run) => run.routeId === "/long" ? undefined : { finalMessage: "x" }`),
  ]
  /** What a second client reads while the graph works on after its answer. */
  const midRun = async (send: Send, agentId: string, settled: (thread: string) => void) => {
    const slow = gate()
    const reached = gate()
    shared.b4SlowNode = () => {
      reached.open()
      return slow.promise
    }
    const threadId = crypto.randomUUID()
    const wire = run(send, agentId, threadId).then((response) => response.text())
    await reached.promise
    const read = async () => await (await send(`/threads/${threadId}`)).text()
    await vi.waitFor(async () => settled(await read()), { timeout: 10_000, interval: 50 })
    const during = await read()
    slow.open()
    expect(await wire).toContain("RUN_FINISHED")
    return { during, after: await read() }
  }

  const free = await midRun(send, "/long#agent", (thread) => expect(thread).toContain(ANSWER))
  expect(free.after).toContain(ANSWER)
  expect(withhold).not.toHaveBeenCalled()

  const held = await midRun(send, "/graph#agent", (thread) => expect(thread).toContain('"hi"'))
  expect(held.during).not.toContain(ANSWER)
  expect(held.after).toContain(CHECKED)
  expect(held.after).not.toContain(ANSWER)
  expect(withhold).toHaveBeenCalled()

  const late = await midRun(sendByHook, "/long#agent", (thread) => expect(thread).toContain('"hi"'))
  expect(late.during).not.toContain(ANSWER)
  expect(late.after).toContain(ANSWER)
}, 120_000)

describe("a routes list that is wrong", () => {
  it.each([
    [`{ routes: ["/chat", "/suport/[tenant]"], run: ${HOOK} }`, '"/suport/[tenant]"'],
    // The address a caller uses is not the registered id.
    [`{ routes: ["/support/acme"], run: ${HOOK} }`, '"/support/acme"'],
    [`{ routes: [], run: ${HOOK} }`, "after.routes is empty"],
    [`{ routes: "/chat", run: ${HOOK} }`, "after.routes must be an array of route ids"],
    [`{ run: ${HOOK} }`, "after.routes must be an array of route ids"],
    [`{ routes: ["/chat"] }`, "after.run must be a function"],
    [`"/chat"`, "after must be a function"],
  ])("fails startup: %s", async (after, message) => {
    for (const { boot } of lanes) {
      const error = await boot(after).then(
        () => undefined,
        (thrown: unknown) => thrown as Error,
      )
      expect(error).toMatchObject({ code: "B4_E1012" })
      expect(error?.message).toContain(message)
    }
  })

  it("names the routes that exist", async () => {
    await expect(durable(`{ routes: ["/nope"], run: ${HOOK} }`)).rejects.toThrow(
      "Registered routes: /chat, /flow, /graph, /jobs/[tenant], /lead, /lead/subagents/helper, /long, /open, /support/[tenant]",
    )
  })
})
