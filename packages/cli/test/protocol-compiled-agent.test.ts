import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import type { B4Thread } from "@b4run/sdk/agent-protocol"
import { afterEach, expect, it } from "vitest"
import { startRuntimeServer } from "../src/lib/dev/runtime-server.ts"

const graph = `
import { Annotation, MemorySaver, StateGraph } from "@langchain/langgraph"
const state = Annotation.Root({
  messages: Annotation({ reducer: (a,b) => [...(a ?? []), ...(b ?? [])], default: () => [] }),
  visits: Annotation({ reducer: (a,b) => a + b, default: () => 0 }),
})
export const agent = new StateGraph(state)
  .addNode("echo", (s) => ({ messages: s.messages, visits: 1 }))
  .addEdge("__start__", "echo")
  .addEdge("echo", "__end__")
  .compile()
`

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

async function fixture() {
  const appRoot = await mkdtemp(join(import.meta.dirname, "../.protocol-compiled-"))
  cleanups.push(() => rm(appRoot, { recursive: true, force: true, maxRetries: 5 }))
  await writeFile(join(appRoot, "package.json"), '{"type":"module"}')
  await writeFile(join(appRoot, "b4.config.ts"), "export default {}")
  for (const [name, source] of Object.entries({
    echo: graph,
    "hello/[tenant]": `
      export const agent = {
        async invoke(input, config) {
          return {
            name: input.messages.at(-1).content,
            tenant: config.configurable.tenant,
            ownsSaver: "__pregel_checkpointer" in config.configurable,
          }
        }
      }
    `,
    own: graph.replace(".compile()", ".compile({ checkpointer: new MemorySaver() })"),
    chat: 'import {agent} from "@b4run/sdk"; export default agent({model:"gpt-5-mini",systemPrompt:"Hello."})',
  })) {
    const route = join(appRoot, "src/app", name)
    await mkdir(route, { recursive: true })
    await writeFile(join(route, "index.ts"), source)
  }
  await writeFile(
    join(appRoot, "src/middleware.ts"),
    `
    export default request => request.headers["x-visitor"] === "alice"
      ? { action: "continue" }
      : { action: "reject", status: 403, body: { error: "denied" } }
  `,
  )
  const boot = () => startRuntimeServer({ appRoot, port: 0, host: "127.0.0.1" })
  let server = await boot()
  cleanups.push(() => server.close())
  return {
    restart: async () => {
      await server.close()
      server = await boot()
    },
    send: (
      path: string,
      body?: unknown,
      method = body === undefined ? "GET" : "POST",
      visitor = "alice",
    ) =>
      fetch(server.url + path, {
        method,
        signal: AbortSignal.timeout(10000),
        headers: { "content-type": "application/json", "x-visitor": visitor },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
  }
}

it("runs a plain agent with the authored message and route parameters, without saver access", async () => {
  const { send } = await fixture()
  const result = await send("/runs/wait", {
    agent_id: "/hello/[tenant]#agent",
    input: { name: "Ada", tenant: "example" },
  })
  expect(await result.json()).toMatchObject({
    run: { status: "success" },
    values: { name: "Ada", tenant: "example", ownsSaver: false },
  })
  // A filled-in address decides the value, whatever the input says.
  const addressed = await send("/runs/wait", {
    agent_id: "/hello/acme#agent",
    input: { name: "Ada", tenant: "example" },
  })
  expect(await addressed.json()).toMatchObject({ values: { name: "Ada", tenant: "acme" } })
}, 30000)

it("publishes controls and schemas only for the materialized descriptor", async () => {
  const { send } = await fixture()
  const path = "/agents/%2Fecho%23agent"
  expect((await send(path, undefined, "GET", "bob")).status).toBe(404)
  const agent = await (await send(path)).json()
  expect(agent).toMatchObject({
    capabilities: {
      "ap.io.messages": false,
      "run.b4.controls": { injection: false, stateEdit: false, copy: false, fork: false },
    },
    metadata: { b4: { schemas: { recovery: expect.any(Object) } } },
  })
  expect(agent).not.toHaveProperty(["capabilities", "run.b4.permissions"])
  expect(await (await send(`${path}/schemas`)).json()).toEqual({
    agent_id: "/echo#agent",
    input_schema: {},
    output_schema: {},
  })
  expect(await (await send("/agents/%2Fchat%23agent")).json()).toMatchObject({
    capabilities: { "ap.io.messages": true },
    metadata: {
      b4: {
        schemas: {
          injectionInput: expect.any(Object),
          stateEdit: expect.any(Object),
          recovery: expect.any(Object),
        },
        limits: { inbox: { entries: 128, bytes: 1048576, textBytes: 65536 } },
      },
    },
  })
}, 30000)

it("reopens a raw StateGraph checkpoint under the original authority and refuses foreign savers", async () => {
  const { send, restart } = await fixture()
  const thread_id = crypto.randomUUID()
  const path = `/threads/${thread_id}`
  const messages = [{ role: "user", content: "hello" }]
  const body = { thread_id, agent_id: "/echo#agent", input: { messages } }
  expect((await send("/threads", { thread_id })).status).toBe(200)
  expect((await send("/runs/wait", body, "POST", "bob")).status).toBe(404)
  expect((await send("/runs/wait", { ...body, agent_id: "/own#agent" })).status).toBe(422)
  expect((await send("/runs/wait", { ...body, messages })).status).toBe(422)
  expect(await (await send("/runs/search", { thread_id })).json()).toEqual([])
  const result = await (await send("/runs/wait", body)).json()
  expect(result).toMatchObject({
    run: { status: "success" },
    values: { visits: 1 },
    messages: [...messages, ...messages],
  })
  const before = (await (await send(path)).json()) as B4Thread
  expect(before.metadata.b4.checkpoint?.checkpoint_id).toBeTruthy()
  expect(before.messages).toEqual([...messages, ...messages])
  await restart()
  expect((await send(path, undefined, "GET", "bob")).status).toBe(404)
  expect(await (await send(path)).json()).toMatchObject({
    values: { visits: 1 },
    messages: before.messages,
    metadata: { b4: { checkpoint: before.metadata.b4.checkpoint } },
  })
  expect((await send(path, { messages }, "PATCH")).status).toBe(422)
  expect((await send(`${path}/copy`, undefined, "POST")).status).toBe(422)
  const commands = `${path}/commands`
  const answer = await send(commands, {
    id: 1,
    method: "input.respond",
    params: { namespace: [], interruptId: "perm-nonexistent", response: { decision: "once" } },
  })
  expect(await answer.json()).toMatchObject({ type: "error", id: 1, error: "no_such_interrupt" })
  const fork = await send(commands, {
    id: 2,
    method: "state.fork",
    params: { checkpointId: before.metadata.b4.checkpoint?.checkpoint_id },
  })
  expect(await fork.json()).toMatchObject({ type: "error", id: 2, error: "not_supported" })
  expect(await (await send("/threads/search", {})).json()).toHaveLength(1)
  expect(await (await send("/runs/wait", body)).json()).toMatchObject({
    run: { status: "success" },
    values: { visits: 2 },
  })
}, 30000)
