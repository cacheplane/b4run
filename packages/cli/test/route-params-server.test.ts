import { existsSync } from "node:fs"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { nativeThreadUUID } from "@b4run/ag-ui/view"
import type { B4ToolContext } from "@b4run/sdk"
import type { RecoveryV1 } from "@b4run/sdk/agent-protocol"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createAimock } from "../../testing/dist/aimock-runner.js"
import { createRuntimeFetchHandler } from "../src/lib/dev/runtime-fetch-handler.js"

/**
 * `ctx.params` on a server: the values come from the address the caller used
 * (`/support/acme#agent` for the route `/support/[tenant]#agent`), never from
 * the request body, over both transports and across an approval and a restart.
 */

const TIMEOUT = 120_000
const cleanup: Array<() => Promise<void> | void> = []

function setEnv(name: string, value: string | undefined): void {
  const previous = process.env[name]
  if (value === undefined) delete process.env[name]
  else process.env[name] = value
  cleanup.push(() => {
    if (previous === undefined) delete process.env[name]
    else process.env[name] = previous
  })
}

beforeEach(async () => {
  const aimock = await createAimock({ fixtures: [] })
  cleanup.push(() => aimock.close())
  setEnv("B4_PERMISSIONS_MODE", undefined)
  setEnv("OPENAI_BASE_URL", aimock.baseUrl)
  setEnv("OPENAI_API_KEY", "test-not-used")
  const turn = (userMessage: string, name: string, args: Record<string, unknown>) => [
    { match: { userMessage, hasToolResult: true }, response: { content: "Done." } },
    {
      match: { userMessage },
      response: { toolCalls: [{ id: `call-${name}`, name, arguments: args }] },
    },
  ]
  aimock.addFixtures([
    ...turn("look it up", "lookup", { query: "q" }),
    ...turn("refund it", "refund", { query: "q" }),
    ...turn("delegate it", "task", { subagent: "helper", input: "look it up" }),
  ] as never)
})

afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn()
})

// The fixture tools run this source. Written here, it is typechecked against
// the context type an author's tool declares.
const readParams = (ctx: B4ToolContext) => ctx.params ?? null

const logging = (log: string, name: string) => `
import { appendFile } from "node:fs/promises"
import type { B4ToolContext } from "@b4run/sdk"
const readParams = ${readParams}
/** ${name} */
export default async function ${name}(input: { query: string }, ctx: B4ToolContext): Promise<string> {
  await appendFile(${JSON.stringify(log)}, JSON.stringify({ at: "${name}", params: readParams(ctx) }) + "\\n")
  return "ok"
}
`

