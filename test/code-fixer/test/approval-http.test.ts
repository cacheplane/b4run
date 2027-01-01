import { appendFile, readdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { createSubprocessApp, type SubprocessApp } from "@b4run/testing"
import { type FixtureResponse, LLMock } from "@copilotkit/aimock"
import { afterEach, beforeEach, expect, it } from "vitest"
import type prepareReview from "../../../examples/code-fixer/server/src/app/fix/tools/prepareReview.ts"
import { hostApp, hostWorkspace, removeHostApp } from "../evaluation/host-app.ts"
import { replayFixture, taskInput } from "../evaluation/replay.ts"

interface Prompt {
  namespace: string[]
  data: {
    interruptId: string
    payload: {
      allowedDecisions: string[]
      request: { step: { label: string }; detail: { argsPreview: string } }
    }
    b4: { grant?: string }
  }
}

let appRoot: string
let mock: LLMock
let app: SubprocessApp | undefined
let prepared: Awaited<ReturnType<typeof prepareReview>>
beforeEach(async () => {
  appRoot = await hostApp()
  // The scripted repair, and then a request that names the digest the tool returned.
  const steps = (await replayFixture("cli-flags")).build().slice(0, -1)
  let step = 0
  mock = new LLMock({ port: 0, chunkSize: 4096 })
  mock.addFixture({
    match: {},
    response(request): FixtureResponse {
      const response = steps[step++]?.response
      if (response && "toolCalls" in response)
        return {
          toolCalls: response.toolCalls.map((call) => ({
            ...call,
            arguments: JSON.stringify(call.arguments),
          })),
        }
      if (step > steps.length + 1) return { content: "Done." }
      const result = [...request.messages].reverse().find((message) => message.role === "tool")
      prepared = JSON.parse(result?.content as string)
      const args = JSON.stringify({ digest: prepared.digest })
      return { toolCalls: [{ id: "export", name: "exportForReview", arguments: args }] }
    },
  })
  await mock.start()
  app = await createSubprocessApp({
    appRoot,
    readyTimeoutMs: 120_000,
    env: { OPENAI_API_KEY: "test-not-used", OPENAI_BASE_URL: mock.baseUrl },
  })
}, 180_000)
afterEach(async () => {
  await app?.close()
  await mock.stop()
  await removeHostApp(appRoot)
})

async function json<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${app?.baseUrl}${path}`, {
    ...(body === undefined
      ? {}
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
  })
  expect(response.ok, await response.clone().text()).toBe(true)
  return (await response.json()) as T
}

it.each(["nothing", "the workspace", "the latest bundle"])(
  "shows the verifier's record over HTTP and binds the answer to it (changed: %s)",
  async (changed) => {
    const { thread_id: thread } = await json<{ thread_id: string }>("/threads", {})
    await json("/runs/wait", {
      thread_id: thread,
      agent_id: "/fix#agent",
      input: { messages: [{ role: "user", content: taskInput }] },
    })
    const state = await json<{ metadata: { b4: { pending: Prompt[] } } }>(`/threads/${thread}`)
    expect(state.metadata.b4.pending).toHaveLength(1)
    const { namespace, data } = state.metadata.b4.pending[0] as Prompt
    expect(data.payload.allowedDecisions).toEqual(["once", "deny"])
    expect(data.payload.request.step.label).toBe(
      `Export verified fix ${prepared.digest.slice(0, 12)}, 1 file: src/cli.ts (+2 -1)`,
    )
    // The README reads the record through this path.
    expect(JSON.parse(data.payload.request.detail.argsPreview)).toEqual({ digest: prepared.digest })

    if (changed === "the workspace")
      await appendFile(
        join(hostWorkspace(appRoot, prepared.candidate.workspaceId), "src/cli.ts"),
        "// changed while awaiting approval\n",
      )
    // As if another call in the same turn had verified a later fix. The label changes too.
    if (changed === "the latest bundle")
      await writeFile(
        join(appRoot, ".b4/code-fixer/verified", `latest-${prepared.candidate.workspaceId}`),
        "0".repeat(64),
      )
    const accepted = await json<{ result: { runId: string } }>(`/threads/${thread}/commands`, {
      id: 1,
      method: "input.respond",
      params: {
        namespace,
        interruptId: data.interruptId,
        response: {
          decision: "once",
          ...(data.b4.grant !== undefined ? { grant: data.b4.grant } : {}),
        },
      },
    })
    const resumed = await json(`/runs/${accepted.result.runId}/wait`)
    const outbox = join(appRoot, ".b4/code-fixer/review-outbox")
    expect(await readdir(outbox).catch(() => [])).toEqual(
      changed === "nothing" ? [`${prepared.digest}.json`] : [],
    )
    // B4 refuses this answer before the tool runs: the request's label is no longer the same.
    if (changed === "the latest bundle")
      expect(JSON.stringify(resumed)).toContain("Invalid permission continuation")
    if (changed === "the workspace") expect(JSON.stringify(resumed)).toContain("src/cli.ts differs")
  },
  180_000,
)
