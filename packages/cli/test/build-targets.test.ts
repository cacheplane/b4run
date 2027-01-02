import { spawn } from "node:child_process"
import { once } from "node:events"
import { existsSync } from "node:fs"
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, describe, expect, test } from "vitest"

import { runBuildCommand } from "../src/commands/build.js"
import { runCheckCommand } from "../src/commands/check.js"

const tempDirs: string[] = []
const cliPackageRoot = join(dirname(fileURLToPath(import.meta.url)), "..")

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { force: true, recursive: true })))
})

async function createFixtureApp(files: Readonly<Record<string, string>>) {
  const appRoot = await mkdtemp(join(tmpdir(), "b4-cli-build-targets-"))
  tempDirs.push(appRoot)

  const appFiles = {
    // Every generated runtime import is declared, so selected targets emit no
    // runtime-dependency warning.
    "package.json": `${JSON.stringify({
      type: "module",
      dependencies: {
        "@b4run/cli": "workspace:*",
        "@b4run/postgres-storage": "workspace:*",
        "@neondatabase/serverless": "^1.1.0",
        hono: "^4.12.28",
      },
    })}\n`,
    "b4.config.ts": "export default {};\n",
    "src/app/(public)/hello/[tenant]/index.ts": `import { agent } from "@b4run/sdk"

export default agent({
  model: "gpt-5-mini",
  systemPrompt: "Answer tenant support questions.",
})
`,
    ...files,
  }

  await Promise.all(
    Object.entries(appFiles).map(async ([relativePath, source]) => {
      const filePath = join(appRoot, relativePath)
      await mkdir(dirname(filePath), { recursive: true })
      await writeFile(filePath, source)
    }),
  )

  await linkVercelFixtureDependencies(appRoot)

  return appRoot
}

async function linkVercelFixtureDependencies(appRoot: string): Promise<void> {
  const dependencies = {
    "@b4run/cli": cliPackageRoot,
    "@b4run/postgres-storage": join(cliPackageRoot, "..", "postgres-storage"),
    "@neondatabase/serverless": join(cliPackageRoot, "node_modules", "@neondatabase", "serverless"),
    hono: join(cliPackageRoot, "node_modules", "hono"),
  } as const

  await Promise.all(
    Object.entries(dependencies).map(async ([specifier, target]) => {
      const dependencyPath = join(appRoot, "node_modules", specifier)
      await mkdir(dirname(dependencyPath), { recursive: true })
      await symlink(target, dependencyPath, "junction")
    }),
  )
}

function runBuild(appRoot: string) {
  const stdout: string[] = []
  const stderr: string[] = []
  return runBuildCommand(
    { clean: true, cwd: appRoot },
    {
      stderr: (message) => stderr.push(message),
      stdout: (message) => stdout.push(message),
    },
  ).then(() => ({ stdout, stderr }))
}

