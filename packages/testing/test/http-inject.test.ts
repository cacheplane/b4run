import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { expect, it, vi } from "vitest"
import { createAimock } from "../src/aimock-runner.js"
import { script } from "../src/fixture-builder.js"
import { createAgentProtocolInjector } from "../src/http-inject.js"

const appRoot = fileURLToPath(new URL("./fixtures/probe-app", import.meta.url))

it("creates a thread + runs/wait over the in-process AP pipeline (no port)", async () => {
  const mock = await createAimock({ fixtures: script().user("hello").replies("hi there").build() })
  const prevBaseUrl = process.env.OPENAI_BASE_URL
  const prevKey = process.env.OPENAI_API_KEY
  process.env.OPENAI_BASE_URL = mock.baseUrl
  process.env.OPENAI_API_KEY = "test-not-used"
  const ap = await createAgentProtocolInjector({ appRoot })
  try {
    const created = await ap.inject({ method: "POST", url: "/threads", payload: {} })
    expect(created.statusCode).toBe(200)
    const threadId = (JSON.parse(created.body) as { thread_id: string }).thread_id
    expect(threadId).toBeTruthy()

    const run = await ap.inject({
      method: "POST",
      url: "/runs/wait",
      payload: {
        agent_id: "/chat#agent",
        thread_id: threadId,
        messages: [{ role: "user", content: "hello" }],
      },
    })
    expect(run.statusCode, run.body).toBe(200)
    const answer = JSON.parse(run.body)
    expect(answer).toMatchObject({
      run: { thread_id: threadId, status: "success", agent_id: "/chat#agent" },
    })
    expect(JSON.stringify(answer.messages)).toContain("hi there")
    const repeated = await ap.inject({ method: "GET", url: `/runs/${answer.run.run_id}/wait` })
    expect(JSON.parse(repeated.body)).toEqual(answer)
    expect(mock.getRequests()).toHaveLength(1)
  } finally {
    await ap.close()
    await mock.close()
    if (prevBaseUrl === undefined) delete process.env.OPENAI_BASE_URL
    else process.env.OPENAI_BASE_URL = prevBaseUrl
    if (prevKey === undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY = prevKey
  }
}, 60_000)

it("disposes the injector via `await using` (no-throw, idempotent close)", async () => {
  const ap = await createAgentProtocolInjector({ appRoot })
  {
    await using disposable = ap
    expect(typeof disposable.inject).toBe("function")
  }
  // Dispose delegated to close(); a second explicit close must be a safe no-op.
  await expect(ap.close()).resolves.toBeUndefined()
}, 60_000)

it("keeps the server storage warning out of test output", async () => {
  // A config with a thread store and no runtimeStorage warns on a real server.
  const quietRoot = await mkdtemp(join(tmpdir(), "b4-inject-quiet-"))
  await mkdir(join(quietRoot, "src/app/echo"), { recursive: true })
  await writeFile(join(quietRoot, "package.json"), '{"type":"module"}\n')
  await writeFile(join(quietRoot, "b4.config.ts"), "export default { threadsStore: {} }\n")
  await writeFile(
    join(quietRoot, "src/app/echo/index.ts"),
    "export const workflow = async () => ({ ok: true })\n",
  )
  const log = vi.spyOn(console, "log").mockImplementation(() => undefined)
  try {
    const ap = await createAgentProtocolInjector({ appRoot: quietRoot })
    await ap.close()
    expect(log.mock.calls.flat().join("\n")).not.toContain("runtimeStorage")
  } finally {
    log.mockRestore()
    await rm(quietRoot, { force: true, recursive: true })
  }
}, 60_000)
