import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { BUILT_IN_TOOL_NAMES, type MemoryStoreLike } from "@b4run/core"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createAimock, script } from "../../testing/dist/index.js"
import { streamResolvedRoute } from "../src/lib/runtime/execute-route.js"

// What the model is really sent: for a main agent and for its subagent, every
// tool a built-in capability's prompt text names must be in the same request's
// tool list. Both routes below turn on every built-in capability.

const zodDir = resolve(dirname(fileURLToPath(import.meta.url)), "../node_modules/zod")
const QUESTION = "Plan the work"
const TASK = "Do the research"
const cleanup: Array<() => Promise<unknown>> = []

beforeEach(() => {
  vi.stubEnv("OPENAI_API_KEY", "test-not-used")
})
afterEach(async () => {
  vi.unstubAllEnvs()
  for (const fn of cleanup.splice(0)) await fn()
})

const MEMORY = `import { defineMemory } from "@b4run/sdk"
import { z } from "zod"
export default defineMemory({
  kind: "semantic",
  scope: ["route"],
  schema: z.object({ subject: z.string(), predicate: z.string(), value: z.string() }),
})
`

/** Only `search` is reached: no script here calls a memory tool. */
const memoryStore = async () =>
  ({
    search: async () => [{ id: "memory_1", content: "The user prefers tabs", updatedAt: "now" }],
  }) as unknown as MemoryStoreLike

const agentSource = (systemPrompt: string, tools?: object) =>
  `import { agent } from "@b4run/sdk"\nexport default agent(${JSON.stringify({
    model: "gpt-5.4-mini",
    systemPrompt,
    description: systemPrompt,
    ...(tools ? { tools } : {}),
  })})\n`

/** The marker files that turn on planning, skills and both kinds of route memory. */
const markers = (routeDir: string) => ({
  [`${routeDir}/plan.md`]: "- [ ] Find the source\n- [x] Read the question\n",
  [`${routeDir}/memory.md`]: "Route fact.\n",
  [`${routeDir}/memory.ts`]: MEMORY,
  [`${routeDir}/skills/cite/SKILL.md`]: "---\ndescription: How to cite.\n---\n\nUse brackets.\n",
})

interface Sent {
  readonly prompt: string
  readonly tools: readonly string[]
}

/** One delegation from `/main` to `research`: the first request each model got. */
async function requests(scopes: { main?: object; child?: object } = {}): Promise<{
  readonly main: Sent
  readonly child: Sent
}> {
  const appRoot = await mkdtemp(join(tmpdir(), "b4-capability-prompt-"))
  cleanup.push(() => rm(appRoot, { force: true, recursive: true }))
  const files: Record<string, string> = {
    "package.json": '{"type":"module"}\n',
    "b4.config.ts": "export default {}\n",
    "workspace/AGENTS.md": "House rule.\n",
    "src/app/main/index.ts": agentSource("Main.", scopes.main),
    ...markers("src/app/main"),
    "src/app/main/subagents/research/index.ts": agentSource("Research.", scopes.child),
    ...markers("src/app/main/subagents/research"),
    "src/app/main/subagents/research/subagents/reader/index.ts": agentSource("Reader."),
  }
  for (const [path, source] of Object.entries(files)) {
    await mkdir(dirname(join(appRoot, path)), { recursive: true })
    await writeFile(join(appRoot, path), source)
  }
  await mkdir(join(appRoot, "node_modules"))
  await symlink(zodDir, join(appRoot, "node_modules/zod"), "dir")

  const mock = await createAimock({
    fixtures: script()
      .user(QUESTION)
      .callsTool("task", { subagent: "research", input: TASK })
      .replies("Done.")
      .user(TASK)
      .replies("Found it.")
      .build(),
  })
  cleanup.push(() => mock.close())
  vi.stubEnv("OPENAI_BASE_URL", mock.baseUrl)

  for await (const _chunk of streamResolvedRoute({
    appRoot,
    input: { messages: [{ role: "user", content: QUESTION }] },
    memoryStore,
    routeFile: join(appRoot, "src/app/main/index.ts"),
    routeId: "/main",
    routePath: "/main",
    threadId: appRoot,
  })) {
    // Only what the model was sent matters here.
  }

  const sent = mock.getRequests().map((request) => {
    const body = request.body as unknown as {
      messages: readonly { role: string; content: string }[]
      tools?: readonly { function: { name: string } }[]
    }
    return {
      user: body.messages.find(({ role }) => role === "user")?.content,
      prompt: body.messages.find(({ role }) => role === "developer")?.content ?? "",
      tools: (body.tools ?? []).map((tool) => tool.function.name),
    }
  })
  const main = sent.find(({ user }) => user === QUESTION)
  const child = sent.find(({ user }) => user === TASK)
  if (!main || !child) throw new Error("expected a request from both agents")
  return { main, child }
}

/** Built-in tool names in the text, plus anything written as a call, `name(`. */
function toolsNamedIn(prompt: string): readonly string[] {
  const calls = [...prompt.matchAll(/\b([A-Za-z_]\w*)\(/g)].map((match) => match[1] as string)
  // "task" is also an ordinary word, so it only counts when written as code.
  const known = BUILT_IN_TOOL_NAMES.filter((name) =>
    new RegExp(name === "task" ? "`task\\b" : `\\b${name}\\b`).test(prompt),
  )
  return [...new Set([...calls, ...known])].sort()
}

const missing = ({ prompt, tools }: Sent) =>
  toolsNamedIn(prompt).filter((name) => !tools.includes(name))

describe("capability prompt text names only tools the agent has", () => {
  it("for a main agent and its subagent, with the default tools", async () => {
    const { main, child } = await requests()

    // The main agent has every tool, so this also shows each capability is on.
    expect(toolsNamedIn(main.prompt)).toEqual([
      "readSkill",
      "recall",
      "task",
      "writeFile",
      "writeTodos",
    ])
    expect({ main: missing(main), child: missing(child) }).toEqual({ main: [], child: [] })

    // The child keeps what is useful without the tools, and its own `task`.
    expect(child.tools).toEqual(["task"])
    expect(toolsNamedIn(child.prompt)).toEqual(["task"])
    expect(child.prompt).toContain("- [pending] Find the source")
    expect(child.prompt).toContain("House rule.")
    expect(child.prompt).toContain("Route fact.")
    expect(child.prompt).toContain("The user prefers tabs")
    expect(child.prompt).not.toContain("# Skills")
  }, 60_000)

  it("for a main agent whose route denies the tools", async () => {
    const { main } = await requests({
      main: { deny: ["writeTodos", "readSkill", "recall", "writeFile"] },
    })
    expect(toolsNamedIn(main.prompt)).toEqual(["task"])
    expect(missing(main)).toEqual([])
  }, 60_000)

  it("for a subagent that is allowed the tools, with the full text", async () => {
    const allow = ["writeTodos", "readSkill", "recall", "writeFile"]
    const { main, child } = await requests({ child: { allow } })
    expect(missing(child)).toEqual([])
    expect(toolsNamedIn(child.prompt)).toEqual(toolsNamedIn(main.prompt))
  }, 60_000)
})