describe("b4 build — targets", () => {
  test("default targets emit both the node bundle and the langsmith config", async () => {
    const appRoot = await createFixtureApp({})

    const { stderr } = await runBuild(appRoot)
    expect(stderr.join("")).toBe("")

    // node target: server.mjs
    const serverPath = join(appRoot, ".b4/build/server.mjs")
    expect(existsSync(serverPath)).toBe(true)
    const server = await readFile(serverPath, "utf8")
    expect(server).toContain("serveRuntime")
    expect(server).toContain('from "@b4run/cli"')

    // node target: Dockerfile (no user Dockerfile → emitted at app root)
    const dockerfilePath = join(appRoot, "Dockerfile")
    expect(existsSync(dockerfilePath)).toBe(true)
    const dockerfile = await readFile(dockerfilePath, "utf8")
    expect(dockerfile).toContain("EXPOSE 8000")
    expect(dockerfile).toContain("USER 1000:1000")
    expect(dockerfile).toContain("HEALTHCHECK")
    expect(dockerfile).toContain('CMD ["node", ".b4/build/server.mjs"]')

    // langsmith target: langgraph.json still emitted and parseable
    const langgraphPath = join(appRoot, ".b4/build/langgraph.json")
    expect(existsSync(langgraphPath)).toBe(true)
    const langgraph = JSON.parse(await readFile(langgraphPath, "utf8")) as {
      readonly graphs: Record<string, string>
    }
    expect(langgraph.graphs["/hello/[tenant]#agent"]).toBe("./.b4/build/hello-tenant.ts:graph")

    // Vercel output is opt-in, not an implicit third default deployment target.
    expect(existsSync(join(appRoot, ".vercel/output"))).toBe(false)
  })

  test("vercel target is opt-in and leaves the default targets unchanged", async () => {
    const appRoot = await createFixtureApp({
      "b4.config.ts": 'export default { build: { targets: ["vercel"] } };\n',
      "src/app/(public)/hello/[tenant]/index.ts":
        "export async function workflow() { return { ok: true } }\n",
    })

    const { stderr } = await runBuild(appRoot)

    expect(stderr.join("")).toBe("")
    expect(existsSync(join(appRoot, ".vercel/output/config.json"))).toBe(true)
    expect(existsSync(join(appRoot, ".vercel/output/functions/b4.func/index.mjs"))).toBe(true)
    expect(existsSync(join(appRoot, ".b4/build/server.mjs"))).toBe(false)
    expect(existsSync(join(appRoot, ".b4/build/langgraph.json"))).toBe(false)
  })

  test("vercel target combines with independently emitted node and LangSmith artifacts", async () => {
    const appRoot = await createFixtureApp({
      "b4.config.ts": 'export default { build: { targets: ["node", "langsmith", "vercel"] } };\n',
      "src/app/(public)/hello/[tenant]/index.ts":
        "export async function workflow() { return { ok: true } }\n",
    })

    const { stderr } = await runBuild(appRoot)

    expect(stderr.join("")).toBe("")
    expect(existsSync(join(appRoot, ".b4/build/server.mjs"))).toBe(true)
    expect(existsSync(join(appRoot, ".b4/build/langgraph.json"))).toBe(true)
    expect(existsSync(join(appRoot, ".vercel/output/config.json"))).toBe(true)
    expect(existsSync(join(appRoot, ".vercel/output/functions/b4.func/index.mjs"))).toBe(true)
  })

  test("langsmith-only target emits no node artifacts", async () => {
    const appRoot = await createFixtureApp({
      "b4.config.ts": 'export default { build: { targets: ["langsmith"] } };\n',
    })

    const { stderr } = await runBuild(appRoot)
    expect(stderr.join("")).toBe("")

    expect(existsSync(join(appRoot, ".b4/build/server.mjs"))).toBe(false)
    expect(existsSync(join(appRoot, "Dockerfile"))).toBe(false)
    expect(existsSync(join(appRoot, ".b4/build/Dockerfile"))).toBe(false)

    expect(existsSync(join(appRoot, ".b4/build/langgraph.json"))).toBe(true)
  })

  test("keeps non-agent LangSmith exports direct", async () => {
    const appRoot = await createFixtureApp({
      "src/app/workflow/index.ts": `export async function workflow() { return { ok: true } }\n`,
    })

    const { stderr } = await runBuild(appRoot)
    expect(stderr.join("")).toBe("")

    const entry = await readFile(join(appRoot, ".b4/build/workflow.ts"), "utf8")
    expect(entry).toContain('import { workflow } from "../../src/app/workflow/index.js"')
    expect(entry).toContain("export const graph = workflow")
    expect(entry).not.toContain("materializeResolvedRouteGraph")
  })

  test("emits policy-aware agent entries without build-machine paths", async () => {
    const appRoot = await createFixtureApp({})

    const { stderr } = await runBuild(appRoot)
    expect(stderr.join("")).toBe("")

    const entry = await readFile(join(appRoot, ".b4/build/hello-tenant.ts"), "utf8")
    expect(entry).toContain('import { materializeResolvedRouteGraph } from "@b4run/cli/runtime"')
    expect(entry).toContain('const appRoot = fileURLToPath(new URL("../..", import.meta.url))')
    expect(entry).toContain("fileURLToPath(new URL(")
    expect(entry).not.toContain(appRoot)
    expect(entry).not.toContain("materializeAgentGraph")
  })

  test("does not clobber a user Dockerfile — emits to build dir instead", async () => {
    const userDockerfile = "FROM scratch\n# user's own Dockerfile\n"
    const appRoot = await createFixtureApp({ Dockerfile: userDockerfile })

    const { stderr } = await runBuild(appRoot)

    // User's Dockerfile at app root is untouched (still no B4.run marker).
    const preserved = await readFile(join(appRoot, "Dockerfile"), "utf8")
    expect(preserved).toBe(userDockerfile)
    expect(preserved).not.toContain("Generated by b4 build")

    // Ours went to the build dir.
    const emittedPath = join(appRoot, ".b4/build/Dockerfile")
    expect(existsSync(emittedPath)).toBe(true)
    expect(await readFile(emittedPath, "utf8")).toContain("EXPOSE 8000")

    // A notice explains the preservation.
    expect(stderr.join("")).toContain("Preserved your existing")
  })

  test("B4.run-authored Dockerfile is overwritten in place across rebuilds, not duplicated", async () => {
    const appRoot = await createFixtureApp({})

    // First build writes the Dockerfile to the app root with the marker.
    await runBuild(appRoot)
    const appRootDockerfile = join(appRoot, "Dockerfile")
    expect(existsSync(appRootDockerfile)).toBe(true)
    expect(await readFile(appRootDockerfile, "utf8")).toContain("Generated by b4 build")

    // Second build: existing Dockerfile carries the marker → overwrite in place
    // at the app root, NOT a second copy in the build dir.
    await runBuild(appRoot)
    expect(existsSync(appRootDockerfile)).toBe(true)
    expect(await readFile(appRootDockerfile, "utf8")).toContain("Generated by b4 build")
    expect(existsSync(join(appRoot, ".b4/build/Dockerfile"))).toBe(false)
  })

  test("warns when @b4run/cli is not a runtime dependency", async () => {
    const appRoot = await createFixtureApp({
      "package.json": '{ "type": "module", "devDependencies": { "@b4run/cli": "workspace:*" } }\n',
    })

    const { stderr } = await runBuild(appRoot)
    expect(stderr.join("")).toContain("@b4run/cli at runtime")
  })

  test("does not warn when @b4run/cli is a runtime dependency", async () => {
    const appRoot = await createFixtureApp({
      "package.json": '{ "type": "module", "dependencies": { "@b4run/cli": "workspace:*" } }\n',
    })

    const { stderr } = await runBuild(appRoot)
    expect(stderr.join("")).not.toContain("@b4run/cli at runtime")
  })

  test("unknown target at build time throws a clear error", async () => {
    const appRoot = await createFixtureApp({
      "b4.config.ts": 'export default { build: { targets: ["bogus"] } };\n',
    })

    await expect(runBuild(appRoot)).rejects.toThrow(/Unknown build target "bogus"/)
  })

  test("validates the whole target list before emitting any artifacts", async () => {
    const appRoot = await createFixtureApp({
      "b4.config.ts": 'export default { build: { targets: ["node", "bogus"] } };\n',
    })

    await expect(runBuild(appRoot)).rejects.toThrow(/Unknown build target "bogus"/)

    // The valid "node" target must NOT have run before validation failed.
    expect(existsSync(join(appRoot, ".b4/build/server.mjs"))).toBe(false)
  })

  test("non-boolean vercel reconcileVercelJson fails the build before emitting anything", async () => {
    const appRoot = await createFixtureApp({
      "b4.config.ts":
        'export default { build: { targets: ["vercel"], vercel: { reconcileVercelJson: "false" } } };\n',
    })

    const error = await runBuild(appRoot).catch((caught: unknown) => caught)

    expect(error).toMatchObject({ code: "B4_E1003" })
    expect(String(error)).toMatch(/reconcileVercelJson.*boolean/s)
    expect(existsSync(join(appRoot, ".vercel"))).toBe(false)
    expect(existsSync(join(appRoot, "vercel.json"))).toBe(false)
  })

  test("empty targets list warns and emits nothing", async () => {
    const appRoot = await createFixtureApp({
      "b4.config.ts": "export default { build: { targets: [] } };\n",
    })

    const { stderr } = await runBuild(appRoot)
    expect(stderr.join("")).toContain("no build targets configured; nothing emitted")
    expect(existsSync(join(appRoot, ".b4/build/server.mjs"))).toBe(false)
  })
})

