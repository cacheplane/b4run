// A failed tool call reaches the model, the AG-UI client and the thread's
// stored messages as a message only: no stack frames, no server paths.
import { rmSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { type Aimock, createAimock } from "../src/aimock-runner.js"
import { script } from "../src/fixture-builder.js"
import { createAgentHarness } from "../src/harness.js"
import { type AgentProtocolInjector, createAgentProtocolInjector } from "../src/http-inject.js"

const appRoot = fileURLToPath(new URL("./fixtures/probe-app", import.meta.url))
const repoRoot = fileURLToPath(new URL("../../../", import.meta.url))
const route = "/failing-tools#agent"

function expectNoServerPaths(text: string): void {
  expect(text).not.toMatch(/\s{4}at /)
  expect(text).not.toContain("file://")
  expect(text).not.toContain("node_modules")
  expect(text).not.toContain(repoRoot)
}

const cases = [
  {
    name: "arguments that fail the tool's schema",
    prompt: "greet Ada",
    tool: "greet",
    args: { fullName: "Ada" },
    expected: [
      "Error: Received tool input did not match expected schema",
      "expected string, received undefined\n  → at name\n Please fix your mistakes.",
    ],
  },
  {
    name: "a tool that throws",
    prompt: "explode please",
    tool: "explode",
    args: { reason: "test" },
    expected: ["Error: exploded: test\n Please fix your mistakes."],
  },
  {
    name: "a constraint rejection",
    prompt: "file the report",
    tool: "fileReport",
    args: { title: "Q3" },
    expected: ["Reports are closed for today."],
  },
] as const

describe("through the agent harness", () => {
  it.each(cases)(
    "$name",
    async ({ prompt, tool, args, expected }) => {
      const h = await createAgentHarness({ appRoot, route })
      try {
        const run = await h.run({
          input: prompt,
          fixtures: script().user(prompt).callsTool(tool, args).replies("Understood."),
        })
        const content = run.toolResults.find((result) => result.name === tool)?.content
        for (const text of expected) expect(content).toContain(text)
        expectNoServerPaths(String(content))
      } finally {
        await h.close()
      }
    },
    60_000,
  )
})

describe("over HTTP", () => {
  let mock: Aimock
  let server: AgentProtocolInjector
  const previous = { url: process.env.OPENAI_BASE_URL, key: process.env.OPENAI_API_KEY }

  beforeAll(async () => {
    const fixtures = cases.flatMap(({ prompt, tool, args }) =>
      script().user(prompt).callsTool(tool, args).replies("Understood.").build(),
    )
    mock = await createAimock({ fixtures })
    process.env.OPENAI_BASE_URL = mock.baseUrl
    process.env.OPENAI_API_KEY = "test-not-used"
    server = await createAgentProtocolInjector({ appRoot })
  }, 60_000)

  afterAll(async () => {
    await server?.close()
    await mock?.close()
    if (previous.url === undefined) delete process.env.OPENAI_BASE_URL
    else process.env.OPENAI_BASE_URL = previous.url
    if (previous.key === undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY = previous.key
    rmSync(join(appRoot, ".gitignore"), { force: true })
  })

  it.each(cases)(
    "$name",
    async ({ prompt, tool, expected }) => {
      const before = mock.getRequests().length
      const threadId = `failing-${tool}-${crypto.randomUUID()}`
      const agui = await server.inject({
        method: "POST",
        url: `/agui/${encodeURIComponent(route)}`,
        headers: { accept: "text/event-stream" },
        payload: {
          threadId,
          runId: `run-${tool}`,
          messages: [{ id: "u1", role: "user", content: prompt }],
          tools: [],
          context: [],
          state: {},
          forwardedProps: {},
        },
      })
      expect(agui.statusCode, agui.body).toBe(200)
      expect(agui.body).toContain("RUN_FINISHED")
      expect(agui.body).toContain(JSON.stringify(expected[0]).slice(1, -1))
      expectNoServerPaths(agui.body)

      // What the model itself was sent on the turn after the failure.
      const requests = mock.getRequests().slice(before)
      expect(requests).toHaveLength(2)
      const sent = JSON.stringify(requests[1]?.body)
      for (const text of expected) expect(sent).toContain(JSON.stringify(text).slice(1, -1))
      expectNoServerPaths(sent)

      const ap = await server.inject({
        method: "POST",
        url: "/runs/stream",
        payload: { agent_id: route, messages: [{ role: "user", content: prompt }] },
      })
      expect(ap.statusCode, ap.body).toBe(200)
      expect(ap.body).toContain(JSON.stringify(expected[0]).slice(1, -1))
      expectNoServerPaths(ap.body)
    },
    60_000,
  )
})
