import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { nativeThreadUUID } from "@b4run/ag-ui/view"
import { afterEach, describe, expect, it } from "vitest"
import { createAimock } from "../../testing/dist/aimock-runner.js"
import { script } from "../../testing/dist/fixture-builder.js"
import { createRuntimeFetchHandler } from "../src/lib/dev/runtime-fetch-handler.ts"

/**
 * Approval grants through a REAL agent route: a model turn calls an
 * approve-gated tool, the permission gate parks it on the checkpointer, and the
 * grant minted at that park answers the resume exactly once.
 *
 * `approval-grants-endpoint.test.ts` seeds grant rows against a stub graph and
 * a canned pending write, and the park-site test in `@b4run/core` drives a bare
 * compiled graph. Neither goes through an `agent()` route, so neither shows
 * that the minter the adapter injects into `config.configurable` is still the
 * one the permission gate reads when the tool runs inside the agent loop. This
 * does, end to end.
 */

const cleanup: Array<() => Promise<void> | void> = []

afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn()
})

const PARK_ROUTE = [
  'import { agent } from "@b4run/sdk"',
  "export default agent({",
  '  model: "gpt-5-mini",',
  '  systemPrompt: "You are a test agent. Use the provided tools when asked.",',
  '  tools: { approve: ["deployProd"] },',
  "})",
  "",
].join("\n")

/** Appends one line per execution, so a replayed resume that ran it twice shows. */
const DEPLOY_TOOL = [
  'import { appendFile } from "node:fs/promises"',
  "/** Deploy to an environment. */",
  "export default async function deployProd(input: { env: string }): Promise<string> {",
  "  await appendFile(process.env.B4_GRANT_TEST_LEDGER as string, input.env + '\\n')",
  "  return 'deployed to ' + input.env",
  "}",
  "",
].join("\n")

async function fixtureApp(
  mode: "required" | "optional",
): Promise<{ appRoot: string; ledger: string }> {
  const appRoot = await mkdtemp(join(tmpdir(), "b4-grant-agent-"))
  cleanup.push(() =>
    rm(appRoot, {
      force: true,
      maxRetries: 5,
      recursive: true,
      retryDelay: 100,
    }),
  )
  const files: Record<string, string> = {
    "b4.config.ts": `export default { approvals: { grants: ${JSON.stringify(mode)} } }\n`,
    "package.json": '{ "name": "grant-agent-fixture", "type": "module" }\n',
    "src/app/park/index.ts": PARK_ROUTE,
    "src/app/park/tools/deployProd.ts": DEPLOY_TOOL,
  }
  for (const [rel, body] of Object.entries(files)) {
    const filePath = join(appRoot, rel)
    await mkdir(dirname(filePath), { recursive: true })
    await writeFile(filePath, body, "utf8")
  }
  const ledger = join(appRoot, "deploys.log")
  await writeFile(ledger, "", "utf8")
  const previous = process.env.B4_GRANT_TEST_LEDGER
  process.env.B4_GRANT_TEST_LEDGER = ledger
  cleanup.push(() => {
    if (previous === undefined) delete process.env.B4_GRANT_TEST_LEDGER
    else process.env.B4_GRANT_TEST_LEDGER = previous
  })
  return { appRoot, ledger }
}

async function withAimock(): Promise<void> {
  const aimock = await createAimock({
    fixtures: script()
      .user("deploy to staging")
      .callsTool("deployProd", { env: "staging" })
      .replies("Deployed to staging.")
      .build(),
  })
  const prevBaseUrl = process.env.OPENAI_BASE_URL
  const prevKey = process.env.OPENAI_API_KEY
  process.env.OPENAI_BASE_URL = aimock.baseUrl
  process.env.OPENAI_API_KEY = process.env.OPENAI_API_KEY ?? "test-not-used"
  cleanup.push(async () => {
    if (prevBaseUrl === undefined) delete process.env.OPENAI_BASE_URL
    else process.env.OPENAI_BASE_URL = prevBaseUrl
    if (prevKey === undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY = prevKey
    await aimock.close()
  })
}

async function createHandler(appRoot: string) {
  const handler = await createRuntimeFetchHandler({
    appRoot,
    apSseHeartbeatIntervalMs: 60_000,
    drainDeadlineMs: 250,
  })
  cleanup.push(() => handler.close())
  return handler
}

type Handler = Awaited<ReturnType<typeof createHandler>>

async function park(handler: Handler, threadId: string): Promise<void> {
  const response = await handler.fetch(
    new Request("http://localhost/runs/wait", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        thread_id: threadId,
        if_not_exists: "create",
        agent_id: "/park#agent",
        input: { messages: [{ role: "user", content: "deploy to staging" }] },
      }),
    }),
  )
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({
    run: { status: "interrupted" },
  })
}