describe("b4 check — build targets", () => {
  test("unknown build target surfaces a validation error", async () => {
    const appRoot = await createFixtureApp({
      "b4.config.ts": 'export default { build: { targets: ["bogus"] } };\n',
    })

    const stdout: string[] = []
    await expect(
      runCheckCommand(
        { cwd: appRoot },
        { stderr: () => {}, stdout: (message) => stdout.push(message) },
      ),
    ).rejects.toThrow(/bogus/)
  })

  test("known build targets pass validation", async () => {
    const appRoot = await createFixtureApp({
      "b4.config.ts":
        'export default { build: { targets: ["node", "langsmith", "hono", "vercel"] } };\n',
    })

    const stdout: string[] = []
    await expect(
      runCheckCommand(
        { cwd: appRoot },
        { stderr: () => {}, stdout: (message) => stdout.push(message) },
      ),
    ).resolves.toBeUndefined()
  })

  test("vercel dependency notice names the vercel target", async () => {
    const appRoot = await createFixtureApp({
      "b4.config.ts": 'export default { build: { targets: ["vercel"] } };\n',
      "package.json": '{ "type": "module", "dependencies": { "@b4run/cli": "workspace:*" } }\n',
    })

    const stdout: string[] = []
    await expect(
      runCheckCommand(
        { cwd: appRoot },
        { stderr: () => {}, stdout: (message) => stdout.push(message) },
      ),
    ).resolves.toBeUndefined()

    const notice = stdout.join("")
    expect(notice).toContain('The "vercel" target')
    expect(notice).not.toContain('The "hono" target')
  })

  // Forward guard, not proof the opt-out works: `b4 check` never reconciled
  // `vercel.json` (only `b4 build` does), so this passes with the flag true,
  // false, or absent. It exists so that adding a check-time gate on the root
  // config without honoring the opt-out fails here.
  test("check accepts the opt-out and still neither requires nor creates vercel.json", async () => {
    const appRoot = await createFixtureApp({
      "b4.config.ts":
        'export default { build: { targets: ["vercel"], vercel: { reconcileVercelJson: false } } };\n',
    })

    expect(existsSync(join(appRoot, "vercel.json"))).toBe(false)
    await expect(
      runCheckCommand({ cwd: appRoot }, { stderr: () => {}, stdout: () => {} }),
    ).resolves.toBeUndefined()
    expect(existsSync(join(appRoot, "vercel.json"))).toBe(false)
  })

  test.for([
    [
      "a non-object build.vercel",
      '{ targets: ["vercel"], vercel: true }',
      /build\.vercel must be an object/,
    ],
    [
      "the flag misplaced directly on build",
      '{ targets: ["vercel"], reconcileVercelJson: false }',
      /belongs under build\.vercel/,
    ],
    [
      "a misspelled option key",
      '{ targets: ["vercel"], vercel: { reconcileVercelJSON: false } }',
      /Unknown build\.vercel option\(s\): reconcileVercelJSON/,
    ],
  ] as const)(
    "check rejects %s rather than silently reconciling",
    async ([, buildConfig, expected]) => {
      const appRoot = await createFixtureApp({
        "b4.config.ts": `export default { build: ${buildConfig} };\n`,
      })

      const error = await runCheckCommand(
        { cwd: appRoot },
        { stderr: () => {}, stdout: () => {} },
      ).catch((caught: unknown) => caught)

      expect(error).toMatchObject({ code: "B4_E1003" })
      expect(String(error)).toMatch(expected)
    },
  )

  test("build rejects a near-miss opt-out before writing vercel.json", async () => {
    // The emitter honors `false` only; without this gate the config below reads
    // as configured while the build writes a vercel.json into the repo.
    const appRoot = await createFixtureApp({
      "b4.config.ts":
        'export default { build: { targets: ["vercel"], vercel: { reconcileVercelJSON: false } } };\n',
    })

    const error = await runBuild(appRoot).catch((caught: unknown) => caught)

    expect(error).toMatchObject({ code: "B4_E1003" })
    expect(existsSync(join(appRoot, "vercel.json"))).toBe(false)
    expect(existsSync(join(appRoot, ".vercel"))).toBe(false)
  })

  test.for([
    [
      "a non-string outDir",
      '{ targets: ["vercel"], vercel: { outDir: 3 } }',
      /build\.vercel\.outDir must be a string/,
    ],
    [
      "a blank outDir that would resolve to the app root",
      '{ targets: ["vercel"], vercel: { outDir: "   " } }',
      /build\.vercel\.outDir must not be empty/,
    ],
    [
      "outDir misplaced directly on build",
      '{ targets: ["vercel"], outDir: "dist/vercel" }',
      /outDir belongs under build\.vercel/,
    ],
  ] as const)(
    "check rejects %s rather than publishing somewhere unintended",
    async ([, buildConfig, expected]) => {
      const appRoot = await createFixtureApp({
        "b4.config.ts": `export default { build: ${buildConfig} };\n`,
      })

      const error = await runCheckCommand(
        { cwd: appRoot },
        { stderr: () => {}, stdout: () => {} },
      ).catch((caught: unknown) => caught)

      expect(error).toMatchObject({ code: "B4_E1003" })
      expect(String(error)).toMatch(expected)
    },
  )

  test("build rejects an invalid outDir before writing any output", async () => {
    const appRoot = await createFixtureApp({
      "b4.config.ts":
        'export default { build: { targets: ["vercel"], vercel: { outDir: "" } } };\n',
    })

    const error = await runBuild(appRoot).catch((caught: unknown) => caught)

    expect(error).toMatchObject({ code: "B4_E1003" })
    expect(existsSync(join(appRoot, ".vercel"))).toBe(false)
    expect(existsSync(join(appRoot, "vercel.json"))).toBe(false)
  })

  test("outDir and reconcileVercelJson are honored together", async () => {
    const appRoot = await createFixtureApp({
      "b4.config.ts":
        'export default { build: { targets: ["vercel"], vercel: { outDir: "dist/vercel", reconcileVercelJson: false } } };\n',
      "src/app/(public)/hello/[tenant]/index.ts":
        "export async function workflow() { return { ok: true } }\n",
    })

    const { stderr } = await runBuild(appRoot)

    expect(stderr.join("")).toBe("")
    expect(existsSync(join(appRoot, "dist/vercel/config.json"))).toBe(true)
    expect(existsSync(join(appRoot, "dist/vercel/functions/b4.func/index.mjs"))).toBe(true)
    expect(existsSync(join(appRoot, ".vercel/output"))).toBe(false)
    expect(existsSync(join(appRoot, "vercel.json"))).toBe(false)
  })

  test("non-boolean vercel reconcileVercelJson fails check as an invalid build config", async () => {
    const appRoot = await createFixtureApp({
      "b4.config.ts":
        'export default { build: { targets: ["vercel"], vercel: { reconcileVercelJson: "no" } } };\n',
    })

    const error = await runCheckCommand(
      { cwd: appRoot },
      { stderr: () => {}, stdout: () => {} },
    ).catch((caught: unknown) => caught)

    expect(error).toMatchObject({ code: "B4_E1003" })
    expect(String(error)).toMatch(/Invalid build config.*reconcileVercelJson.*boolean/is)
  })

  test("vercel reconcileVercelJson shape is validated even when vercel is not a target", async () => {
    const appRoot = await createFixtureApp({
      "b4.config.ts":
        'export default { build: { targets: ["node"], vercel: { reconcileVercelJson: "no" } } };\n',
    })

    const error = await runCheckCommand(
      { cwd: appRoot },
      { stderr: () => {}, stdout: () => {} },
    ).catch((caught: unknown) => caught)

    expect(error).toMatchObject({ code: "B4_E1003" })
  })

  test("vercel target mirrors edge capability validation", async () => {
    const appRoot = await createFixtureApp({
      "b4.config.ts": `export default {
  build: { targets: ["vercel"] },
  sandbox: { provider: { name: "docker" } },
}
`,
    })

    const error = await runCheckCommand(
      { cwd: appRoot },
      { stderr: () => {}, stdout: () => {} },
    ).catch((caught: unknown) => caught)

    expect(error).toMatchObject({ code: "B4_E1005" })
    expect(String(error)).toMatch(/"vercel".*sandbox.*`sandbox`/is)
  })
})

