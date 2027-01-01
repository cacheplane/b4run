import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterEach, describe, expect, test } from "vitest"

import { run } from "../src/index.js"

const tempDirs: string[] = []

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { force: true, recursive: true })))
})

const VALID_ROUTE = `import type { RuntimeContext } from "@b4run/sdk"
export async function workflow(_input: unknown, _ctx: RuntimeContext) {
  return {}
}
`

async function createFixtureApp(files: Readonly<Record<string, string>>) {
  const appRoot = await mkdtemp(join(tmpdir(), "b4-cli-check-codes-"))
  tempDirs.push(appRoot)
  const appFiles = {
    "package.json": '{"type":"module"}\n',
    "b4.config.ts": "export default {};\n",
    "src/app/hello/index.ts": VALID_ROUTE,
    ...files,
  }
  await Promise.all(
    Object.entries(appFiles).map(async ([relativePath, source]) => {
      const filePath = join(appRoot, relativePath)
      await mkdir(dirname(filePath), { recursive: true })
      await writeFile(filePath, source)
    }),
  )
  return appRoot
}

async function invoke(argv: readonly string[]) {
  const stdout: string[] = []
  const stderr: string[] = []
  const exitCode = await run([...argv], {
    stderr: (message: string) => {
      stderr.push(message)
    },
    stdout: (message: string) => {
      stdout.push(message)
    },
  })
  return { exitCode, stderr: stderr.join(""), stdout: stdout.join("") }
}