async function app() {
  const appRoot = await mkdtemp(join(tmpdir(), "b4-route-params-"))
  cleanup.push(() => rm(appRoot, { force: true, maxRetries: 5, recursive: true, retryDelay: 100 }))
  const log = join(appRoot, "seen.log")
  const write = `appendFileSync(${JSON.stringify(log)}, JSON.stringify(`
  const files: Record<string, string> = {
    "b4.config.ts": "export default {}\n",
    "package.json": '{ "name": "route-params-fixture", "type": "module" }\n',
    "src/middleware.ts": `
      import { appendFileSync } from "node:fs"
      export default {
        handle: (req) => {
          if (req.method === "POST" && req.routeId === "/support/[tenant]")
            ${write}{ at: "before", params: req.params, assistantId: req.assistantId }) + "\\n")
          const caller = req.headers["x-tenant"]
          return req.params.tenant === "blocked" || (caller && caller !== req.params.tenant)
            ? { action: "reject", status: 403 }
            : { action: "continue" }
        },
        after: (run) => {
          ${write}{ at: "after", params: run.params, assistantId: run.assistantId }) + "\\n")
        },
      }`,
    "src/app/support/[tenant]/index.ts": `
      import { appendFileSync } from "node:fs"
      import { agent } from "@b4run/sdk"
      export default agent({
        model: "gpt-5.4-mini",
        systemPrompt: "Help.",
        tools: {
          approve: ["refund"],
          constrain: {
            lookup: (_args, ctx) => {
              ${write}{ at: "constrain", params: ctx.params ?? null }) + "\\n")
              return true
            },
          },
        },
      })`,
    "src/app/support/[tenant]/tools/lookup.ts": logging(log, "lookup"),
    "src/app/support/[tenant]/tools/refund.ts": logging(log, "refund"),
    "src/app/support/[tenant]/subagents/helper/index.ts": `
      import { agent } from "@b4run/sdk"
      export default agent({
        model: "gpt-5.4-mini", description: "Looks things up", systemPrompt: "Look up.",
      })`,
    "src/app/support/[tenant]/subagents/helper/tools/lookup.ts": logging(log, "lookup"),
    "src/app/jobs/[tenant]/index.ts":
      "export const workflow = async (_input, ctx) => ({ said: await ctx.tools.report({ query: 'q' }) })",
    "src/app/jobs/[tenant]/tools/report.ts": logging(log, "report"),
  }
  for (const [path, body] of Object.entries(files)) {
    await mkdir(dirname(join(appRoot, path)), { recursive: true })
    await writeFile(join(appRoot, path), body, "utf8")
  }
  type Handler = Awaited<ReturnType<typeof createRuntimeFetchHandler>>
  let handler: Handler
  const boot = async (extra: Partial<Parameters<typeof createRuntimeFetchHandler>[0]> = {}) => {
    handler = await createRuntimeFetchHandler({ appRoot, ...extra })
    const owned = handler
    cleanup.push(() => owned.close())
  }
  const post = async (
    path: string,
    body: unknown,
    status = 200,
    headers: Record<string, string> = {},
  ) => {
    const response = await handler.fetch(
      new Request(new URL(path, "http://localhost"), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "text/event-stream",
          ...headers,
        },
        body: JSON.stringify(body),
      }),
    )
    const text = await response.text()
    expect(response.status, text).toBe(status)
    return text
  }
  const get = async (path: string, headers: Record<string, string> = {}) =>
    (await handler.fetch(new Request(new URL(path, "http://localhost"), { headers }))).json()
  return {
    boot,
    post,
    get,
    close: () => handler.close(),
    /** What each piece of author code saw, in order, since the last read. */
    seen: async () => {
      if (!existsSync(log)) return []
      const lines = (await readFile(log, "utf8")).trim().split("\n").filter(Boolean)
      await writeFile(log, "")
      return lines.map(
        (line) => JSON.parse(line) as { at: string; params: unknown; assistantId?: string },
      )
    },
    wait: async (agentId: string, content: string, input = {}, threadId = crypto.randomUUID()) => {
      const turn = JSON.parse(
        await post("/runs/wait", {
          thread_id: threadId,
          if_not_exists: "create",
          agent_id: agentId,
          input: { messages: [{ role: "user", content }], ...input },
        }),
      )
      return { threadId, status: turn.run.status as string }
    },
    agui: async (agentId: string, content: string, extra: Record<string, unknown> = {}) =>
      (
        await post(`/agui/${encodeURIComponent(agentId)}`, {
          threadId: "t-1",
          runId: crypto.randomUUID(),
          messages: content ? [{ id: "m1", role: "user", content }] : [],
          tools: [],
          state: {},
          context: [],
          forwardedProps: {},
          ...extra,
        })
      )
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => JSON.parse(line.slice(5))),
  }
}

const TEMPLATE = "/support/[tenant]#agent"
const ACME = "/support/acme#agent"
const GLOBEX = "/support/globex#agent"
const acme = { tenant: "acme" }
const at = (seen: readonly { at: string; params: unknown }[], name: string) =>
  seen.filter((entry) => entry.at === name).map((entry) => entry.params)

