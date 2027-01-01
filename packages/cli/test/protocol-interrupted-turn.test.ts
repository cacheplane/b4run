import { fork } from "node:child_process"
import { once } from "node:events"
import { readFileSync } from "node:fs"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import type { B4Thread } from "@b4run/sdk/agent-protocol"
import { BaseChatModel } from "@langchain/core/language_models/chat_models"
import { AIMessage, type BaseMessage } from "@langchain/core/messages"
import type { ChatResult } from "@langchain/core/outputs"
import { afterEach, describe, expect, it, vi } from "vitest"
import { createAimock } from "../../testing/dist/aimock-runner.js"
import { script } from "../../testing/dist/fixture-builder.js"
import { startRuntimeServer } from "../src/lib/dev/runtime-server.ts"

const AGENT = "/chat#agent"
const UNKNOWN = "Its execution and effects are unknown; do not retry it automatically."
const cleanup: Array<() => Promise<unknown>> = []
afterEach(async () => {
  vi.doUnmock("@langchain/openai")
  for (const close of cleanup.splice(0).reverse()) await close()
})

/** One built-in agent whose first turn calls `hold`, a tool that ignores its
 * abort signal and returns only once the release file exists. */
async function makeApp(options: { approve?: boolean; files?: Record<string, string> } = {}) {
  const seen: string[][] = []
  class HeldToolModel extends BaseChatModel {
    constructor(_options: Record<string, unknown>) {
      super({})
    }
    _llmType() {
      return "interrupted-turn"
    }
    bindTools() {
      return this
    }
    async _generate(messages: BaseMessage[]): Promise<ChatResult> {
      seen.push(messages.map((m) => `${m.type}:${m.content}`))
      const asked = messages.at(-1)
      const message =
        asked?.content === "ask the client"
          ? new AIMessage({
              content: "",
              tool_calls: [{ id: "client-call", name: "client_openPanel", args: {} }],
            })
          : asked?.content === "before" || asked?.content === "panel opened"
            ? new AIMessage({
                content: "",
                tool_calls: [{ id: "held", name: "hold", args: {} }],
              })
            : new AIMessage(`Reply to ${asked?.content}`)
      return { generations: [{ text: "", message }] }
    }
  }
  vi.doMock("@langchain/openai", () => ({ ChatOpenAI: HeldToolModel }))
  const appRoot = await mkdtemp(join(import.meta.dirname, "../.protocol-interrupted-"))
  cleanup.push(() => rm(appRoot, { force: true, recursive: true, maxRetries: 5 }))
  const callsFile = join(appRoot, "calls")
  const releaseFile = join(appRoot, "release")
  const route = join(appRoot, "src/app/chat")
  await mkdir(join(route, "tools"), { recursive: true })
  await writeFile(join(appRoot, "package.json"), '{"type":"module"}')
  await writeFile(join(appRoot, "b4.config.ts"), "export default {}")
  await writeFile(
    join(route, "index.ts"),
    `import {agent} from "@b4run/sdk";export default agent({model:"gpt-5.4-mini",systemPrompt:"Test.",tools:{${options.approve ? "approve" : "allow"}:["hold"]}})`,
  )
  await writeFile(
    join(route, "tools/hold.ts"),
    `import {appendFileSync, existsSync} from "node:fs"
    import {setTimeout as sleep} from "node:timers/promises"
    export const description="Hold until released"
    export default async function hold(input: {}) {
      appendFileSync(${JSON.stringify(callsFile)}, "x")
      for(let i=0;i<1000&&!existsSync(${JSON.stringify(releaseFile)});i++) await sleep(20)
      return "finished"
    }`,
  )
  for (const [path, source] of Object.entries(options.files ?? {}))
    await writeFile(join(appRoot, path), source)
  const release = () => writeFile(releaseFile, "")
  cleanup.push(release)
  return {
    appRoot,
    seen,
    release,
    calls: () => {
      try {
        return readFileSync(callsFile, "utf8")
      } catch {
        return ""
      }
    },
    async start(drainDeadlineMs?: number) {
      const server = await startRuntimeServer({
        appRoot,
        port: 0,
        host: "127.0.0.1",
        ...(drainDeadlineMs !== undefined ? { drainDeadlineMs } : {}),
      })
      cleanup.push(server.close)
      const send = (
        path: string,
        body?: unknown,
        method = body === undefined ? "GET" : "POST",
        signal: AbortSignal = AbortSignal.timeout(20_000),
      ) =>
        fetch(server.url + path, {
          method,
          signal,
          ...(body === undefined
            ? {}
            : {
                headers: { accept: "text/event-stream", "content-type": "application/json" },
                body: JSON.stringify(body),
              }),
        })
      return { send, close: server.close }
    },
  }
}
type Send = Awaited<ReturnType<Awaited<ReturnType<typeof makeApp>>["start"]>>["send"]

