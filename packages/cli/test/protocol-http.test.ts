import { once } from "node:events"
import { readFileSync } from "node:fs"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { join } from "node:path"
import type { B4Config } from "@b4run/core"
import type { B4Thread } from "@b4run/sdk/agent-protocol"
import type { CallbackManagerForLLMRun } from "@langchain/core/callbacks/manager"
import { BaseChatModel } from "@langchain/core/language_models/chat_models"
import { AIMessage, AIMessageChunk, type BaseMessage } from "@langchain/core/messages"
import { ChatGenerationChunk, type ChatResult } from "@langchain/core/outputs"
import { Ajv2020 } from "ajv/dist/2020.js"
import { fullFormats } from "ajv-formats/dist/formats.js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { startRuntimeServer } from "../src/lib/dev/runtime-server.ts"

const contract = new Ajv2020({ strict: false, formats: fullFormats })
contract.addSchema({
  ...JSON.parse(
    readFileSync(new URL("../../sdk/dist/agent-protocol.schema.json", import.meta.url), "utf8"),
  ),
  $id: "urn:b4:cli:http",
})
function conforms(definition: string, body: unknown) {
  const validate = contract.compile({ $ref: "urn:b4:cli:http#/$defs/" + definition })
  expect(validate(body), definition + " " + JSON.stringify(validate.errors)).toBe(true)
}

const cleanup: Array<() => Promise<void>> = []
afterEach(async () => {
  vi.doUnmock("@langchain/openai")
  for (const close of cleanup.splice(0).reverse()) await close()
})
async function boot(config?: B4Config, held?: { callsFile: string; release: string }) {
  const appRoot = await mkdtemp(join(import.meta.dirname, "../.protocol-http-"))
  cleanup.push(() => rm(appRoot, { force: true, recursive: true, maxRetries: 5 }))
  await writeFile(join(appRoot, "package.json"), '{"type":"module"}')
  await writeFile(join(appRoot, "b4.config.ts"), "export default {}")
  for (const [name, source] of Object.entries({
    chat: 'import {agent} from "@b4run/sdk"; export default agent({model:"gpt-5-mini",systemPrompt:"Local chat."})',
    echo: "export const workflow=async (input)=>input",
    config: "export const workflow=async (_,ctx)=>({tags:ctx.tags,limit:ctx.recursionLimit})",
  })) {
    const dir = join(appRoot, "src/app", name)
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, "index.ts"), source)
  }
  if (held) {
    const route = join(appRoot, "src/app/chat")
    await writeFile(
      join(route, "index.ts"),
      'import {agent} from "@b4run/sdk";export default agent({model:"gpt-5-mini",systemPrompt:"Test.",tools:{allow:["hold"]}})',
    )
    await mkdir(join(route, "tools"))
    await writeFile(
      join(route, "tools/hold.ts"),
      `import {appendFileSync, existsSync} from "node:fs"
      import {setTimeout as sleep} from "node:timers/promises"
      export const description="Hold until Stop"
      export default async function hold(input: {}) {
        appendFileSync(${JSON.stringify(held.callsFile)}, "x")
        for(let i=0;i<500&&!existsSync(${JSON.stringify(held.release)});i++) await sleep(20)
        return "finished"
      }`,
    )
  }
  const server = await startRuntimeServer({
    appRoot,
    port: 0,
    host: "127.0.0.1",
    ...(config ? { config } : {}),
  })
  cleanup.push(server.close)
  const send = (path: string, body?: unknown, method = body === undefined ? "GET" : "POST") =>
    fetch(server.url + path, {
      method,
      signal: AbortSignal.timeout(10000),
      ...(body === undefined
        ? {}
        : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    })
  return send
}