describe("b4 build — middleware after.routes", () => {
  const app = (target: string, middleware: string) =>
    createFixtureApp({
      "b4.config.ts": `export default { build: { targets: [${JSON.stringify(target)}] } };\n`,
      "src/app/(public)/hello/[tenant]/index.ts":
        "export async function workflow() { return { ok: true } }\n",
      "src/middleware.ts": middleware,
    })
  const after = (routes: string) =>
    `export default { handle: () => ({ action: "continue" }), after: { routes: ${routes}, run() {} } }\n`
  const targets = ["node", "langsmith", "hono", "vercel"]

  test.each(targets)(
    "%s: a misspelled route fails the build before it writes anything",
    {
      timeout: 60_000,
    },
    async (target) => {
      const appRoot = await app(target, after('["/helo/[tenant]"]'))
      await expect(runBuild(appRoot)).rejects.toMatchObject({
        code: "B4_E1012",
        message: expect.stringContaining("Registered routes: /hello/[tenant]"),
      })
      expect(existsSync(join(appRoot, ".b4"))).toBe(false)
      expect(existsSync(join(appRoot, ".vercel"))).toBe(false)
    },
  )

  test.each(targets)("%s: a list that matches builds", { timeout: 60_000 }, async (target) => {
    const { stderr } = await runBuild(await app(target, after('["/hello/[tenant]"]')))
    expect(stderr.join("")).not.toContain("not checked")
  })

  // The build never needed to import the middleware, and a secret it reads may
  // only exist where the app runs.
  test.each(targets)(
    "%s: middleware that needs a runtime secret still builds",
    {
      timeout: 60_000,
    },
    async (target) => {
      const { stdout, stderr } = await runBuild(
        await app(target, 'throw new Error("JWT_SECRET is not set")\n'),
      )
      expect(stdout.join("")).toContain("Build complete")
      expect(stderr.join("")).toContain("middleware after.routes was not checked")
      expect(stderr.join("")).toContain("JWT_SECRET is not set")
    },
  )

  // Vercel bundles the file, so its bundler reports the error instead.
  test.each(["node", "langsmith", "hono"])(
    "%s: middleware that doesn't parse still builds, and says so",
    {
      timeout: 60_000,
    },
    async (target) => {
      const { stdout, stderr } = await runBuild(await app(target, "export default {\n"))
      expect(stdout.join("")).toContain("Build complete")
      expect(stderr.join("")).toContain("middleware after.routes was not checked")
      expect(stderr.join("")).toContain("src/middleware.ts:2:0: ERROR")
    },
  )

  test("node: a built server refuses a list that no longer matches", {
    timeout: 60_000,
  }, async () => {
    const appRoot = await app("node", after('["/hello/[tenant]"]'))
    await runBuild(appRoot)
    // modules.mjs imports the middleware source, so the app can drift from its build.
    await writeFile(join(appRoot, "src/middleware.ts"), after('["/helo"]'))
    const server = spawn(process.execPath, [join(appRoot, ".b4/build/server.mjs")], {
      cwd: appRoot,
      env: { ...process.env, HOST: "127.0.0.1", PORT: "0" },
      stdio: ["ignore", "ignore", "pipe"],
      timeout: 50_000,
    })
    let output = ""
    server.stderr.on("data", (chunk) => {
      output += String(chunk)
    })
    const [code] = (await once(server, "close")) as [number | null]
    expect(output).toContain("B4_E1012")
    expect(output).toContain('after.routes names no registered route: "/helo"')
    expect(code).toBe(1)
  })
})
