import { existsSync } from "node:fs"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import type { RecoveryV1 } from "@b4run/sdk/agent-protocol"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { createAimock } from "../../testing/dist/aimock-runner.js"
import { script } from "../../testing/dist/fixture-builder.js"
import { createRuntimeFetchHandler } from "../src/lib/dev/runtime-fetch-handler.js"

/**
 * `tools.approve: [{ tool, allowAlways: false }]` over the real protocol layer: the route is
 * parked and answered through HTTP, so what a client is offered, what the server does with
 * "always", and what reaches `.b4/permissions.json` are all the shipped path's.
 */

const EVERY_CALL = '[{ tool: "refundOrder", allowAlways: false }]'
const BARE_NAME = '["refundOrder"]'
const PROMPT = "refund order 1042"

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
  setEnv("B4_PERMISSIONS_MODE", undefined) // the app's default mode, interactive
  setEnv("OPENAI_BASE_URL", aimock.baseUrl)
  setEnv("OPENAI_API_KEY", "test-not-used")
  aimock.addFixtures(
    script()
      .user(PROMPT)
      .callsTool("refundOrder", { orderId: "1042" })
      .replies("Refunded.")
      .build(),
  )
})

afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn()
})

const agentRoute = (approve: string) =>
  [
    'import { agent } from "@b4run/sdk"',
    "export default agent({",
    '  model: "gpt-5.4-mini",',
    '  systemPrompt: "Refund orders.",',
    `  tools: { approve: ${approve} },`,
    "})",
    "",
  ].join("\n")

/** An app with one route per entry, each owning a tool named `refundOrder` that logs its run. */
async function app(routes: Record<string, string>) {
  const appRoot = await mkdtemp(join(tmpdir(), "b4-approval-every-call-"))
  cleanup.push(() => rm(appRoot, { force: true, maxRetries: 5, recursive: true, retryDelay: 100 }))
  const effects = join(appRoot, "effects.log")
  const files: Record<string, string> = {
    "b4.config.ts": "export default {}\n",
    "package.json": '{ "name": "approval-every-call-fixture", "type": "module" }\n',
  }
  for (const [route, approve] of Object.entries(routes)) {
    files[`src/app/${route}/index.ts`] = agentRoute(approve)
    files[`src/app/${route}/tools/refundOrder.ts`] = [
      'import { appendFile } from "node:fs/promises"',
      "/** Refund an order. */",
      "export default async function refundOrder(input: { orderId: string }): Promise<string> {",
      `  await appendFile(${JSON.stringify(effects)}, ${JSON.stringify(`${route}\n`)})`,
      "  return 'refunded ' + input.orderId",
      "}",
      "",
    ].join("\n")
  }
  for (const [path, body] of Object.entries(files)) {
    await mkdir(dirname(join(appRoot, path)), { recursive: true })
    await writeFile(join(appRoot, path), body, "utf8")
  }
  const handler = await createRuntimeFetchHandler({ appRoot })
  cleanup.push(() => handler.close())

  const send = async (path: string, body?: unknown) => {
    const response = await handler.fetch(
      new Request(
        new URL(path, "http://localhost"),
        body === undefined
          ? {}
          : {
              method: "POST",
              headers: { "content-type": "application/json", accept: "text/event-stream" },
              body: JSON.stringify(body),
            },
      ),
    )
    const text = await response.text()
    expect(response.status, text).toBe(200)
    return text
  }
  const json = async (path: string, body?: unknown) => JSON.parse(await send(path, body))

  return {
    /** Which routes' tools ran, in order. */
    ran: async () =>
      existsSync(effects) ? (await readFile(effects, "utf8")).trim().split("\n") : [],
    /** The tool allow rules on disk. */
    rules: async (): Promise<readonly string[]> => {
      const path = join(appRoot, ".b4/permissions.json")
      return existsSync(path) ? (JSON.parse(await readFile(path, "utf8")).allow?.tool ?? []) : []
    },
    permissionsCapability: async (route: string) =>
      (await json(`/agents/${encodeURIComponent(`/${route}#agent`)}`)).capabilities[
        "run.b4.permissions"
      ],
    /** One Agent Protocol turn on a fresh thread. */
    ask: async (route: string) => {
      const threadId = crypto.randomUUID()
      const turn = await json("/runs/wait", {
        thread_id: threadId,
        if_not_exists: "create",
        agent_id: `/${route}#agent`,
        input: { messages: [{ role: "user", content: PROMPT }] },
      })
      const thread = (await json(`/threads/${threadId}`)) as { metadata: { b4: RecoveryV1 } }
      return {
        threadId,
        status: turn.run.status as string,
        pending: thread.metadata.b4.pending,
      }
    },
    answer: async (
      parked: { threadId: string; pending: RecoveryV1["pending"] },
      decision: string,
    ) => {
      const [prompt] = parked.pending
      if (!prompt) throw new Error("Missing parked approval")
      const accepted = await json(`/threads/${parked.threadId}/commands`, {
        id: 1,
        method: "input.respond",
        params: {
          namespace: prompt.namespace,
          interruptId: prompt.data.interruptId,
          response: { decision },
        },
      })
      expect(accepted, JSON.stringify(accepted)).toMatchObject({ type: "success" })
      const settled = await json(`/runs/${accepted.result.runId}/wait`)
      return settled.run.status as string
    },
    /** One AG-UI run; returns its events. */
    agui: async (route: string, threadId: string, body: Record<string, unknown>) =>
      (
        await send(`/agui/${encodeURIComponent(`/${route}#agent`)}`, {
          threadId,
          runId: crypto.randomUUID(),
          messages: [],
          tools: [],
          state: {},
          context: [],
          forwardedProps: {},
          ...body,
        })
      )
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => JSON.parse(line.slice(5))),
  }
}

