import { execFile } from "node:child_process"
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import type * as Testing from "@b4run/testing"

/*
 * Runs what the post describes, through this workspace's packages: one greet
 * tool wired by hand and as a B4.run file, then the same tool with its input
 * renamed. capture.mts saves the result and scenario.test.ts runs it again.
 */

type Files = Readonly<Record<string, string>>

/** The same tool in three files, for LangChain's `createAgent`, which runs on LangGraph.js. */
const HAND_WIRED_TOOL = {
  "src/tools/greet.ts": `export async function greet(input: { readonly name: string }) {
  return { message: \`Hello, \${input.name}!\` }
}
`,
  "src/schemas/greet.ts": `import { z } from "zod"

export const greetSchema = z.object({ name: z.string() })
`,
  "src/tools/index.ts": `import { tool } from "langchain"
import { greetSchema } from "../schemas/greet.js"
import { greet } from "./greet.js"

export const tools = [
  tool(greet, {
    name: "greet",
    description: "Greet someone by name.",
    schema: greetSchema,
  }),
]
`,
} as const

const HAND_WIRED_AGENT = {
  "src/agent.ts": `import { createAgent } from "langchain"
import { tools } from "./tools/index.js"

export const agent = createAgent({
  model: "gpt-5.4-mini",
  systemPrompt: "You are a friendly assistant. Use greet to greet people by name.",
  tools,
})
`,
  // Not part of the app: sends one message and prints the tool's result.
  "ask.ts": `import { agent } from "./src/agent.js"

const { messages } = await agent.invoke({ messages: [{ role: "user", content: "Greet Ada" }] })
console.log(messages.find((message) => message.type === "tool")?.content)
`,
} as const

/** The same tool with the function inline, so TypeScript infers its input from the schema. */
const INLINE_TOOL = `import { tool } from "langchain"
import { greetSchema } from "../schemas/greet.js"

export const tools = [
  tool(async (input) => ({ message: \`Hello, \${input.fullName}!\` }), {
    name: "greet",
    description: "Greet someone by name.",
    schema: greetSchema,
  }),
]
`

/** The starter's route entry, with a prompt that names the tool's input field. */
const ENTRY = `import { agent } from "@b4run/sdk"

export default agent({
  model: "gpt-5.4-mini",
  systemPrompt: "You are a friendly assistant. To greet someone, call greet with their name in \`name\`.",
})
`

/** The test the post adds beside the route. */
const TOOL_TEST = `import { expect, it } from "vitest"
import greet from "./tools/greet.js"

it("greets by name", async () => {
  expect(await greet({ name: "Ada" })).toEqual({ message: "Hello, Ada!" })
})
`

/** A scenario whose types come from \`.b4/\`. It is only type-checked here. */
const SCENARIO_TEST = `import { scenarios } from "@b4run/sdk/testing"

export default scenarios("/hello").scenario("greets Ada", (s) =>
  s
    .input({ messages: [{ role: "user", content: "Greet Ada" }] })
    .mockTool("greet", async () => ({ message: "Hello, Ada!" }))
    .expectPassed()
    .expectTool("greet", (call) => call.withArgs({ name: "Ada" })),
)
`

/** A comment on a field, and a rule a TypeScript type can't hold. */
const COMMENTED_TOOL = `/** Greet someone by name. */
export default async (input: {
  /** The name to greet. @minLength 2 */
  readonly name: string
}) => {
  return { message: \`Hello, \${input.name}!\` }
}
`

const TOOL_FILE = "src/app/hello/tools/greet.ts"
const TEST_FILE = "src/app/hello/greet.test.ts"
const PROMPT = "Greet Ada"

const renamed = (source: string) =>
  source
    .replace("name: string", "fullName: string")
    .replace("input.name", "input.fullName")
    .replace("name: z.string", "fullName: z.string")
    .replace('{ name: "Ada" }', '{ fullName: "Ada" }')

interface ToolDefinition {
  readonly type: string
  readonly function: {
    readonly name: string
    readonly description: string
    readonly parameters: {
      readonly properties: Readonly<Record<string, { readonly type: string }>>
      readonly required: readonly string[]
    }
  }
}
interface ModelRequest {
  readonly messages: readonly { readonly role: string; readonly content: unknown }[]
  readonly tools: readonly ToolDefinition[]
}