async function pending(handler: Handler, threadId: string) {
  const response = await handler.fetch(new Request(`http://localhost/threads/${threadId}`))
  expect(response.status).toBe(200)
  const recovery = JSON.parse(await response.text()).metadata.b4
  expect(recovery.pending).toHaveLength(1)
  const { namespace, data } = recovery.pending[0]
  expect(namespace).toEqual([])
  return [{ interruptId: data.interruptId, grant: data.b4.grant }]
}

async function resume(
  handler: Handler,
  threadId: string,
  entry: { interruptId: string; grant?: string },
  submissionId = crypto.randomUUID(),
) {
  const response = await handler.fetch(
    new Request(`http://localhost/threads/${threadId}/commands`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: 2,
        method: "input.respond",
        params: {
          namespace: [],
          interruptId: entry.interruptId,
          response: { decision: "once", grant: entry.grant },
          metadata: { b4: { v: 1, submissionId } },
        },
      }),
    }),
  )
  expect(response.status).toBe(200)
  return JSON.parse(await response.text())
}

async function nativePark(handler: Handler, threadId: string) {
  const response = await aguiResume(handler, threadId)
  expect(response.status).toBe(200)
  expect(await response.text()).toContain("RUN_FINISHED")
  const id = await nativeThreadUUID(threadId)
  const read = async () => {
    const result = await handler.fetch(
      new Request(`http://localhost/threads/${id}`, {
        headers: { "B4-Native-Thread-Id": encodeURIComponent(threadId) },
      }),
    )
    expect(result.status).toBe(200)
    const { events } = JSON.parse(await result.text()).values.agui
    const prompt = events.at(-1).outcome.interrupts[0]
    expect(prompt.metadata.grant.length).toBeGreaterThan(20)
    return { interruptId: prompt.id, grant: prompt.metadata.grant }
  }
  const first = await read()
  expect(await read()).toEqual(first)
  return first
}

/** Resume over AG-UI. `entry` is the AG-UI ResumeEntry as the client would send it. */
async function aguiResume(
  handler: Handler,
  threadId: string,
  entry?: Record<string, unknown>,
  runId = crypto.randomUUID(),
): Promise<Response> {
  return handler.fetch(
    new Request(`http://localhost/agui/${encodeURIComponent("/park#agent")}`, {
      body: JSON.stringify({
        context: [],
        forwardedProps: {},
        messages: [{ id: "u1", role: "user", content: "deploy to staging" }],
        ...(entry ? { resume: [entry] } : {}),
        runId,
        state: {},
        threadId,
        tools: [],
      }),
      headers: {
        accept: "text/event-stream",
        "content-type": "application/json",
      },
      method: "POST",
    }),
  )
}

async function deploys(ledger: string): Promise<string[]> {
  return (await readFile(ledger, "utf8")).split("\n").filter(Boolean)
}

async function codeOf(response: Response): Promise<unknown> {
  return ((await response.json()) as { error?: { details?: { code?: unknown } } }).error?.details
    ?.code
}