const agui = (send: Send, threadId: string, content: string, signal?: AbortSignal) =>
  send(
    "/agui/" + encodeURIComponent(AGENT),
    {
      threadId,
      runId: crypto.randomUUID(),
      state: {},
      messages: [{ id: crypto.randomUUID(), role: "user", content }],
      tools: [],
      context: [],
      forwardedProps: {},
    },
    "POST",
    signal,
  )
const rest = (send: Send, thread_id: string, content: string, signal?: AbortSignal) =>
  send(
    "/runs/stream",
    {
      thread_id,
      agent_id: AGENT,
      if_not_exists: "create",
      on_disconnect: "cancel",
      input: { messages: [{ id: crypto.randomUUID(), role: "user", content }] },
    },
    "POST",
    signal,
  )
const transports = { agui, rest }
const thread = async (send: Send, id: string) =>
  (await (await send("/threads/" + id)).json()) as B4Thread

async function expectFreshTurn(
  app: Awaited<ReturnType<typeof makeApp>>,
  send: Send,
  transport: keyof typeof transports,
  id: string,
  toolMessage: string,
) {
  for (const content of ["after", "later"]) {
    const next = await transports[transport](send, id, content)
    const body = await next.text()
    expect(next.status, body).toBe(200)
    expect(body).toContain("Reply to " + content)
  }
  expect(app.calls()).toBe("x")
  // Each later model call reads one closed result for the interrupted call.
  for (const history of app.seen.slice(-2)) {
    expect(history.filter((line) => line.startsWith("tool:"))).toEqual([
      expect.stringContaining(toolMessage),
    ])
    expect(history).toContain("human:before")
  }
  expect(await thread(send, id)).toMatchObject({
    status: "idle",
    metadata: { b4: { run: { status: "success" } } },
  })
}