export async function observe(
  {
    createAgentHarness,
    createAimock,
    script,
  }: Pick<typeof Testing, "createAgentHarness" | "createAimock" | "script">,
  webRoot: string,
) {
  const repoRoot = resolve(webRoot, "../..")
  const template = join(repoRoot, "packages/devkit/templates/app-basic")
  const webModules = join(webRoot, "node_modules")
  const langchainModules = join(repoRoot, "packages/langchain/node_modules")
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "b4-blog-why-")))

  const write = (app: string, files: Files) => {
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(dirname(join(app, name)), { recursive: true })
      writeFileSync(join(app, name), text)
    }
    return app
  }
  /** An app that resolves this workspace's packages. */
  const create = (id: string, files: Files, from: Readonly<Record<string, string>>) => {
    const app = join(folder, id)
    mkdirSync(join(app, "node_modules"), { recursive: true })
    for (const [name, modules] of Object.entries(from))
      symlinkSync(join(modules, name), join(app, "node_modules", name), "dir")
    return write(app, {
      "package.json": JSON.stringify({ private: true, type: "module" }),
      ...files,
    })
  }

  const execute = (app: string, file: string, args: string[], env: Record<string, string> = {}) =>
    new Promise<{ exitCode: number; output: string }>((done, fail) => {
      execFile(
        file,
        args,
        { cwd: app, env: { ...process.env, B4_TELEMETRY_DISABLED: "1", NO_COLOR: "1", ...env } },
        (error, stdout, stderr) => {
          if (error && typeof error.code !== "number") return fail(error)
          const exitCode = typeof error?.code === "number" ? error.code : 0
          done({ exitCode, output: (exitCode === 0 ? stdout : stdout + stderr).trim() })
        },
      )
    })
  const typecheck = (app: string) =>
    execute(app, join(webModules, ".bin/tsc"), ["--noEmit", "--pretty", "false"])

  /** The app's own tests, from a Vitest that doesn't know it may be inside another one. */
  const runTests = async (app: string) => {
    const report = join(app, "vitest.json")
    await new Promise<void>((done, fail) => {
      const env: NodeJS.ProcessEnv = { ...process.env, NO_COLOR: "1" }
      for (const name of Object.keys(env)) if (name.startsWith("VITEST")) delete env[name]
      execFile(
        join(webModules, ".bin/vitest"),
        ["run", "--reporter=json", `--outputFile=${report}`],
        { cwd: app, env },
        // A failing test exits with 1, which one of these should.
        (error) => (error && typeof error.code !== "number" ? fail(error) : done()),
      )
    })
    const { testResults } = JSON.parse(readFileSync(report, "utf8")) as {
      testResults: {
        assertionResults: { title: string; status: string; failureMessages: string[] }[]
      }[]
    }
    return testResults.flatMap(({ assertionResults }) =>
      assertionResults.map(({ title, status, failureMessages }) => ({
        title,
        status,
        ...(failureMessages[0] ? { error: failureMessages[0].split("\n")[0] } : {}),
      })),
    )
  }

  const b4App = (id: string, files: Files) => {
    const app = create(
      id,
      {
        "src/app/hello/index.ts": readFileSync(join(template, "src/app/hello/index.ts"), "utf8"),
        [TOOL_FILE]: readFileSync(join(template, TOOL_FILE), "utf8"),
        ...files,
      },
      { "@b4run": webModules, "@types": webModules, vitest: webModules, zod: webModules },
    )
    copyFileSync(join(template, "b4.config.ts"), join(app, "b4.config.ts"))
    copyFileSync(join(template, "tsconfig.json.template"), join(app, "tsconfig.json"))
    return app
  }
  /** One scripted turn of /hello. Also writes the app's `.b4/` types. */
  const ask = async (app: string, args: Record<string, string>) => {
    const harness = await createAgentHarness({ appRoot: app, route: "/hello#agent" })
    try {
      const run = await harness.run({
        input: PROMPT,
        fixtures: script().user(PROMPT).callsTool("greet", args).replies("Done."),
      })
      const journal = (await (
        await fetch(new URL("/__aimock/journal", harness.baseUrl))
      ).json()) as { readonly body: ModelRequest }[]
      const request = journal[0]?.body
      return {
        systemPrompt: request?.messages[0]?.content,
        tools: request?.tools,
        // An error carries a stack after its message, with this machine's paths in it.
        result: String(run.toolResults[0]?.content).split(/\n\s+at \S+ \(/)[0],
        isError: run.toolResults[0]?.isError,
      }
    } finally {
      await harness.close()
    }
  }

  const handApp = (id: string, files: Files = {}) =>
    create(
      id,
      {
        "tsconfig.json": JSON.stringify({
          extends: "@b4run/config-typescript/node",
          compilerOptions: { noEmit: true },
          include: ["src"],
        }),
        ...HAND_WIRED_TOOL,
        ...HAND_WIRED_AGENT,
        ...files,
      },
      {
        "@b4run": webModules,
        "@types": webModules,
        "@langchain": langchainModules,
        langchain: langchainModules,
        zod: webModules,
      },
    )
  const askByHand = async (app: string) => {
    const mock = await createAimock({
      fixtures: script().user(PROMPT).callsTool("greet", { name: "Ada" }).replies("Done.").build(),
    })
    try {
      const { exitCode, output } = await execute(app, join(webModules, ".bin/tsx"), ["ask.ts"], {
        OPENAI_BASE_URL: mock.baseUrl,
        OPENAI_API_KEY: "not-a-key",
      })
      if (exitCode !== 0) throw new Error(output)
      const request = mock.getRequests()[0]?.body as ModelRequest | undefined
      return { tools: request?.tools, result: output }
    } finally {
      await mock.close()
    }
  }

  try {
    const starter = b4App("starter", {})
    const starterTool = readFileSync(join(starter, TOOL_FILE), "utf8")
    const asOneFile = {
      files: { [TOOL_FILE]: starterTool },
      ...(await ask(starter, { name: "Ada" })),
      typecheck: await typecheck(starter),
    }
    const handWired = handApp("by-hand")
    const byHand = {
      files: HAND_WIRED_TOOL,
      ...(await askByHand(handWired)),
      typecheck: await typecheck(handWired),
    }

    // The function's input renamed, and the schema left behind.
    const renamedByHand = renamed(HAND_WIRED_TOOL["src/tools/greet.ts"])
    const drifted = handApp("by-hand-drifted", { "src/tools/greet.ts": renamedByHand })
    const inline = handApp("by-hand-inline", { "src/tools/index.ts": INLINE_TOOL })
    const drift = {
      file: renamedByHand,
      typecheck: await typecheck(drifted),
      result: (await askByHand(drifted)).result,
      inlineTypecheck: await typecheck(inline),
    }

    const original = b4App("original", { "src/app/hello/index.ts": ENTRY, [TEST_FILE]: TOOL_TEST })
    const before = {
      ...(await ask(original, { name: "Ada" })),
      typecheck: await typecheck(original),
      tests: await runTests(original),
    }
    // A second folder: Node keeps the module it loaded from the first.
    const app = b4App("renamed", {
      "src/app/hello/index.ts": ENTRY,
      [TEST_FILE]: TOOL_TEST,
      [TOOL_FILE]: renamed(starterTool),
    })
    const after = await ask(app, { fullName: "Ada" })
    const staleTest = { ...(await typecheck(app)), tests: await runTests(app) }
    write(app, { [TEST_FILE]: renamed(TOOL_TEST) })
    const stalePrompt = {
      typecheck: await typecheck(app),
      check: await execute(app, process.execPath, [
        join(webModules, "@b4run/cli/bin/b4.js"),
        "check",
      ]),
      // What happens if the model does what the old prompt says.
      followed: await ask(app, { name: "Ada" }),
    }
    write(app, { "src/app/hello/run.test.ts": SCENARIO_TEST })
    const staleScenario = await typecheck(app)

    const commentedApp = b4App("commented", { [TOOL_FILE]: COMMENTED_TOOL })
    const commented = await ask(commentedApp, { name: "A" })
    const manifest = JSON.parse(
      readFileSync(join(commentedApp, ".b4/routes/hello/tools.json"), "utf8"),
    ) as { greet: ToolDefinition["function"] }

    return {
      asOneFile,
      byHand,
      drift,
      commented: {
        extracted: manifest.greet.parameters.properties,
        tools: commented.tools,
        result: commented.result,
        isError: commented.isError,
      },
      rename: {
        toolFile: TOOL_FILE,
        testFile: TEST_FILE,
        entry: ENTRY,
        test: TOOL_TEST,
        from: starterTool,
        to: renamed(starterTool),
        before,
        after,
        staleTest,
        stalePrompt,
        staleScenario,
      },
    }
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

export type Observed = Awaited<ReturnType<typeof observe>>