const userMessage = { messages: [{ id: "m1", role: "user", content: PROMPT }] }

describe("every-call approval over Agent Protocol", () => {
  it("offers only once and deny, under the response schema the agent advertises", async () => {
    const a = await app({ refund: EVERY_CALL })
    const parked = await a.ask("refund")
    expect(parked.status).toBe("interrupted")
    const payload = parked.pending[0]?.data.payload as { responseSchema?: unknown } | undefined
    expect(payload).toMatchObject({
      type: "b4.permission",
      request: { kind: "tool", allowAlways: false, detail: { toolName: "refundOrder" } },
      allowedDecisions: ["once", "deny"],
      allowAlways: false,
    })
    // `responseSchema` is the wire shape of any answer to this agent, not this prompt's offer.
    // Clients compare it with the capability and refuse a prompt whose schema differs.
    expect(payload?.responseSchema).toEqual(
      (await a.permissionsCapability("refund")).responseSchema,
    )
  }, 60_000)

  it("treats always as once: one call runs, no rule is stored, and the next call asks", async () => {
    const a = await app({ refund: EVERY_CALL })
    expect(await a.answer(await a.ask("refund"), "always")).toBe("success")
    expect(await a.ran()).toEqual(["refund"])
    expect(await a.rules()).toEqual([])

    const next = await a.ask("refund")
    expect(next.status).toBe("interrupted")
    expect(next.pending).toHaveLength(1)
    expect(await a.ran()).toEqual(["refund"])
  }, 60_000)

  it("does not approve a same-named tool on a route that uses the bare name", async () => {
    const a = await app({ refund: EVERY_CALL, other: BARE_NAME })
    expect(await a.answer(await a.ask("refund"), "always")).toBe("success")

    const other = await a.ask("other")
    expect(other.status).toBe("interrupted")
    expect(other.pending).toHaveLength(1)
    expect(await a.ran()).toEqual(["refund"])
  }, 60_000)

  it("still offers always for a bare name, stores it, and stops asking", async () => {
    const a = await app({ refund: BARE_NAME })
    const parked = await a.ask("refund")
    expect(parked.pending[0]?.data.payload).toMatchObject({
      allowedDecisions: ["once", "always", "deny"],
      allowAlways: true,
    })
    expect(await a.answer(parked, "always")).toBe("success")
    expect(await a.rules()).toEqual(["refundOrder"])

    expect((await a.ask("refund")).status).toBe("success")
    expect(await a.ran()).toEqual(["refund", "refund"])
  }, 60_000)
})

describe("every-call approval over AG-UI", () => {
  it("treats always as once: one call runs, no rule is stored, and the next call asks", async () => {
    const a = await app({ refund: EVERY_CALL, other: BARE_NAME })
    const threadId = crypto.randomUUID()
    const interrupt = (await a.agui("refund", threadId, userMessage)).at(-1).outcome.interrupts[0]
    expect(interrupt.responseSchema).toEqual({ type: "string", enum: ["once", "deny"] })

    const resumed = await a.agui("refund", threadId, {
      resume: [{ interruptId: interrupt.id, status: "resolved", payload: "always" }],
    })
    expect(resumed.at(-1)).toMatchObject({ type: "RUN_FINISHED" })
    expect(resumed.filter((e) => e.name === "b4.step").at(-1).value).toMatchObject({
      status: "completed",
      decision: "once",
    })
    expect(await a.ran()).toEqual(["refund"])
    expect(await a.rules()).toEqual([])

    for (const route of ["refund", "other"]) {
      const next = await a.agui(route, crypto.randomUUID(), userMessage)
      expect(next.at(-1), route).toMatchObject({ outcome: { type: "interrupt" } })
    }
    expect(await a.ran()).toEqual(["refund"])
  }, 60_000)

  it("still offers always for a bare name, stores it, and stops asking", async () => {
    const a = await app({ refund: BARE_NAME })
    const threadId = crypto.randomUUID()
    const interrupt = (await a.agui("refund", threadId, userMessage)).at(-1).outcome.interrupts[0]
    expect(interrupt.responseSchema.enum).toEqual(["once", "always", "deny"])
    await a.agui("refund", threadId, {
      resume: [{ interruptId: interrupt.id, status: "resolved", payload: "always" }],
    })
    expect(await a.rules()).toEqual(["refundOrder"])

    const next = await a.agui("refund", crypto.randomUUID(), userMessage)
    expect(next.at(-1).outcome?.type).not.toBe("interrupt")
    expect(await a.ran()).toEqual(["refund", "refund"])
  }, 60_000)
})
