import { createHash } from "node:crypto"
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { run } from "../src/index.ts"
import { readCliVersion } from "../src/lib/signals/cli-version.ts"

describe("b4 pack", () => {
  let root: string
  let project: string
  let output: string
  async function put(file: string, content: string) {
    const path = join(project, file)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, content)
  }

  async function pack(destination = output, target = "langsmith") {
    let stdout = ""
    let stderr = ""
    const code = await run(
      ["pack", "--target", target, "--output", destination, "--cwd", project, "--json"],
      {
        stdout: (s) => {
          stdout += s
        },
        stderr: (s) => {
          stderr += s
        },
      },
    )
    return { code, stdout, stderr }
  }

  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), "b4-pack-")))
    project = join(root, "project")
    output = join(root, "stage")
    const dependencies = {
      "@b4run/cli": "0.15.17",
      "@b4run/sdk": "0.15.17",
      "@b4run/langchain": "0.15.17",
      "@langchain/langgraph-sdk": "1.0.0",
    }
    const manifest = { name: "release", type: "module", dependencies }
    const packages = Object.fromEntries(
      Object.entries(dependencies).map(([name, version]) => [
        `node_modules/${name}`,
        {
          version,
          resolved: `https://registry.npmjs.org/${name}/-/${name.split("/").at(-1)}-${version}.tgz`,
          integrity: `sha512-${Buffer.alloc(64).toString("base64")}`,
        },
      ]),
    )
    await put("package.json", JSON.stringify(manifest))
    await put(
      "package-lock.json",
      JSON.stringify({ lockfileVersion: 3, packages: { "": manifest, ...packages } }),
    )
    await put("b4.config.ts", "export default {}")
    await put(
      "src/app/hello/index.ts",
      'import { agent } from "@b4run/sdk"; export default agent({model:"gpt-5.4-mini",systemPrompt:"Greet the user."})',
    )
    await put(
      "src/auth.ts",
      'import { defineAuth, reject } from "@b4run/sdk"; export default defineAuth({authenticate:()=>reject(401)})',
    )
    await put(
      "src/thread-access.ts",
      'import { ownedThreads } from "@b4run/sdk"; export default ownedThreads()',
    )
    await mkdir(join(project, "node_modules/@b4run"), { recursive: true })
    await symlink(
      resolve(import.meta.dirname, "../../sdk"),
      join(project, "node_modules/@b4run/sdk"),
      "dir",
    )
  })
  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it("reports all and only the staged files and repeats deterministically", async () => {
    await put(".env", "SECRET=excluded")
    await put("langgraph.json", '{"env":{"SECRET":"excluded"}}')
    const result = await pack()
    expect(result.code, result.stderr).toBe(0)
    const report = JSON.parse(result.stdout)
    expect(report).toMatchObject({
      schema: "b4-langsmith-pack-v2",
      target: "langsmith",
      nodeVersion: "24",
      auth: true,
      verification: "unverified",
    })
    expect(report.graphs).toEqual({ "/hello#agent": "./.b4/build/hello.ts:graph" })
    const config = JSON.parse(await readFile(join(output, "langgraph.json"), "utf8"))
    expect(config.graphs).toEqual({ hello: "./.b4/build/hello.ts:graph" })
    for (const hash of [report.treeSha256, report.recipeSha256, report.stageSha256])
      expect(hash).toMatch(/^[a-f0-9]{64}$/)
    expect(result.stdout).not.toContain(root)
    expect(report.files.map((f: { path: string }) => f.path)).toEqual([
      ".b4/build/auth.ts",
      ".b4/build/hello.ts",
      "b4.config.ts",
      "langgraph.json",
      "package-lock.json",
      "package.json",
      "src/app/hello/index.ts",
      "src/auth.ts",
      "src/thread-access.ts",
    ])
    for (const file of report.files) {
      const data = await readFile(join(output, file.path))
      expect(data.toString()).not.toContain("excluded")
      expect(file.sha256).toBe(createHash("sha256").update(data).digest("hex"))
      expect(file.size).toBe(data.length)
    }
    const second = await pack(join(root, "second"))
    expect(second.stdout, second.stderr).toEqual(result.stdout)
    expect((await readdir(root)).sort()).toEqual(["project", "second", "stage"])
  })

  it("includes the v2 profile in the recipe digest", async () => {
    const result = await pack()
    expect(result.code, result.stderr).toBe(0)
    const lock = await readFile(join(project, "package-lock.json"))
    const recipe = JSON.stringify({
      profile: "b4-langsmith-pack-v2",
      node: process.versions.node,
      cli: readCliVersion(),
      lock: createHash("sha256").update(lock).digest("hex"),
    })
    expect(JSON.parse(result.stdout).recipeSha256).toBe(
      createHash("sha256").update(recipe).digest("hex"),
    )
  })

  it("guards the destination and target before running project code", async () => {
    await put("b4.config.ts", 'throw new Error("ran-config")')
    await mkdir(output)
    await symlink(project, join(root, "alias"), "dir")
    for (const path of [output, join(project, "inside"), join(root, "alias/inside")]) {
      const result = await pack(path)
      expect(result.code).not.toBe(0)
      expect(result.stderr).toMatch(/PACK_OUTPUT/)
    }
    expect((await pack(join(root, "bad"), "vercel")).stderr).toMatch(/PACK_TARGET/)
  })

  it.each([
    ['export default {build:{targets:["node"]}}', "PACK_PROFILE"],
    ['export default {build:{targets:["langsmith","typo"]}}', "PACK_PROFILE"],
    ["export default []", "PACK_PROFILE"],
    ['export default {appDir:"../outside"}', "PACK_PROFILE"],
    ['throw new Error("PRIVATE_VALUE")', "PACK_CONFIG"],
    [
      'import {writeFileSync} from "node:fs"; writeFileSync(new URL("src/extra.txt", import.meta.url),"PRIVATE_VALUE"); export default {}',
      "PACK_STAGE",
    ],
    [
      'import {writeFileSync} from "node:fs"; writeFileSync(new URL("src/auth.ts", import.meta.url),"//PRIVATE_VALUE",{flag:"a"}); export default {}',
      "PACK_STAGE",
    ],
  ])("fails closed and cleans scratch space for %s", async (source, error) => {
    await put("b4.config.ts", source)
    const result = await pack()
    expect(result.code).not.toBe(0)
    expect(result.stdout).toBe("")
    expect(result.stderr).toContain(error)
    expect(result.stderr).not.toContain("PRIVATE_VALUE")
    expect((await readdir(root)).sort()).toEqual(["project"])
  })
})