describe("route params over the Agent Protocol", () => {
  it(
    "reach the middleware, the constraint and the tool",
    async () => {
      const a = await app()
      await a.boot()
      expect((await a.wait(ACME, "look it up")).status).toBe("success")
      const seen = await a.seen()
      // Never the bracketed entry too: a fail-closed check would refuse it on every call.
      expect(new Set(at(seen, "before").map((params) => JSON.stringify(params)))).toEqual(
        new Set([JSON.stringify(acme)]),
      )
      expect(at(seen, "constrain")).toEqual([acme])
      expect(at(seen, "lookup")).toEqual([acme])
      // A rule written against the route's registered id still applies.
      expect(new Set(seen.flatMap((entry) => entry.assistantId ?? []))).toEqual(new Set([TEMPLATE]))
    },
    TIMEOUT,
  )

  it(
    "never come from the body",
    async () => {
      const a = await app()
      await a.boot()
      await a.wait(ACME, "look it up", { tenant: "globex" })
      expect(at(await a.seen(), "lookup")).toEqual([acme])
      await a.wait(TEMPLATE, "look it up", { tenant: "globex" })
      const seen = await a.seen()
      expect(at(seen, "lookup")).toEqual([null])
      expect(at(seen, "before").every((params) => Object.keys(params as object).length === 0)).toBe(
        true,
      )
    },
    TIMEOUT,
  )

  it(
    "let middleware refuse one tenant",
    async () => {
      const a = await app()
      await a.boot()
      await a.post(
        "/runs/wait",
        { agent_id: "/support/blocked#agent", input: { messages: [] } },
        404,
      )
      expect(await a.get(`/agents/${encodeURIComponent(ACME)}`)).toMatchObject({ agent_id: ACME })
    },
    TIMEOUT,
  )

  it(
    "are the same after an approval answered by a restarted server",
    async () => {
      const a = await app()
      await a.boot()
      const parked = await a.wait(ACME, "refund it")
      expect(parked.status).toBe("interrupted")
      await a.close()
      await a.boot()
      await a.seen()
      const thread = (await a.get(`/threads/${parked.threadId}`)) as {
        metadata: { b4: RecoveryV1 }
      }
      const [prompt] = thread.metadata.b4.pending
      const accepted = JSON.parse(
        await a.post(`/threads/${parked.threadId}/commands`, {
          id: 1,
          method: "input.respond",
          params: {
            namespace: prompt?.namespace,
            interruptId: prompt?.data.interruptId,
            response: { decision: "once" },
          },
        }),
      )
      expect(accepted).toMatchObject({ type: "success" })
      const settled = (await a.get(`/runs/${accepted.result.runId}/wait`)) as {
        run: { status: string }
      }
      expect(settled.run.status).toBe("success")
      expect(at(await a.seen(), "refund")).toEqual([acme])
    },
    TIMEOUT,
  )

  it(
    "reach a subagent's tool, and a tool a workflow calls",
    async () => {
      const a = await app()
      await a.boot()
      expect((await a.wait(ACME, "delegate it")).status).toBe("success")
      expect(at(await a.seen(), "lookup")).toEqual([acme])
      expect((await a.wait("/jobs/acme#workflow", "go")).status).toBe("success")
      expect(at(await a.seen(), "report")).toEqual([acme])
    },
    TIMEOUT,
  )
})

it(
  "restores an AG-UI thread started at a filled-in address",
  async () => {
    const a = await app()
    await a.boot()
    await a.agui(ACME, "look it up")
    const restored = await a.get(`/threads/${await nativeThreadUUID("t-1")}`, {
      "b4-native-thread-id": "t-1",
      "b4-native-agent-id": encodeURIComponent(ACME),
    })
    expect(JSON.stringify(restored)).toContain("Done.")
  },
  TIMEOUT,
)

