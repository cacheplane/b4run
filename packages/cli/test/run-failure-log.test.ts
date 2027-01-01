import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { dirname, join } from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { startRuntimeServer } from "../src/lib/dev/runtime-server.ts"

/** What an OpenAI-compatible endpoint does to every request in a test. */
type Provider = "500" | "429" | "401" | "drop"

const API_KEY = "sk-test-abcdefghijklmnop"
const PROMPT = "the-users-private-prompt"
const PROVIDER_MESSAGE = "upstream shard 7 is on fire"

const cleanups: Array<() => unknown> = []
let errors: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  errors = vi.spyOn(console, "error").mockImplementation(() => {})
})
afterEach(async () => {
  for (const close of cleanups.splice(0).reverse()) await close()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

async function mockProvider(behaviour: Provider) {
  let requests = 0
  const server = createServer((request, response) => {
    request.resume()
    requests++
    if (behaviour === "drop") {
      response.writeHead(200, { "content-type": "text/event-stream" })
      const chunk = {
        id: "c1",
        object: "chat.completion.chunk",
        created: 1,
        model: "gpt-5.4-mini",
        choices: [
          {
            index: 0,
            delta: { role: "assistant", content: "Half" },
            finish_reason: null,
          },
        ],
      }
      response.write(`data: ${JSON.stringify(chunk)}\n\n`)
      setTimeout(() => response.destroy(), 50)
      return
    }
    response.writeHead(Number(behaviour), {
      "content-type": "application/json",
      "x-request-id": "req_123",
    })
    // A 401 body echoes the credential, as some gateways do.
    const message =
      behaviour === "401"
        ? `${PROVIDER_MESSAGE}: bad header Authorization: Bearer ${API_KEY}`
        : PROVIDER_MESSAGE
    response.end(JSON.stringify({ error: { message, type: "server_error", code: "shard_down" } }))
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  cleanups.push(() => {
    server.closeAllConnections()
    server.close()
  })
  vi.stubEnv("OPENAI_BASE_URL", `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`)
  vi.stubEnv("OPENAI_API_KEY", API_KEY)
  return () => requests
}

async function app(files: Record<string, string>) {
  const appRoot = await mkdtemp(join(import.meta.dirname, "../.run-failure-log-"))
  cleanups.push(() => rm(appRoot, { force: true, recursive: true, maxRetries: 5 }))
  for (const [path, source] of Object.entries({
    "package.json": '{"type":"module"}',
    "b4.config.ts": "export default {}",
    ...files,
  })) {
    await mkdir(dirname(join(appRoot, path)), { recursive: true })
    await writeFile(join(appRoot, path), source)
  }
  const server = await startRuntimeServer({
    appRoot,
    port: 0,
    host: "127.0.0.1",
  })
  cleanups.push(server.close)
  const post = async (path: string, body: unknown) => {
    const response = await fetch(server.url + path, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(path.startsWith("/agui/") ? { accept: "text/event-stream" } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    })
    return { status: response.status, text: await response.text() }
  }
  return {
    wait: (agent_id: string, input: unknown = { messages: [{ role: "user", content: PROMPT }] }) =>
      post("/runs/wait", {
        agent_id,
        thread_id: crypto.randomUUID(),
        if_not_exists: "create",
        input,
      }),
    agui: (agentId: string) =>
      post(`/agui/${encodeURIComponent(agentId)}`, {
        threadId: crypto.randomUUID(),
        runId: "client-run-7",
        state: {},
        tools: [],
        context: [],
        forwardedProps: {},
        messages: [{ id: "u1", role: "user", content: PROMPT }],
      }),
  }
}

const agentRoute = (retry = "{ maxAttempts: 2, baseDelay: 0 }") => `
import { agent } from "@b4run/sdk"
export default agent({ model: "gpt-5.4-mini", systemPrompt: "Answer.", retry: ${retry} })
`

function failureLines(): string[] {
  return errors.mock.calls
    .map((call: unknown[]) => call.join(" "))
    .filter((line: string) => line.startsWith("B4.run run failed"))
}

it.each([
  ["500", "error=InternalServerError", "status=500", "attempts=2", 2, PROVIDER_MESSAGE],
  ["429", "error=RateLimit", "status=429", "attempts=2", 2, PROVIDER_MESSAGE],
  ["drop", "error=", "", "", 1, "terminated"],
] as const)(
  "logs one line for a provider %s, and tells no client",
  async (behaviour, error, status, attempts, requests, message) => {
    const sent = await mockProvider(behaviour)
    const send = await app({ "src/app/chat/index.ts": agentRoute() })

    const waited = await send.wait("/chat#agent")
    expect(waited.status).toBe(200)
    const { run } = JSON.parse(waited.text) as {
      run: {
        run_id: string
        thread_id: string
        status: string
        metadata: unknown
      }
    }
    expect(run).toMatchObject({
      status: "error",
      metadata: { b4: { reason: "execution_error" } },
    })
    expect(waited.text).not.toContain(message)
    expect(sent()).toBe(requests)

    const [line, ...rest] = failureLines()
    expect(rest).toEqual([])
    expect(line).toContain(`thread=${run.thread_id}`)
    expect(line).toContain(`run=${run.run_id}`)
    expect(line).toContain("route=/chat#agent")
    expect(line).toContain(` ${error}`)
    expect(line).toContain(message)
    if (status) {
      expect(line).toContain(status)
      expect(line).toContain("code=shard_down type=server_error request_id=req_123")
    } else expect(line).not.toContain("status=")
    expect(line).not.toContain("client_run=")
    expect(line).toContain("model=gpt-5.4-mini")
    // A first request that was answered and then dropped is not countable.
    if (attempts) expect(line).toContain(attempts)
    else expect(line).not.toContain("attempts=")
    expect(line).not.toContain("\n")

    errors.mockClear()
    const streamed = await send.agui("/chat#agent")
    expect(streamed.text).toContain("RUN_ERROR")
    expect(streamed.text).toContain("Run execution failed")
    expect(streamed.text).not.toContain(message)
    expect(failureLines()).toHaveLength(1)
    expect(failureLines()[0]).toContain(" client_run=client-run-7 ")
    expect(errors.mock.calls.flat().join(" ")).not.toContain(PROMPT)
    expect(errors.mock.calls.flat().join(" ")).not.toContain(API_KEY)
  },
  60_000,
)

it("keeps a credential the provider echoes out of the log", async () => {
  await mockProvider("401")
  const send = await app({ "src/app/chat/index.ts": agentRoute() })
  await send.wait("/chat#agent")
  const [line] = failureLines()
  expect(line).toContain("status=401")
  expect(line).toContain("attempts=1")
  expect(line).toContain(PROVIDER_MESSAGE)
  expect(line).not.toContain(API_KEY)
}, 60_000)

it("logs a throwing workflow tool and a provider-shaped error without its request", async () => {
  const send = await app({
    "src/app/job/index.ts": `
export const workflow = async (input, ctx) => ({ value: await ctx.tools.explode(input) })
`,
    "src/app/job/tools/explode.ts": `
/** Explode. */
export default async (input: { prompt: string }) => {
  throw Object.assign(new TypeError("tool exploded\\nsecond line"), {
    status: 503,
    headers: { Authorization: "Bearer ${API_KEY}" },
    request: { headers: { Authorization: "Bearer ${API_KEY}" }, body: input.prompt },
    config: { data: input.prompt },
    cause: { message: input.prompt },
  })
}
`,
  })
  const waited = await send.wait("/job#workflow", { prompt: PROMPT })
  expect(JSON.parse(waited.text)).toMatchObject({ run: { status: "error" } })
  expect(waited.text).not.toContain("tool exploded")
  const [line, ...rest] = failureLines()
  expect(rest).toEqual([])
  expect(line).toContain("error=TypeError")
  expect(line).toContain("tool exploded")
  expect(line).toContain("status=503")
  expect(line).not.toContain("model=")
  expect(line).not.toContain("attempts=")
  expect(line).not.toContain("\n")
  const logged = errors.mock.calls.flat().join(" ")
  expect(logged).not.toContain(PROMPT)
  expect(logged).not.toContain("Authorization")
  expect(logged).not.toContain(API_KEY)
}, 60_000)

it.each([
  [
    "an error whose code getter throws",
    `Object.defineProperty(new Error("kept message"), "code", { get() { throw new Error("no code") } })`,
    /error=Error message="kept message"/,
  ],
  [
    "an error whose name getter throws",
    `Object.defineProperty(new Error("kept message"), "name", { get() { throw new Error("no name") } })`,
    /error=Error message="kept message"/,
  ],
  [
    "an object whose code getter throws",
    `({ get code() { throw new Error("no code") } })`,
    /error=Object/,
  ],
  [
    "a revoked Proxy",
    `(() => { const { proxy, revoke } = Proxy.revocable({}, {}); revoke(); return proxy })()`,
    /error=unprintable/,
  ],
])(
  "settles and logs a Run whose route throws %s",
  async (_, thrown, expected) => {
    const send = await app({
      "src/app/job/index.ts": `export const workflow = async () => { throw ${thrown} }`,
    })
    const waited = await send.wait("/job#workflow", {})
    expect(JSON.parse(waited.text)).toMatchObject({
      run: { status: "error", metadata: { b4: { reason: "execution_error" } } },
    })
    expect(waited.text).not.toContain("kept message")
    const [line, ...rest] = failureLines()
    expect(rest).toEqual([])
    expect(line).toMatch(expected)
    expect((await send.agui("/job#workflow")).text).toContain("RUN_ERROR")
  },
  60_000,
)

it("logs a throwing after hook, and tells no client", async () => {
  const send = await app({
    "src/middleware.ts": `
import { allow, defineMiddleware } from "@b4run/sdk"
export default defineMiddleware({
  handle: () => allow(),
  after: () => { throw new RangeError("after hook exploded") },
})
`,
    "src/app/job/index.ts": "export const workflow = async () => ({ ok: true })",
  })
  const streamed = await send.agui("/job#workflow")
  expect(streamed.text).toContain("Run execution failed")
  expect(streamed.text).not.toContain("after hook exploded")
  // The hook's own line is the one record: it knows to withhold a message
  // that quotes the answer, which the run-failed line does not.
  expect(failureLines()).toEqual([])
  const hookLines = errors.mock.calls
    .flat()
    .filter((line: unknown) => String(line).includes("middleware after hook failed"))
  expect(hookLines).toHaveLength(1)
  expect(String(hookLines[0])).toContain("RangeError: after hook exploded")
}, 60_000)

it("masks a throwing after hook's message and honours the message opt-out", async () => {
  const hook = (key: string) => ({
    "src/middleware.ts": `
import { allow, defineMiddleware } from "@b4run/sdk"
export default defineMiddleware({
  handle: () => allow(),
  after: () => { throw new Error("upstream said no: Bearer ${key}") },
})
`,
    "src/app/job/index.ts": "export const workflow = async () => ({ ok: true })",
  })
  const hookLines = () =>
    errors.mock.calls
      .flat()
      .map(String)
      .filter((line: string) => line.includes("middleware after hook failed"))
  await (await app(hook("sk-secret-token-0123456789abcdef"))).agui("/job#workflow")
  expect(hookLines()).toHaveLength(1)
  expect(hookLines()[0]).toContain("upstream said no")
  expect(hookLines()[0]).not.toContain("sk-secret-token-0123456789abcdef")
  errors.mockClear()
  vi.stubEnv("B4_LOG_ERROR_MESSAGE_DISABLED", "1")
  try {
    await (await app(hook("sk-secret-token-0123456789abcdef"))).agui("/job#workflow")
    expect(hookLines()).toHaveLength(1)
    expect(hookLines()[0]).not.toContain("upstream said no")
  } finally {
    vi.unstubAllEnvs()
  }
}, 120_000)

it("writes no run-failed line for a hook outcome an agent route wraps", async () => {
  const { AnsweredRunError, HookFailedError, MiddlewareAfterError } = await import(
    "../src/lib/dev/middleware-after.ts"
  )
  const { formatRunFailure } = await import("../src/lib/runtime/run-failure-log.ts")
  const run = { threadId: "t", runId: "r", agentId: "/chat#agent" } as never
  const rejected = new MiddlewareAfterError({
    action: "reject",
    status: 422,
    body: { error: "refused: the answer said X" },
  } as never)
  expect(formatRunFailure(run, new AnsweredRunError(rejected))).toBeUndefined()
  expect(formatRunFailure(run, new AnsweredRunError(new HookFailedError()))).toBeUndefined()
  expect(formatRunFailure(run, new HookFailedError())).toBeUndefined()
}, 60_000)

it("does not log an after hook's reject as a failure", async () => {
  const send = await app({
    "src/middleware.ts": `
import { allow, defineMiddleware, reject } from "@b4run/sdk"
export default defineMiddleware({
  handle: () => allow(),
  after: () => reject(422, { error: "refused: the answer said X" }),
})
`,
    "src/app/job/index.ts": "export const workflow = async () => ({ ok: true })",
  })
  const streamed = await send.agui("/job#workflow")
  expect(streamed.text).toContain("RUN_ERROR")
  expect(streamed.text).toContain("refused: the answer said X")
  expect(failureLines()).toEqual([])
  expect(errors.mock.calls.flat().join(" ")).not.toContain("the answer said X")
}, 60_000)

it("logs nothing for a Run that succeeds", async () => {
  const send = await app({
    "src/app/job/index.ts": "export const workflow = async () => ({ ok: true })",
  })
  expect(JSON.parse((await send.wait("/job#workflow", {})).text)).toMatchObject({
    run: { status: "success" },
  })
  expect(failureLines()).toEqual([])
}, 60_000)