describe("Agent Protocol over Node HTTP", () => {
  it("delivers a temporary Run to an explicitly approved listener with a stable id on retry", async () => {
    const received: { id: unknown; body: string }[] = []
    const listener = createServer(async (req, res) => {
      let body = ""
      for await (const chunk of req) body += chunk
      received.push({ id: req.headers["b4-webhook-id"], body })
      res.writeHead(received.length === 1 ? 503 : 204).end()
    })
    await new Promise<void>((resolve) => listener.listen(0, "127.0.0.1", resolve))
    cleanup.push(() => new Promise<void>((resolve) => listener.close(() => resolve())))
    const address = listener.address()
    if (!address || typeof address === "string") throw new Error("Missing listener")
    const webhook = "http://127.0.0.1:" + address.port + "/callback"
    const send = await boot({
      server: {
        agentProtocol: {
          webhooks: {
            maxPending: 1,
            authorize: ({ destination }) => destination === webhook,
            allowPrivate: (url, ip) => url.href === webhook && ip === "127.0.0.1",
          },
        },
      },
    })
    const agent = await (await send("/agents/%2Fecho%23workflow")).json()
    expect(agent).toMatchObject({
      capabilities: { "run.b4.protocol": { webhooks: true } },
      metadata: { b4: { limits: { pendingWebhooks: 1 } } },
    })
    const body = { agent_id: "/echo#workflow", input: { answer: 42 }, webhook }
    expect((await send("/runs", { ...body, webhook: webhook + "2" })).status).toBe(403)
    const result = (await (await send("/runs/wait", body)).json()) as { run: { run_id: string } }
    expect(result).toMatchObject({ run: { status: "success" }, values: { answer: 42 } })
    expect(JSON.stringify(result)).not.toContain(webhook)
    const id = result.run.run_id
    await vi.waitFor(
      async () => {
        expect(await (await send("/runs/" + id)).json()).toMatchObject({
          metadata: { b4: { webhook: { state: "delivered", attempts: 2 } } },
        })
      },
      { timeout: 12000, interval: 200 },
    )
    expect(received).toEqual([
      { id, body: expect.any(String) },
      { id, body: received[0]?.body },
    ])
    expect(JSON.parse(received[0]?.body ?? "")).toMatchObject({
      run: { run_id: id, status: "success" },
      values: { answer: 42 },
    })
    expect(received[0]?.body).not.toContain(webhook)
  }, 20000)
  it("forwards the validated Run configuration to a workflow", async () => {
    const send = await boot()
    const response = await send("/runs/wait", {
      agent_id: "/config#workflow",
      thread_id: crypto.randomUUID(),
      if_not_exists: "create",
      input: {},
      config: { tags: ["example"], recursion_limit: 9 },
    })
    expect(await response.json()).toMatchObject({
      run: { status: "success" },
      values: { tags: ["example"], limit: 9 },
    })
    expect(response.headers.get("cache-control")).toBe("no-store")
  })
  it("retires the previous dialect and revokes deleted generations", async () => {
    const send = await boot()
    const thread_id = crypto.randomUUID(),
      path = "/threads/" + thread_id
    for (const suffix of [
      "/events",
      "/turns",
      "/pending_interrupts",
      "/state",
      "/runs/stream",
      "/resume",
      "/runs/wait",
      "/cancel",
    ]) {
      const response = await send(
        path + suffix,
        suffix.includes("runs") || suffix === "/resume" || suffix === "/cancel" ? {} : undefined,
      )
      expect(response.status).toBe(404)
      expect(response.headers.get("content-type")).toContain("json")
    }
    expect((await send("/agui/%2Fecho%23workflow")).status).toBe(404)
    const created = (await (await send("/threads", { thread_id })).json()) as B4Thread
    expect(created).toMatchObject({ thread_id })
    const result = (await (
      await send("/runs/wait", { thread_id, agent_id: "/echo#workflow", input: { answer: 42 } })
    ).json()) as { run: { run_id: string } }
    expect(result).toMatchObject({ run: { status: "success" }, values: { answer: 42 } })
    expect((await send(path, undefined, "DELETE")).ok).toBe(true)
    expect((await send(path)).status).toBe(404)
    expect((await send("/runs/" + result.run.run_id)).status).toBe(404)
    const next = (await (await send("/threads", { thread_id })).json()) as B4Thread
    expect(next.metadata.b4.generation).not.toBe(created.metadata.b4.generation)
  }, 20000)

  it("starts a fresh turn after Stop without repeating the interrupted tool", async () => {
    let calls = 0
    class HeldToolModel extends BaseChatModel {
      constructor(_options: Record<string, unknown>) {
        super({})
      }
      _llmType() {
        return "stop-follow-up"
      }
      bindTools() {
        return this
      }
      async _generate(messages: BaseMessage[]): Promise<ChatResult> {
        const message =
          ++calls === 1
            ? new AIMessage({ content: "", tool_calls: [{ id: "held", name: "hold", args: {} }] })
            : new AIMessage("Reply to " + messages.at(-1)?.content)
        return { generations: [{ text: "", message }] }
      }
    }
    vi.doMock("@langchain/openai", () => ({ ChatOpenAI: HeldToolModel }))
    const dir = await mkdtemp(join(import.meta.dirname, "../.protocol-held-"))
    cleanup.push(() => rm(dir, { recursive: true, force: true }))
    const callsFile = join(dir, "calls")
    const release = join(dir, "release")
    const send = await boot(undefined, { callsFile, release })
    const thread_id = crypto.randomUUID()
    const path = "/threads/" + thread_id
    const thread = (await (await send("/threads", { thread_id })).json()) as B4Thread
    const start = (content: string) => ({
      method: "run.start",
      id: 1,
      params: {
        assistantId: "/chat#agent",
        input: { messages: [{ id: crypto.randomUUID(), role: "user", content }] },
        metadata: {
          b4: {
            v: 1,
            submissionId: crypto.randomUUID(),
            expected: { generation: thread.metadata.b4.generation },
          },
        },
      },
    })
    const submit = async (cmd: ReturnType<typeof start>) => {
      const reply = (await (await send(path + "/commands", cmd)).json()) as {
        result: { runId: string }
      }
      expect(reply).toMatchObject({ type: "success" })
      return reply.result.runId
    }
    const first = await submit(start("before"))
    const wait = async (id: string) => (await send("/runs/" + id + "/wait")).json()
    try {
      await vi.waitFor(() => expect(readFileSync(callsFile, "utf8")).toBe("x"), { timeout: 6000 })
      expect(
        (await send("/runs/" + first + "/cancel?action=interrupt&wait=false", undefined, "POST"))
          .status,
      ).toBe(204)
    } finally {
      await writeFile(release, "")
    }
    expect(await wait(first)).toMatchObject({
      run: { status: "interrupted", metadata: { b4: { reason: "user_stop" } } },
    })
    const command = start("after")
    const next = await submit(command)
    expect(next).not.toBe(first)
    expect(await wait(next)).toMatchObject({ run: { status: "success" } })
    expect(await submit(command)).toBe(next)
    const saved = (await (await send(path)).json()) as B4Thread
    expect(saved.messages?.at(-1)).toMatchObject({ role: "assistant", content: "Reply to after" })
    expect(calls).toBe(2)
    expect(readFileSync(callsFile, "utf8")).toBe("x")
  }, 25_000)

  it("interrupts buffered text before the tail and preserves the partial reply on the next turn", async () => {
    // Queue the whole burst before subscribing. Without a yield in the journal
    // writer, Stop cannot interrupt before the tail. Leave inference open so
    // Stop reaches a live model instead of racing the final checkpoint.
    let announceBurst!: () => void
    const buffered = new Promise<void>((resolve) => {
      announceBurst = resolve
    })
    const burst = ["partial", ...Array<string>(32).fill("."), "tail"]
    const inputs: BaseMessage[][] = []
    class StreamingModel extends BaseChatModel {
      constructor(_options: Record<string, unknown>) {
        super({})
      }
      _llmType() {
        return "stop-recovery"
      }
      bindTools() {
        return this
      }
      async _generate(): Promise<ChatResult> {
        throw new Error("Expected streaming")
      }
      async *_streamResponseChunks(
        messages: BaseMessage[],
        options: this["ParsedCallOptions"],
        manager?: CallbackManagerForLLMRun,
      ) {
        inputs.push(messages.filter((message) => message.type !== "system"))
        const first = inputs.length === 1
        for (const text of first ? burst : ["fresh"]) {
          options.signal?.throwIfAborted()
          const chunk = new ChatGenerationChunk({
            text,
            message: new AIMessageChunk(text),
          })
          yield chunk
          await manager?.handleLLMNewToken(text, undefined, undefined, undefined, undefined, {
            chunk,
          })
        }
        if (first) {
          announceBurst()
          const signal = options.signal
          if (!signal) throw new Error("Expected model signal")
          if (!signal.aborted) await once(signal, "abort", { signal: AbortSignal.timeout(10_000) })
          signal.throwIfAborted()
        }
      }
    }
    vi.doMock("@langchain/openai", () => ({ ChatOpenAI: StreamingModel }))
    const send = await boot()
    const thread_id = crypto.randomUUID()
    const path = `/threads/${thread_id}`
    const created = (await (await send("/threads", { thread_id })).json()) as B4Thread
    const { generation, throughSeq } = created.metadata.b4
    const start = async (content: string) => {
      const ack = (await (
        await send(`${path}/commands`, {
          id: 1,
          method: "run.start",
          params: {
            assistantId: "/chat#agent",
            input: {
              messages: [{ id: crypto.randomUUID(), role: "user", content }],
            },
            metadata: {
              b4: {
                v: 1,
                submissionId: crypto.randomUUID(),
                expected: { generation },
              },
            },
          },
        })
      ).json()) as { result: { runId: string } }
      expect(ack).toMatchObject({ type: "success" })
      return `/runs/${ack.result.runId}`
    }
    const first = await start("before")
    await buffered
    const stream = await send(`${path}/stream`, {
      channels: ["messages"],
      namespaces: [[]],
      since: throughSeq,
      b4: { v: 1, generation },
    })
    if (!stream.ok || !stream.body) throw new Error(`Cannot subscribe: HTTP ${stream.status}`)
    const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader()
    let received = ""
    try {
      while (!received.includes("text-delta")) {
        const { value, done } = await reader.read()
        if (done) throw new Error("Missing response")
        received += value
      }
      expect(
        (await send(`${first}/cancel?action=interrupt&wait=true`, undefined, "POST")).status,
      ).toBe(204)
    } finally {
      await reader.cancel()
    }
    expect(await (await send(first)).json()).toMatchObject({
      status: "interrupted",
      metadata: { b4: { reason: "user_stop" } },
    })
    const stopped = (await (await send(path)).json()) as B4Thread
    const original = stopped.messages ?? []
    expect(original).toMatchObject([
      { role: "user", content: "before" },
      {
        role: "assistant",
        content: [{ type: "text", text: expect.stringMatching(/^partial\.*$/) }],
      },
    ])
    const next = await start("after")
    expect(await (await send(`${next}/wait`)).json()).toMatchObject({
      run: { status: "success" },
    })
    const saved = (await (await send(path)).json()) as B4Thread
    expect(saved.messages).toEqual([
      ...original,
      expect.objectContaining({ role: "user", content: "after" }),
      expect.objectContaining({ role: "assistant", content: "fresh" }),
    ])
    const partial = original[1]?.content
    if (!Array.isArray(partial)) throw new Error("Expected streamed content")
    const recovered = [
      ["human", "before"],
      [
        "ai",
        `${partial[0]?.text}\n[The user stopped this response. Do not resume it unless asked.]`,
      ],
      ["human", "after"],
    ]
    const history = (index: number) =>
      inputs[index]?.map((message) => [message.type, message.content])
    expect(history(1)).toEqual(recovered)
    const later = await start("later")
    expect(await (await send(`${later}/wait`)).json()).toMatchObject({
      run: { status: "success" },
    })
    expect(history(2)).toEqual([...recovered, ["ai", "fresh"], ["human", "later"]])
    expect(inputs).toHaveLength(3)
  }, 25_000)

  it("starts a fresh turn after a failed one without repeating the tool it ran", async () => {
    const seen: string[][] = []
    class FailingModel extends BaseChatModel {
      constructor(_options: Record<string, unknown>) {
        super({})
      }
      _llmType() {
        return "failure-follow-up"
      }
      bindTools() {
        return this
      }
      async _generate(messages: BaseMessage[]): Promise<ChatResult> {
        seen.push(messages.map((m) => m.type + ":" + m.content))
        const asked = messages.at(-1)
        if (asked?.type === "tool") throw new Error("provider unavailable")
        const message =
          asked?.content === "before"
            ? new AIMessage({ content: "", tool_calls: [{ id: "held", name: "hold", args: {} }] })
            : new AIMessage("Reply to " + asked?.content)
        return { generations: [{ text: "", message }] }
      }
    }
    vi.doMock("@langchain/openai", () => ({ ChatOpenAI: FailingModel }))
    const dir = await mkdtemp(join(import.meta.dirname, "../.protocol-failed-"))
    cleanup.push(() => rm(dir, { recursive: true, force: true }))
    const callsFile = join(dir, "calls")
    const release = join(dir, "release")
    await writeFile(release, "")
    const send = await boot(undefined, { callsFile, release })
    const thread_id = crypto.randomUUID()
    const path = "/threads/" + thread_id
    const thread = (await (await send("/threads", { thread_id })).json()) as B4Thread
    const start = (content: string) => ({
      method: "run.start",
      id: 1,
      params: {
        assistantId: "/chat#agent",
        input: { messages: [{ id: crypto.randomUUID(), role: "user", content }] },
        metadata: {
          b4: {
            v: 1,
            submissionId: crypto.randomUUID(),
            expected: { generation: thread.metadata.b4.generation },
          },
        },
      },
    })
    const submit = async (command: ReturnType<typeof start>) => {
      const reply = (await (await send(path + "/commands", command)).json()) as {
        result: { runId: string }
      }
      expect(reply).toMatchObject({ type: "success" })
      return reply.result.runId
    }
    const wait = async (id: string) => (await send("/runs/" + id + "/wait")).json()
    const first = await submit(start("before"))
    expect(await wait(first)).toMatchObject({
      run: {
        status: "error",
        metadata: { b4: { reason: "execution_error", continuation: "closed" } },
      },
    })
    const command = start("after")
    const next = await submit(command)
    expect(next).not.toBe(first)
    expect(await wait(next)).toMatchObject({ run: { status: "success" } })
    // An exact retry finds its receipt instead of starting another turn.
    expect(await submit(command)).toBe(next)
    const saved = (await (await send(path)).json()) as B4Thread
    expect(saved.status).toBe("idle")
    expect(saved.messages?.at(-1)).toMatchObject({ role: "assistant", content: "Reply to after" })
    // The next turn sees what the failed one said and did, and does none of it again.
    expect(seen.at(-1)).toEqual(
      expect.arrayContaining(["human:before", 'tool:"finished"', "human:after"]),
    )
    expect(readFileSync(callsFile, "utf8")).toBe("x")
  }, 25_000)

  it("supports b4app main discovery, generation-bound command, replay and Run reconciliation", async () => {
    let calls = 0
    class ControlledModel extends BaseChatModel {
      constructor(_options: Record<string, unknown>) {
        super({})
      }
      _llmType() {
        return "canonical-native-scope"
      }
      bindTools() {
        return this
      }
      async _generate(): Promise<ChatResult> {
        calls++
        return { generations: [{ text: "done", message: new AIMessage("done") }] }
      }
      async *_streamResponseChunks(
        _messages: BaseMessage[],
        _options: this["ParsedCallOptions"],
        runManager?: CallbackManagerForLLMRun,
      ) {
        calls++
        const chunk = new ChatGenerationChunk({
          text: "done",
          message: new AIMessageChunk({ content: "done" }),
        })
        yield chunk
        await runManager?.handleLLMNewToken("done", undefined, undefined, undefined, undefined, {
          chunk,
        })
      }
    }
    vi.doMock("@langchain/openai", () => ({ ChatOpenAI: ControlledModel }))

    const send = await boot()
    const selected = "/chat#agent",
      agentPath = "/agents/" + encodeURIComponent(selected)
    const agent = await (await send(agentPath)).json()
    conforms("B4Agent", agent)
    expect(agent).toMatchObject({
      agent_id: selected,
      capabilities: {
        "ap.io.messages": true,
        "ap.io.streaming": true,
        "run.b4.protocol": { transports: { sse: true, commands: true } },
        "run.b4.recovery": { v: 1 },
        "run.b4.permissions": { completeSet: true, responseSchema: { type: "object" } },
      },
    })
    const schema = await (await send(agentPath + "/schemas")).json()
    conforms("AgentSchema", schema)
    for (const key of ["input_schema", "output_schema"])
      expect(schema).toMatchObject({ [key]: { properties: { messages: { type: "array" } } } })
    const thread_id = crypto.randomUUID(),
      path = "/threads/" + thread_id
    const created = (await (await send("/threads", { thread_id })).json()) as B4Thread
    conforms("B4Thread", created)
    const { generation, throughSeq } = created.metadata.b4
    expect(calls).toBe(0)
    const subscription = send(path + "/stream", {
      channels: ["messages", "lifecycle"],
      namespaces: [[]],
      since: throughSeq,
      b4: { v: 1, generation },
    })
    const submissionId = crypto.randomUUID()
    const command = {
      id: 1,
      method: "run.start",
      params: {
        assistantId: selected,
        input: { messages: [{ id: crypto.randomUUID(), role: "user", content: "hi" }] },
        metadata: { b4: { v: 1, submissionId, expected: { generation } } },
      },
    }
    const response = (await (await send(path + "/commands", command)).json()) as {
      result: { runId: string }
    }
    expect(response).toMatchObject({ type: "success", meta: { b4: { receipt: { submissionId } } } })
    const runId = response.result.runId
    const joined = await (await send("/runs/" + runId + "/wait")).json()
    conforms("B4RunWaitResponse", joined)
    expect(joined).toMatchObject({ run: { status: "success", run_id: runId } })
    const observer = await subscription
    expect(observer.status).toBe(200)
    expect(observer.headers.get("cache-control")).toBe("no-store, no-transform")
    const reader = observer.body!.pipeThrough(new TextDecoderStream()).getReader()
    let received = ""
    try {
      while (!received.includes("text-delta")) {
        const { done, value } = await reader.read()
        if (done) break
        received += value
      }
    } finally {
      await reader.cancel()
    }
    expect(received).toContain(runId)
    expect(received).toContain("text-delta")
    expect(received).toContain("done")
    const run = await (await send("/runs/" + runId)).json()
    conforms("B4Run", run)
    expect(run).toMatchObject({
      run_id: runId,
      status: "success",
    })
    expect(await (await send(path + "/commands", command)).json()).toMatchObject({
      result: { runId },
      meta: { b4: { receipt: { replayed: true } } },
    })
    const lookup = {
      metadata: {
        "b4.submissionId": submissionId,
        "b4.submissionKind": "b4",
        "b4.operationThreadId": thread_id,
      },
      limit: 1,
      offset: 0,
    }
    expect(await (await send("/runs/search", lookup)).json()).toMatchObject([
      { run_id: runId, metadata: { b4: { lookup: { state: "accepted", receipt: { runId } } } } },
    ])
    const image = (await (await send(path)).json()) as B4Thread
    conforms("B4Thread", image)
    const history = (await (await send(path + "/history")).json()) as unknown[]
    expect(history.length).toBeGreaterThan(0)
    for (const state of history) conforms("B4ThreadState", state)
    expect(image.metadata.b4.generation).toBe(generation)
    expect(image.metadata.b4.throughSeq).toBeGreaterThan(throughSeq)
    expect((await send("/runs/" + runId, undefined, "DELETE")).status).toBe(204)
    expect((await send("/runs/" + runId)).status).toBe(404)
    expect(await (await send("/runs/search", lookup)).json()).toMatchObject({
      code: "submission_target_gone",
    })
    expect((await send(path)).status).toBe(200)
    expect((await send(path, undefined, "DELETE")).status).toBe(204)
    expect((await send("/threads", { thread_id })).status).toBe(200)
    expect(await (await send(path + "/commands", command)).json()).toMatchObject({ type: "error" })
    expect(calls).toBe(1)
  }, 25000)
})
