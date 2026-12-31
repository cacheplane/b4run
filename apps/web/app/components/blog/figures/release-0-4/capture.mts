/*
 * Records what the 0.4 post's figures show, from the current published starter.
 *
 *   pnpm --dir apps/web exec tsx app/components/blog/figures/release-0-4/capture.mts
 *
 * Scaffolds the basic starter in a temporary folder with the pinned
 * create-b4-app, installs its dependencies from npm, and adds the post's second
 * test. Then, for the app as generated and for each change in Figure 2, it runs
 * both tests with Vitest and records one scripted turn. No provider is called.
 */
import { execFileSync, spawnSync } from "node:child_process"
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { observe } from "./observe"

const VERSION = "0.15.19"
const PACKAGES = ["@b4run/cli", "@b4run/langchain", "@b4run/sdk", "@b4run/testing"]
const CAPTURE = fileURLToPath(new URL("./capture.json", import.meta.url))
const REPO_ROOT = fileURLToPath(new URL("../../../../../../../", import.meta.url))

/** The test the post adds under the starter's own. */
const TOOL_TEST = `it("greets with the tool", async () => {
  h.reset()
  const run = await h.run({
    input: "Greet Ada",
    fixtures: script()
      .user("Greet Ada")
      .callsTool("greet", { name: "Ada" })
      .replies("I said hello to Ada."),
  })
  expectToolCalled(run, "greet").withArgs({ name: "Ada" })
  expect(run.toolResults[0]?.content).toContain("Hello, Ada!")
}, 60_000)
`

/** One edit to the generated app each. */
const CHANGES = {
  none: undefined,
  tool: {
    file: "src/app/hello/tools/greet.ts",
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the tool's source, as text.
    from: "`Hello, ${input.name}!`",
    to: "`Hello, {input.name}!`",
  },
  prompt: {
    file: "src/app/hello/index.ts",
    from: "Use greet to greet people by name.",
    to: "Keep every answer short.",
  },
  model: {
    file: "src/app/hello/index.ts",
    from: "gpt-5.4-mini",
    to: "gpt-5.5",
  },
} as const

/** Replaces `from`, which has to be there exactly once. */
function edit(file: string, from: string, to: string) {
  const [before, after, ...more] = readFileSync(file, "utf8").split(from)
  if (before === undefined || after === undefined || more.length > 0)
    throw new Error(`${file} does not have ${from} once`)
  writeFileSync(file, before + to + after)
}

// The recorded run must not be able to reach a provider.
delete process.env.OPENAI_API_KEY
delete process.env.OPENAI_BASE_URL

const folder = mkdtempSync(join(tmpdir(), "b4-blog-capture-"))
try {
  execFileSync("npx", ["--yes", `create-b4-app@${VERSION}`, "starter", "--template", "basic"], {
    cwd: folder,
    stdio: "inherit",
  })
  const starter = join(folder, "starter")
  const starterTest = readFileSync(join(starter, "test/agent.test.ts"), "utf8")
  // Installed above the apps, so every copy of the starter resolves the same packages.
  cpSync(join(starter, "package.json"), join(folder, "package.json"))
  execFileSync("npm", ["install", "--ignore-scripts", "--no-audit", "--no-fund"], {
    cwd: folder,
    stdio: "inherit",
  })
  const { resolve } = createRequire(join(folder, "package.json"))
  const testing = await import(pathToFileURL(resolve("@b4run/testing")).href)
  const packages = Object.fromEntries(
    PACKAGES.map((name) => {
      const manifest = readFileSync(join(folder, "node_modules", name, "package.json"), "utf8")
      const { version } = JSON.parse(manifest) as { version: string }
      if (version !== VERSION) throw new Error(`Installed ${name}@${version}, not ${VERSION}`)
      return [name, version]
    }),
  )

  const appWith = (id: string, change?: { file: string; from: string; to: string }) => {
    const app = join(folder, "apps", id)
    mkdirSync(join(folder, "apps"), { recursive: true })
    cpSync(starter, app, { recursive: true })
    const test = join(app, "test/agent.test.ts")
    edit(test, "import { afterAll, it }", "import { afterAll, expect, it }")
    edit(test, "expectFinalMessage, script }", "expectFinalMessage, expectToolCalled, script }")
    writeFileSync(test, `${readFileSync(test, "utf8")}\n${TOOL_TEST}`)
    if (change) edit(join(app, change.file), change.from, change.to)
    return app
  }

  /** Both tests' own results, from Vitest. */
  const testsIn = (app: string) => {
    const report = join(app, "vitest.json")
    // Exits with an error when a test fails, which some of these should.
    spawnSync(
      join(folder, "node_modules/.bin/vitest"),
      ["run", "--reporter=json", `--outputFile=${report}`],
      { cwd: app, stdio: "inherit" },
    )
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

  const runs: Record<string, unknown> = {}
  for (const [id, change] of Object.entries(CHANGES)) {
    const app = appWith(id, change)
    const tests = testsIn(app)
    if (tests.length !== 2) throw new Error(`${id}: expected 2 tests, ran ${tests.length}`)
    runs[id] = { ...(change ? { change } : {}), tests, observed: await observe(testing, app) }
  }
  // The post's code type-checks in the generated app, and so does the broken tool.
  for (const id of ["none", "tool"]) {
    execFileSync(join(folder, "node_modules/.bin/tsc"), ["--noEmit"], {
      cwd: join(folder, "apps", id),
      stdio: "inherit",
    })
  }

  writeFileSync(CAPTURE, JSON.stringify({ packages, starterTest, toolTest: TOOL_TEST, runs }))
  execFileSync(
    "pnpm",
    [
      "exec",
      "biome",
      "format",
      "--write",
      "--config-path",
      "packages/config-biome/biome.json",
      CAPTURE,
    ],
    { cwd: REPO_ROOT, stdio: "inherit" },
  )
} finally {
  rmSync(folder, { recursive: true, force: true })
}