it(
  "warns once per route about a call by the bracketed id",
  async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    cleanup.push(() => warn.mockRestore())
    const a = await app()
    await a.boot()
    const warnings = () =>
      warn.mock.calls.map(String).filter((line) => line.includes("bracketed id"))
    await a.wait("/jobs/acme#workflow", "go")
    expect(warnings()).toEqual([])
    await a.wait("/jobs/[tenant]#workflow", "go")
    await a.wait("/jobs/[tenant]#workflow", "go")
    expect(warnings()).toHaveLength(1)
    expect(warnings()[0]).toContain("/jobs/<tenant>#workflow")
  },
  TIMEOUT,
)

describe.each([
  ["the durable runtime", {}],
  ["a host without one", { requestStores: () => ({}) }],
] as const)("route params over AG-UI on %s", (name, extra) => {
  const body = (threadId: string, content = "look it up") => ({
    threadId,
    runId: crypto.randomUUID(),
    messages: [{ id: crypto.randomUUID(), role: "user", content }],
    tools: [],
    state: {},
    context: [],
    forwardedProps: {},
  })
  const url = (agentId: string) => `/agui/${encodeURIComponent(agentId)}`

  it(
    "keep one tenant off another's thread",
    async () => {
      const a = await app()
      await a.boot(extra)
      const threadId = crypto.randomUUID()
      await a.post(url(ACME), body(threadId), 200, { "x-tenant": "acme" })
      await a.seen()
      const refused = await a.post(url(GLOBEX), body(threadId), 404, { "x-tenant": "globex" })
      expect(refused).not.toContain("Done.")
      const seen = await a.seen()
      expect(at(seen, "before")).toEqual([{ tenant: "globex" }, acme])
      expect(at(seen, "lookup")).toEqual([])
      // The thread's own tenant carries on.
      await a.post(url(ACME), body(threadId), 200, { "x-tenant": "acme" })
    },
    TIMEOUT,
  )

  it(
    "keep one tenant off another's thread with a guessable id",
    async () => {
      const a = await app()
      await a.boot(extra)
      await a.post(url(ACME), body("support-1"), 200, { "x-tenant": "acme" })
      await a.seen()
      // The durable runtime derives a separate thread from the id and the address.
      const durable = name === "the durable runtime"
      await a.post(url(GLOBEX), body("support-1"), durable ? 200 : 404, { "x-tenant": "globex" })
      expect(at(await a.seen(), "lookup")).toEqual(durable ? [{ tenant: "globex" }] : [])
    },
    TIMEOUT,
  )

  it(
    "reach the middleware, its after hook, the constraint and the tool",
    async () => {
      const a = await app()
      await a.boot(extra)
      const events = await a.agui(ACME, "look it up", { state: { tenant: "globex" } })
      expect(events.at(-1)).toMatchObject({ type: "RUN_FINISHED" })
      const seen = await a.seen()
      for (const name of ["before", "constrain", "lookup", "after"])
        expect(at(seen, name), name).toContainEqual(acme)
      expect(new Set(seen.map((entry) => JSON.stringify(entry.params)))).toEqual(
        new Set([JSON.stringify(acme)]),
      )
    },
    TIMEOUT,
  )

  it(
    "are the same on a resume, which another tenant's address cannot answer",
    async () => {
      const a = await app()
      await a.boot(extra)
      const threadId = crypto.randomUUID()
      const events = await a.agui(ACME, "refund it", { threadId })
      const interruptId = events.at(-1)?.outcome?.interrupts?.[0]?.id as string
      expect(interruptId).toBeTruthy()
      const resume = [{ interruptId, status: "resolved", payload: "once" }]
      const body = {
        threadId,
        runId: crypto.randomUUID(),
        messages: [],
        tools: [],
        state: {},
        context: [],
        forwardedProps: {},
        resume,
      }
      const refused = await a
        .post(`/agui/${encodeURIComponent("/support/globex#agent")}`, body, 409)
        .catch((error: unknown) => error)
      expect(refused).toBeTruthy()
      expect(at(await a.seen(), "refund")).toEqual([])
      await a.agui(ACME, "", { threadId, resume })
      expect(at(await a.seen(), "refund")).toEqual([acme])
    },
    TIMEOUT,
  )
})