describe("b4 check emits error codes", () => {
  test("a near-miss memory.distill.retry → [B4_E1009] with docs link", async () => {
    const appRoot = await createFixtureApp({
      "b4.config.ts": "export default { memory: { distill: { retry: { maxattempts: 5 } } } };\n",
    })
    const result = await invoke(["check", "--cwd", appRoot])
    expect(result.exitCode).toBe(1)
    expect(result.stderr).toContain("Unknown memory.distill.retry option(s): maxattempts")
    expect(result.stderr).toContain("[B4_E1009]")
    expect(result.stderr).toContain("https://b4.run/docs/configuration#memory")
  })

  test("a valid memory.distill.retry passes check", async () => {
    const appRoot = await createFixtureApp({
      "b4.config.ts": "export default { memory: { distill: { retry: { maxAttempts: 5 } } } };\n",
    })
    const result = await invoke(["check", "--cwd", appRoot])
    expect(result.stderr).toBe("")
    expect(result.exitCode).toBe(0)
  })

  test("a misspelled agentsMd.writable → [B4_E1010] with docs link", async () => {
    const appRoot = await createFixtureApp({
      "b4.config.ts": "export default { agentsMd: { writeable: false } };\n",
    })
    const result = await invoke(["check", "--cwd", appRoot])
    expect(result.exitCode).toBe(1)
    expect(result.stderr).toContain("Unknown agentsMd option(s): writeable")
    expect(result.stderr).toContain("[B4_E1010]")
    expect(result.stderr).toContain("https://b4.run/docs/configuration#agentsmd")
  })

  test("agentsMd: false → [B4_E1010]", async () => {
    const appRoot = await createFixtureApp({
      "b4.config.ts": "export default { agentsMd: false };\n",
    })
    const result = await invoke(["check", "--cwd", appRoot])
    expect(result.exitCode).toBe(1)
    expect(result.stderr).toContain("agentsMd must be an object")
    expect(result.stderr).toContain("[B4_E1010]")
  })

  test("a valid agentsMd passes check", async () => {
    const appRoot = await createFixtureApp({
      "b4.config.ts": "export default { agentsMd: { writable: false } };\n",
    })
    const result = await invoke(["check", "--cwd", appRoot])
    expect(result.stderr).toBe("")
    expect(result.exitCode).toBe(0)
  })

  const middleware = (after: string) => ({
    "src/middleware.ts": `export default { handle: () => ({ action: "continue" }), after: ${after} }\n`,
  })

  test("an unknown route in middleware after.routes → [B4_E1012] with docs link", async () => {
    const appRoot = await createFixtureApp(middleware(`{ routes: ["/helo"], run: () => {} }`))
    const result = await invoke(["check", "--cwd", appRoot])
    expect(result.exitCode).toBe(1)
    expect(result.stderr).toContain('after.routes names no registered route: "/helo"')
    expect(result.stderr).toContain("Registered routes: /hello")
    expect(result.stderr).toContain("[B4_E1012]")
    expect(result.stderr).toContain("https://b4.run/docs/middleware#choosing-the-routes")
  })

  test("a valid middleware after passes check in either form", async () => {
    for (const after of [`{ routes: ["/hello"], run: () => {} }`, "() => {}"]) {
      const result = await invoke(["check", "--cwd", await createFixtureApp(middleware(after))])
      expect(result.stderr).toBe("")
      expect(result.exitCode).toBe(0)
    }
  })

  test("middleware that can't load here is reported, and check still passes", async () => {
    const appRoot = await createFixtureApp({
      "src/middleware.ts": 'throw new Error("JWT_SECRET is not set")\n',
    })
    const result = await invoke(["check", "--cwd", appRoot])
    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain("middleware: not checked")
    expect(result.stdout).toContain("JWT_SECRET is not set")
  })

  test("invalid delegation policy → [B4_E1004] with docs link", async () => {
    const appRoot = await createFixtureApp({
      "src/app/hello/index.ts": `import { agent } from "@b4run/sdk"
export default agent({
  model: "gpt-5-mini",
  tools: { approve: ["task"] },
} as any)
`,
    })
    const result = await invoke(["check", "--cwd", appRoot])
    expect(result.exitCode).toBe(1)
    expect(result.stderr).toContain("Invalid delegation policy")
    expect(result.stderr).toContain("[B4_E1004]")
    expect(result.stderr).toContain("https://b4.run/docs/subagents#delegation-policy")
  })

  test("groups delegation diagnostics independently and reports each once", async () => {
    const appRoot = await createFixtureApp({
      "src/app/hello/index.ts": `import { agent } from "@b4run/sdk"
export default agent({
  model: "gpt-5-mini",
  tools: { allow: ["task", "missingTool"] },
} as any)
`,
      "src/app/other/index.ts": `import { agent } from "@b4run/sdk"
export default agent({
  model: "gpt-5-mini",
  tools: { approve: ["task"] },
} as any)
`,
    })

    const result = await invoke(["check", "--cwd", appRoot])

    expect(result.exitCode).toBe(1)
    expect(result.stderr.match(/Invalid delegation policy/g)).toHaveLength(1)
    expect(result.stderr.match(/\/hello: \[B4_E1004\] tools\.allow/g)).toHaveLength(1)
    expect(result.stderr.match(/\/other: \[B4_E1004\] tools\.approve/g)).toHaveLength(1)
    expect(result.stderr).not.toContain("Invalid tool scope")
    expect(result.stderr).not.toContain("B4_E1001")
  })

  test("unknown build target → [B4_E1003] with docs link", async () => {
    const appRoot = await createFixtureApp({
      "b4.config.ts": 'export default { build: { targets: ["nonsense"] } };\n',
    })
    const result = await invoke(["check", "--cwd", appRoot])
    expect(result.exitCode).toBe(1)
    expect(result.stderr).toContain("Invalid build config")
    expect(result.stderr).toContain("[B4_E1003]")
    expect(result.stderr).toContain("https://b4.run/docs/deployment")
  })

  test("invalid build.vercel composition → [B4_E1003] with docs link", async () => {
    const appRoot = await createFixtureApp({
      "b4.config.ts":
        'export default { build: { targets: ["vercel"], vercel: { static: { dir: 3 } } } };\n',
    })
    const result = await invoke(["check", "--cwd", appRoot])
    expect(result.exitCode).toBe(1)
    expect(result.stderr).toContain("Invalid build config")
    expect(result.stderr).toContain("[B4_E1003]")
    expect(result.stderr).toContain("https://b4.run/docs/deployment")
    expect(result.stderr).toContain("build.vercel.static.dir")
  })

  test("invalid sandbox config → [B4_E1002] with docs link", async () => {
    const appRoot = await createFixtureApp({
      "b4.config.ts": 'export default { sandbox: { provider: { name: "bad" } } };\n',
    })
    const result = await invoke(["check", "--cwd", appRoot])
    expect(result.exitCode).toBe(1)
    expect(result.stderr).toContain("Invalid sandbox config")
    expect(result.stderr).toContain("[B4_E1002]")
    expect(result.stderr).toContain("https://b4.run/docs/configuration#sandbox")
  })
})