describe.each(["agui", "rest"] as const)("an interrupted tool over %s", (transport) => {
  it("lets the thread continue after the client disconnects", async () => {
    const app = await makeApp()
    const { send } = await app.start()
    const id = crypto.randomUUID()
    const client = new AbortController()
    const first = transports[transport](send, id, "before", client.signal)
    first.then((r) => r.text()).catch(() => {})
    await vi.waitFor(() => expect(app.calls()).toBe("x"), {
      timeout: 10_000,
    })
    client.abort()
    await first.catch(() => {})
    // The turn still owns the thread until its tool returns.
    expect((await transports[transport](send, id, "too soon")).status).toBe(409)
    await app.release()
    await vi.waitFor(
      async () =>
        expect(await thread(send, id)).toMatchObject({
          status: "idle",
          metadata: {
            b4: {
              run: { status: "interrupted", reason: "client_disconnect" },
            },
          },
        }),
      { timeout: 10_000, interval: 50 },
    )
    await expectFreshTurn(app, send, transport, id, "finished")
  }, 30_000)

  it("lets the thread continue after an explicit Stop", async () => {
    const app = await makeApp()
    const { send } = await app.start()
    const id = crypto.randomUUID()
    const first = transports[transport](send, id, "before").then((r) => r.text())
    await vi.waitFor(() => expect(app.calls()).toBe("x"), {
      timeout: 10_000,
    })
    const runId = (await thread(send, id)).metadata.b4.run?.runId
    expect((await send(`/runs/${runId}/cancel?wait=false`, undefined, "POST")).status).toBe(204)
    await app.release()
    await first
    expect(await thread(send, id)).toMatchObject({
      metadata: { b4: { run: { reason: "user_stop" } } },
    })
    await expectFreshTurn(app, send, transport, id, "finished")
  }, 30_000)

  it("lets the thread continue after a shutdown that gave up on the tool", async () => {
    const app = await makeApp()
    const before = await app.start(300)
    const id = crypto.randomUUID()
    transports[transport](before.send, id, "before")
      .then((r) => r.text())
      .catch(() => {})
    await vi.waitFor(() => expect(app.calls()).toBe("x"), {
      timeout: 10_000,
    })
    await before.close()
    const { send } = await app.start()
    expect(await thread(send, id)).toMatchObject({
      metadata: {
        b4: {
          run: {
            status: "interrupted",
            reason: "server_shutdown",
            effectsUncertain: true,
          },
        },
      },
    })
    await expectFreshTurn(app, send, transport, id, UNKNOWN)
  }, 30_000)

  it("lets the thread continue after a shutdown cut off a tool the user had approved", async () => {
    const app = await makeApp({ approve: true })
    const before = await app.start(300)
    const id = crypto.randomUUID()
    await (await transports[transport](before.send, id, "before")).text()
    expect(app.calls()).toBe("")
    const interruptId = /"interruptId":"([^"]+)"/.exec(
      JSON.stringify(await thread(before.send, id)),
    )?.[1]
    if (!interruptId) throw new Error("Missing approval prompt")
    const approval =
      transport === "agui"
        ? before.send("/agui/" + encodeURIComponent(AGENT), {
            threadId: id,
            runId: crypto.randomUUID(),
            state: {},
            messages: [],
            tools: [],
            context: [],
            forwardedProps: {},
            resume: [{ interruptId, status: "resolved", payload: "once" }],
          })
        : before.send("/threads/" + id + "/commands", {
            id: 1,
            method: "input.respond",
            params: {
              responses: [{ namespace: [], interruptId, response: { decision: "once" } }],
            },
          })
    approval.then((r) => r.text()).catch(() => {})
    await vi.waitFor(() => expect(app.calls()).toBe("x"), { timeout: 10_000 })
    await before.close()
    const { send } = await app.start()
    await expectFreshTurn(app, send, transport, id, UNKNOWN)
  }, 30_000)
})

it("continues after a turn that had consumed a client tool answer is interrupted", async () => {
  const app = await makeApp({
    files: { "b4.config.ts": 'export default {server:{agui:{clientTools:["/chat"]}}}' },
  })
  const { send } = await app.start()
  const id = crypto.randomUUID()
  const turn = (messages: unknown[], signal?: AbortSignal) =>
    send(
      "/agui/" + encodeURIComponent(AGENT),
      {
        threadId: id,
        runId: crypto.randomUUID(),
        state: {},
        messages,
        tools: [{ name: "openPanel", description: "Open", parameters: { type: "object" } }],
        context: [],
        forwardedProps: {},
      },
      "POST",
      signal,
    )
  const asked = { id: "m1", role: "user", content: "ask the client" }
  expect(await (await turn([asked])).text()).toContain("openPanel")
  const client = new AbortController()
  const answered = turn(
    [
      asked,
      {
        id: "m2",
        role: "assistant",
        toolCalls: [
          {
            id: "client-call",
            type: "function",
            function: { name: "openPanel", arguments: "{}" },
          },
        ],
      },
      { id: "m3", role: "tool", toolCallId: "client-call", content: "panel opened" },
    ],
    client.signal,
  )
  answered.then((r) => r.text()).catch(() => {})
  await vi.waitFor(() => expect(app.calls()).toBe("x"), { timeout: 10_000 })
  client.abort()
  await app.release()
  await vi.waitFor(async () => expect((await thread(send, id)).status).toBe("idle"), {
    timeout: 10_000,
    interval: 50,
  })
  const next = await turn([{ id: "m4", role: "user", content: "after" }])
  const body = await next.text()
  expect(next.status, body).toBe(200)
  expect(body).toContain("Reply to after")
  expect(app.calls()).toBe("x")
}, 30_000)