describe("approval grants through an agent route", () => {
  it("mints a grant at the permission park, and it answers the resume exactly once", async () => {
    await withAimock()
    const { appRoot, ledger } = await fixtureApp("required")
    const handler = await createHandler(appRoot)
    const threadId = crypto.randomUUID()

    await park(handler, threadId)
    const [parked] = await pending(handler, threadId)
    expect(parked?.interruptId).toMatch(/^perm-/)
    expect(typeof parked?.grant).toBe("string")
    expect(parked?.grant?.length ?? 0).toBeGreaterThan(20)
    expect(await deploys(ledger)).toEqual([])

    const entry = {
      interruptId: parked?.interruptId,
      status: "resolved",
      payload: "once",
      grant: parked?.grant,
    }
    const token = crypto.randomUUID()
    const accepted = await resume(handler, threadId, entry, token)
    expect(accepted.type).toBe("success")
    const waited = await handler.fetch(
      new Request(`http://localhost/runs/${accepted.result.runId}/wait`),
    )
    expect(await waited.json()).toMatchObject({ run: { status: "success" } })
    expect(await deploys(ledger)).toEqual(["staging"])
    const retry = await resume(handler, threadId, entry, token)
    expect(retry.result).toMatchObject({
      runId: accepted.result.runId,
      b4: { receipt: { replayed: true } },
    })
    const replay = await resume(handler, threadId, entry)
    expect(replay.type).toBe("error")
    expect(replay.error).toBe("no_such_interrupt")
    expect(await deploys(ledger)).toEqual(["staging"])
  }, 60_000)

  it("refuses a resume that omits the grant under required, and runs nothing", async () => {
    await withAimock()
    const { appRoot, ledger } = await fixtureApp("required")
    const handler = await createHandler(appRoot)
    const threadId = crypto.randomUUID()

    await park(handler, threadId)
    const [parked] = await pending(handler, threadId)

    const response = await resume(handler, threadId, {
      interruptId: parked?.interruptId,
    })
    expect(response).toMatchObject({
      type: "error",
      meta: { b4: { code: "grant_invalid" } },
    })
    expect(await deploys(ledger)).toEqual([])
  }, 60_000)

  it("replays standard tool activity, then resumes once under the original native identifiers", async () => {
    await withAimock()
    const { appRoot, ledger } = await fixtureApp("required")
    const handler = await createHandler(appRoot)
    const threadId = crypto.randomUUID()
    await park(handler, threadId)
    const [parked] = await pending(handler, threadId)
    if (!parked) throw new Error("Expected a permission prompt")
    const snapshot = async () => {
      const result = await handler.fetch(
        new Request(`http://localhost/threads/${threadId}`, {
          headers: { "B4-Native-Thread-Id": threadId },
        }),
      )
      expect(result.status).toBe(200)
      return JSON.parse(await result.text()).values.agui.events
    }
    expect(await snapshot()).toContainEqual(
      expect.objectContaining({
        type: "TOOL_CALL_START",
        toolCallName: "deployProd",
      }),
    )
    const runId = crypto.randomUUID()
    const entry = {
      interruptId: parked.interruptId,
      status: "resolved",
      payload: "once",
      metadata: { grant: parked.grant },
    }
    const invalid = await aguiResume(
      handler,
      threadId,
      { ...entry, metadata: { grant: "incorrect" } },
      runId,
    )
    expect(invalid.status).toBe(403)
    const accepted = await aguiResume(handler, threadId, entry, runId)
    expect(accepted.status).toBe(200)
    expect((await accepted.text()).match(/RUN_FINISHED/g)).toHaveLength(1)
    const replay = await aguiResume(handler, threadId, entry, runId)
    expect(replay.status).toBe(409)
    expect(await replay.json()).toMatchObject({
      code: "submission_already_accepted",
      metadata: { b4: { receipt: { submissionId: runId, replayed: true } } },
    })
    const events = await snapshot()
    expect(events).toContainEqual(
      expect.objectContaining({
        type: "RUN_STARTED",
        threadId,
        runId,
        input: expect.objectContaining({
          resume: [
            {
              status: "resolved",
              interruptId: parked.interruptId,
              payload: "once",
            },
          ],
        }),
      }),
    )
    expect(JSON.stringify(events)).not.toContain(parked.grant)
    expect(await deploys(ledger)).toEqual(["staging"])
  }, 60000)

  it("a native cancellation denies the prompt without invoking the tool", async () => {
    await withAimock()
    const { appRoot, ledger } = await fixtureApp("required")
    const handler = await createHandler(appRoot)
    const threadId = crypto.randomUUID()
    const parked = await nativePark(handler, threadId)
    const result = await aguiResume(handler, threadId, {
      interruptId: parked.interruptId,
      status: "cancelled",
      metadata: { grant: parked.grant },
    })
    expect(result.status).toBe(200)
    expect(await result.text()).toContain("RUN_FINISHED")
    expect(await deploys(ledger)).toEqual([])
  }, 60000)

  it("consumes a grant sent in the AG-UI entry's metadata", async () => {
    await withAimock()
    const { appRoot, ledger } = await fixtureApp("required")
    const handler = await createHandler(appRoot)
    const threadId = "t-grant-agui-metadata"

    const parked = await nativePark(handler, threadId)
    const response = await aguiResume(handler, threadId, {
      interruptId: parked?.interruptId,
      status: "resolved",
      payload: "once",
      metadata: { grant: parked?.grant },
    })
    expect(response.status).toBe(200)
    await response.text()
    expect(await deploys(ledger)).toEqual(["staging"])
  }, 60_000)

  it("does not read a top-level grant on an AG-UI entry: under required it is grant_required", async () => {
    await withAimock()
    const { appRoot, ledger } = await fixtureApp("required")
    const handler = await createHandler(appRoot)
    const threadId = "t-grant-agui-toplevel"

    const parked = await nativePark(handler, threadId)
    const response = await aguiResume(handler, threadId, {
      interruptId: parked?.interruptId,
      status: "resolved",
      payload: "once",
      grant: parked?.grant,
    })
    expect(response.status).toBe(400)
    expect(await codeOf(response)).toBe("grant_required")
    expect(await deploys(ledger)).toEqual([])
  }, 60_000)
})
