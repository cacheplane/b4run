import * as fs from "node:fs/promises"
import {
  chmod,
  link,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  truncate,
  writeFile,
} from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { captureProject } from "../src/lib/pack/project-capture.ts"
import { treeDigest } from "../src/lib/pack/project-tree.ts"

vi.mock("node:fs/promises", async (original) => ({ ...(await original<typeof fs>()) }))

const route = "src/app/(docs)/[topic]/index.ts"
const manifest = { name: "demo", type: "module", dependencies: { demo: "^1.0.0" } }
const dependency = {
  version: "1.0.0",
  resolved: "https://registry.npmjs.org/demo/-/demo-1.0.0.tgz",
  integrity: `sha512-${Buffer.alloc(64).toString("base64")}`,
}
const lock = { lockfileVersion: 3, packages: { "": manifest, "node_modules/demo": dependency } }

describe("captureProject", () => {
  let scratch: string
  let source: string
  let stage: string

  async function put(path: string, content: string) {
    await mkdir(dirname(join(source, path)), { recursive: true })
    await writeFile(join(source, path), content)
  }

  beforeEach(async () => {
    scratch = await mkdtemp(join(tmpdir(), "b4-project-"))
    source = join(scratch, "source")
    stage = join(scratch, "stage")
    await mkdir(stage, { mode: 0o700 })
    await put("package.json", JSON.stringify(manifest))
    await put("package-lock.json", JSON.stringify(lock))
    await put("b4.config.ts", 'throw new Error("config must not execute")')
    await put(route, 'throw new Error("route must not execute")')
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await rm(scratch, { recursive: true, force: true })
  })

  it("copies reviewed inputs inertly and excludes local state, secrets and dependencies", async () => {
    for (const path of [
      ".env",
      ".env.sample",
      ".npmrc",
      ".gitignore",
      ".dockerignore",
      ".git/config",
      "langgraph.json",
      ".b4/build/server.mjs",
      "workspace/AGENTS.md",
      "node_modules/a/index.ts",
      "src/workspace/log.txt",
      "src/node_modules/mod/index.ts",
      "src/.env.json",
      "src/.cache/entry.js",
      "src/state.sqlite",
      "src/debug.log",
      "src/private.pem",
      "src/credentials.json",
      "Dockerfile",
    ])
      await put(path, "exclude me")
    await put("AGENTS.md", "project instructions")
    await put("test/agent.test.ts", "export {}")
    await chmod(join(source, route), 0o755)
    const { files, treeSha256 } = await captureProject(source, stage)
    expect(files.map((entry) => entry.path)).toEqual([
      "AGENTS.md",
      "b4.config.ts",
      "package-lock.json",
      "package.json",
      route,
      "test/agent.test.ts",
    ])
    expect(treeSha256).toEqual(treeDigest(files))
    expect(await readFile(join(stage, route))).toEqual(await readFile(join(source, route)))
    expect((await stat(join(stage, route))).mode & 0o100).not.toBe(0)
    expect(await readdir(join(stage, "src"))).toEqual(["app"])
  })

  it.each(["src/app/build/index.ts", "src/app/hello/tools/log.ts", "src/tools/cache.ts"])(
    "refuses a silently excluded route or tool at %s",
    async (path) => {
      await put(path, "export default {}")
      await expect(captureProject(source, stage)).rejects.toThrow(/reserved/i)
    },
  )

  it("refuses links including linked source directories", async () => {
    await symlink(join(source, route), join(source, "src/leak.ts"))
    await expect(captureProject(source, stage)).rejects.toThrow(/link/i)
    await rm(join(source, "src/leak.ts"))
    await symlink(source, join(source, "src/dir"))
    await expect(captureProject(source, stage)).rejects.toThrow(/link/i)
    expect(await readdir(stage)).toEqual([])
  })

  it.each(["middleware.ts", "thread-access.js", "src/app/child/package.json"])(
    "refuses to silently drop policy or nested package %s",
    async (path) => {
      await put(path, "export default {}")
      await expect(captureProject(source, stage)).rejects.toThrow(path)
      expect(await readdir(stage)).toEqual([])
    },
  )

  it("refuses a staging directory swapped while reading the project", async () => {
    const originalOpen = fs.open
    const replacement = join(scratch, "replacement")
    await mkdir(replacement)
    vi.spyOn(fs, "open").mockImplementationOnce(async (...args) => {
      await fs.rmdir(stage)
      await symlink(replacement, stage)
      return originalOpen(...args)
    })
    await expect(captureProject(source, stage)).rejects.toThrow(/stage|staging/i)
    expect(await readdir(replacement)).toEqual([])
  })

  it("refuses hard links and oversized files", async () => {
    await link(join(source, route), join(scratch, "alias"))
    await expect(captureProject(source, stage)).rejects.toThrow(/link/i)
    await rm(join(scratch, "alias"))
    await truncate(join(source, route), 16 * 1024 * 1024 + 1)
    await expect(captureProject(source, stage)).rejects.toThrow(/limit/i)
  })

  it.each(["link", "change", "new file"])("rejects a %s during capture", async (change) => {
    const originalOpen = fs.open
    vi.spyOn(fs, "open").mockImplementationOnce(async (...args) => {
      const handle = await originalOpen(...args)
      if (change === "link") {
        await rm(args[0])
        await symlink(join(scratch, "elsewhere"), args[0])
      } else if (change === "change") await writeFile(args[0], "modified")
      else await put("src/late.ts", "export {}")
      return handle
    })
    await expect(captureProject(source, stage)).rejects.toThrow(/changed|link|inventory/i)
    expect(await readdir(stage)).toEqual([])
  })

  it("refuses nested or populated staging destinations without overwriting anything", async () => {
    await mkdir(join(source, "nested"))
    await expect(captureProject(source, join(source, "nested"))).rejects.toThrow()
    await writeFile(join(stage, "package.json"), "previous")
    await expect(captureProject(source, stage)).rejects.toThrow()
    expect(await readFile(join(stage, "package.json"), "utf8")).toBe("previous")
  })

  it.each([
    { scripts: { postinstall: "echo secret" } },
    { scripts: { prepare: "echo secret" } },
    { workspaces: [".."] },
    { packageManager: "pnpm@9.0.0" },
    { dependencies: { demo: "file:../demo" } },
    { dependencies: { demo: "https://example.com/pkg.tgz" } },
    { dependencies: { demo: "^2.0.0" } },
  ])("refuses unsafe or unlocked project declarations %j", async (change) => {
    await put("package.json", JSON.stringify({ ...manifest, ...change }))
    await expect(captureProject(source, stage)).rejects.toThrow(/package/)
    expect(await readdir(stage)).toEqual([])
  })

  it.each([
    { resolved: "file:../demo" },
    { link: true },
    { resolved: "https://registry.npmjs.org@untrusted.example/pkg" },
    { resolved: "https://user:password@registry.npmjs.org/pkg" },
    { integrity: "invalid" },
    { name: "other", resolved: "https://registry.npmjs.org/other/-/other-1.0.0.tgz" },
    { dependencies: { other: "link:../outside" } },
    { dependencies: { missing: "1.0.0" } },
  ])("checks transitive lock records %j", async (change) => {
    await put(
      "package-lock.json",
      JSON.stringify({
        ...lock,
        packages: {
          ...lock.packages,
          "node_modules/demo": { ...dependency, ...change },
        },
      }),
    )
    await expect(captureProject(source, stage)).rejects.toThrow(/package-lock/)
  })

  it("accepts a standalone versioned npm project, locked aliases, and dev scripts", async () => {
    const root = { ...manifest, version: "1.0.0", dependencies: { demo: "npm:other@1.0.0" } }
    await put(
      "package.json",
      JSON.stringify({
        ...root,
        packageManager: "npm@11.0.0",
        scripts: { build: "tsc", test: "vitest" },
      }),
    )
    await put(
      "package-lock.json",
      JSON.stringify({
        ...lock,
        packages: {
          "": root,
          "node_modules/demo": {
            ...dependency,
            name: "other",
            resolved: "https://registry.npmjs.org/other/-/other-1.0.0.tgz",
          },
        },
      }),
    )
    await expect(captureProject(source, stage)).resolves.toHaveProperty("treeSha256")
  })

  it("rejects missing direct dependency records or a second lockfile", async () => {
    await put(
      "package-lock.json",
      JSON.stringify({ lockfileVersion: 3, packages: { "": manifest } }),
    )
    await expect(captureProject(source, stage)).rejects.toThrow(/package-lock/)
    await put("package-lock.json", JSON.stringify(lock))
    await put("pnpm-lock.yaml", "lockfileVersion: 9")
    await expect(captureProject(source, stage)).rejects.toThrow(/lock/i)
  })

  it("blocks recognizable credential material before writing and does not echo it", async () => {
    const secret = "-----BEGIN PRIVATE KEY-----\nSENSITIVE"
    await put("src/data.txt", secret)
    await expect(captureProject(source, stage)).rejects.toThrow(
      /^((?!SENSITIVE).)*src\/data\.txt.*$/,
    )
    expect(await readdir(stage)).toEqual([])
  })
})