it("ends the live AG-UI stream of a run cut off by a shutdown as cancelled", async () => {
  const app = await makeApp()
  const before = await app.start(300)
  const id = crypto.randomUUID()
  const body = agui(before.send, id, "before").then((r) => r.text())
  await vi.waitFor(() => expect(app.calls()).toBe("x"), { timeout: 10_000 })
  await before.close()
  const events = (await body)
    .split("\n\n")
    .filter((frame) => frame.startsWith("data: "))
    .map((frame) => JSON.parse(frame.slice("data: ".length)))
  expect(events.at(-1)).toMatchObject({ type: "RUN_FINISHED", outcome: { type: "cancelled" } })
  expect(events.filter(({ type }) => type === "RUN_ERROR")).toEqual([])
}, 30_000)

it("spends one drain deadline on a shutdown, not one per wait", async () => {
  const app = await makeApp()
  const { send, close } = await app.start(4_000)
  agui(send, crypto.randomUUID(), "before")
    .then((r) => r.text())
    .catch(() => {})
  await vi.waitFor(() => expect(app.calls()).toBe("x"), { timeout: 10_000 })
  const startedAt = Date.now()
  await close()
  const elapsed = Date.now() - startedAt
  expect(elapsed).toBeGreaterThanOrEqual(3_900)
  expect(elapsed).toBeLessThan(7_900)
}, 30_000)

it("checks a fresh AG-UI turn against the thread policy as the AG-UI run it is", async () => {
  const app = await makeApp({
    files: {
      "src/thread-access.ts": `export default {
        create: () => ({ decision: "allow" }),
        fallback: ({ operation }) => ({
          decision: operation === "run.create" ? "deny" : "allow",
        }),
      }`,
    },
  })
  const { send } = await app.start()
  const id = crypto.randomUUID()
  const client = new AbortController()
  const first = agui(send, id, "before", client.signal)
  first.then((r) => r.text()).catch(() => {})
  await vi.waitFor(() => expect(app.calls()).toBe("x"), { timeout: 10_000 })
  client.abort()
  await app.release()
  await vi.waitFor(async () => expect((await thread(send, id)).status).toBe("idle"), {
    timeout: 10_000,
    interval: 50,
  })
  await expectFreshTurn(app, send, "agui", id, "finished")
}, 30_000)

it("still refuses a new turn after the process was killed, and lets the thread be deleted", async () => {
  const aimock = await createAimock({
    fixtures: script().user("before").callsTool("hold", {}).replies("never").build(),
  })
  cleanup.push(() => aimock.close())
  const app = await makeApp()
  const child = fork(
    new URL("./fixtures/interrupted-turn-server.ts", import.meta.url),
    [app.appRoot],
    {
      execArgv: [],
      stdio: ["ignore", "ignore", "inherit", "ipc"],
      env: {
        PATH: process.env.PATH ?? "",
        B4_TELEMETRY_DISABLED: "1",
        OPENAI_API_KEY: "test-not-used",
        OPENAI_BASE_URL: aimock.baseUrl,
      },
    },
  )
  const exited = once(child, "exit")
  cleanup.push(async () => {
    child.kill("SIGKILL")
    await exited
  })
  const [url] = (await once(child, "message")) as [string]
  const id = crypto.randomUUID()
  const remote: Send = (path, body) =>
    fetch(url + path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    })
  agui(remote, id, "before")
    .then((r) => r.text())
    .catch(() => {})
  await vi.waitFor(() => expect(app.calls()).toBe("x"), { timeout: 20_000 })
  child.kill("SIGKILL")
  await exited

  const { send } = await app.start()
  await vi.waitFor(
    async () =>
      expect(await thread(send, id)).toMatchObject({
        metadata: {
          b4: { run: { status: "error", reason: "execution_lost", effectsUncertain: true } },
        },
      }),
    { timeout: 10_000, interval: 50 },
  )
  for (const transport of [agui, rest]) {
    const refused = await transport(send, id, "after")
    expect(refused.status).toBe(422)
    expect(await refused.json()).toMatchObject({ code: "not_supported" })
  }
  expect(app.calls()).toBe("x")
  expect((await send("/threads/" + id, undefined, "DELETE")).status).toBe(204)
  expect((await send("/threads/" + id)).status).toBe(404)
}, 60_000)
