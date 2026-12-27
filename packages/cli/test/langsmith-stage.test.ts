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
import { discoverRoutes } from "@b4run/core/node"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { emitLangSmithStage, StagePolicyError } from "../src/lib/pack/langsmith-stage.ts"

const agent =
  'import { agent } from "@b4run/sdk"\nexport default agent({ model: "gpt-5.4-mini", systemPrompt: "Greet the user." })'
const owned = 'import { ownedThreads } from "@b4run/sdk"\n'
const dependencies = {
  "@b4run/sdk": "0.15.17",
  "@b4run/cli": "0.15.17",
  "@b4run/langchain": "0.15.17",
  "@langchain/langgraph-sdk": "1.0.0",
}

describe("LangSmith package stage", () => {
  let scratch: string
  let root: string
  async function put(path: string, content: string) {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), content)
  }

  async function emit() {
    return emitLangSmithStage(root, await discoverRoutes({ appRoot: root }))
  }

  beforeEach(async () => {
    scratch = await realpath(await mkdtemp(join(tmpdir(), "b4-langsmith-stage-")))
    root = join(scratch, "stage")
    await put("b4.config.ts", "export default {}")
    await put("package.json", JSON.stringify({ type: "module", dependencies }))
    await put("src/app/hello/index.ts", agent)
    await put(
      "src/auth.ts",
      'import { defineAuth, reject } from "@b4run/sdk"\nexport default defineAuth({ authenticate: () => reject(401) })',
    )
    await put("src/thread-access.ts", `${owned}export default ownedThreads()`)
    await mkdir(join(scratch, "node_modules", "@b4run"), { recursive: true })
    await symlink(
      resolve(import.meta.dirname, "../../sdk"),
      join(scratch, "node_modules", "@b4run", "sdk"),
      "dir",
    )
  })

  afterEach(async () => {
    await rm(scratch, { recursive: true, force: true })
  })

  it.each(["src/tools", "src/app/hello/tools"])(
    "refuses a broken runtime dependency in %s",
    async (dir) => {
      await put(
        `${dir}/broken.ts`,
        'import "missing-runtime-module"; export default async () => "ok"',
      )
      await expect(emit()).rejects.toThrow(/tool/i)
    },
  )

  it("emits a root config and only the referenced entries in .b4/build", async () => {
    await put("src/app/(users)/account/info/index.ts", agent)
    const graphs = {
      "/hello#agent": "./.b4/build/hello.ts:graph",
      "/account/info#agent": "./.b4/build/account-info.ts:graph",
    }
    expect(await emit()).toEqual({ graphs, auth: true })
    expect(JSON.parse(await readFile(join(root, "langgraph.json"), "utf8"))).toEqual({
      graphs: {
        hello: "./.b4/build/hello.ts:graph",
        account_sinfo: "./.b4/build/account-info.ts:graph",
      },
      dependencies: ["."],
      node_version: "24",
      auth: { path: "./.b4/build/auth.ts:auth", disable_studio_auth: true },
    })
    const build = join(root, ".b4", "build")
    expect((await readdir(build)).sort()).toEqual(["account-info.ts", "auth.ts", "hello.ts"])
    expect(await readFile(join(build, "account-info.ts"), "utf8")).toContain(
      "../../src/app/(users)/account/info/index.js",
    )
    expect(await readFile(join(build, "auth.ts"), "utf8")).toContain(
      'import threadAccess from "../../src/thread-access.js"',
    )
  })

  it("keeps hosted graph keys distinct for the root, nested paths and literal escapes", async () => {
    for (const route of ["", "A/b", "A_sb", "A__/b_2/c-d", "constructor"]) {
      await put(join("src/app", route, "index.ts"), agent)
    }
    const { graphs } = await emit()
    expect(graphs).toEqual({
      "/#agent": "./.b4/build/index.ts:graph",
      "/A/b#agent": "./.b4/build/A-b.ts:graph",
      "/A_sb#agent": "./.b4/build/A_sb.ts:graph",
      "/A__/b_2/c-d#agent": "./.b4/build/A__-b_2-c-d.ts:graph",
      "/constructor#agent": "./.b4/build/constructor.ts:graph",
      "/hello#agent": "./.b4/build/hello.ts:graph",
    })
    const config = JSON.parse(await readFile(join(root, "langgraph.json"), "utf8"))
    expect(config.graphs).toEqual({
      _r: graphs["/#agent"],
      A_sb: graphs["/A/b#agent"],
      A_usb: graphs["/A_sb#agent"],
      "A_u_u_sb_u2_sc-d": graphs["/A__/b_2/c-d#agent"],
      constructor: graphs["/constructor#agent"],
      hello: graphs["/hello#agent"],
    })
  })

  it("keeps inferred tool parameters at the paths used by the runtime", async () => {
    await put("src/app/index.ts", agent)
    await put(
      "src/tools/greet.ts",
      [
        "/** Greet someone by name. */",
        "export default async (input: { readonly name: string }) => ({ message: input.name })",
      ].join("\n"),
    )
    const paths = [".b4/routes/hello/tools.json", ".b4/routes/index/tools.json"]
    const report = await emit()
    expect(report.toolSchemas).toEqual(paths)
    for (const path of paths) {
      expect(JSON.parse(await readFile(join(root, path), "utf8"))).toMatchObject({
        greet: {
          description: "Greet someone by name.",
          parameters: {
            type: "object",
            properties: { name: { type: "string" } },
            required: ["name"],
          },
        },
      })
    }
    expect((await readdir(join(root, ".b4"))).sort()).toEqual(["build", "routes"])
  }, 60_000)

  it.each([["auth"], ["[AUTH]"], ["a-b", "a/b"], ["B-c", "b/c"], ["[hello]"], ["", "index"]])(
    "rejects colliding entries before writing any artifact (%s)",
    async (...routes) => {
      for (const route of routes) await put(join("src/app", route, "index.ts"), agent)
      await expect(emit()).rejects.toThrow(/colli/i)
      expect(await readdir(root)).not.toContain(".b4")
    },
  )

  it.each(["src/auth.ts", "src/thread-access.ts"])("requires %s", async (file) => {
    await rm(join(root, file))
    await expect(emit()).rejects.toThrow(file)
    expect(await readdir(root)).not.toContain(".b4")
  })

  it("keeps private app details out of policy errors", async () => {
    await put(
      "src/app/hello/index.ts",
      agent.replace("export default agent(", "export default {...agent(") +
        ', "PRIVATE_FIELD": true }',
    )
    const result = emit()
    await expect(result).rejects.toBeInstanceOf(StagePolicyError)
    await expect(result).rejects.toThrow(/unsupported/i)
    await expect(result).rejects.not.toThrow(/PRIVATE_FIELD/)
  })

  it.each([
    ["src/auth.ts", "export default {}", /defineAuth/],
    ["src/auth.js", "export default {}", /shadow/i],
    ["src/thread-access.js", "export default {}", /shadow/i],
    ["src/app/hello/index.js", "export default {}", /shadow/i],
    ["src/app/hello/INDEX.JS", "export default {}", /shadow/i],
    ["src/thread-access.ts", "export default {}", /ownedThreads/],
    ["src/thread-access.ts", `${owned}export const threadAccess = ownedThreads()`, /ownedThreads/],
    [
      "src/thread-access.ts",
      `${owned}export default ownedThreads({ adminsRead: () => true })`,
      /adminsRead/,
    ],
    ["src/middleware.ts", "export default {}", /middleware/],
    ["src/app/hello/memory.ts", "export default {}", /memory/],
    ["src/app/hello/memory.md", "Remember the last run", /memory/],
    ["src/app/hello/plan.md", "Plan the work", /plan/i],
    ["src/app/hello/state.ts", "export default {}", /state/i],
    ["src/app/hello/skills/look/SKILL.md", "Look", /skills/i],
    ["src/app/hello/subagents/other/index.ts", agent, /subagents/i],
    ["src/app/hello/index.ts", "export const graph = () => null", /agent/],
    ["src/app/hello/index.ts", "export const agent = {}", /agent/],
    [
      "src/app/hello/index.ts",
      agent.replace("model:", 'tools: { approve: ["greet"] }, model:'),
      /tools/,
    ],
    ["src/app/hello/index.ts", agent.replace("model:", "subagents: {}, model:"), /subagents/],
    ["src/app/[slug]/index.ts", agent, /static/],
  ] as const)("blocks unsupported or missing policy in %s", async (file, content, reason) => {
    await put(file, content)
    await expect(emit()).rejects.toThrow(reason)
    expect(await readdir(root)).not.toContain(".b4")
  })

  it.each(Object.keys(dependencies))(
    "requires %s at runtime, even when installed locally",
    async (name) => {
      await put(
        "package.json",
        JSON.stringify({
          type: "module",
          dependencies: { ...dependencies, [name]: undefined },
          devDependencies: dependencies,
        }),
      )
      await expect(emit()).rejects.toThrow(name)
      expect(await readdir(root)).not.toContain(".b4")
    },
  )

  it.each([
    "langgraph.json",
    ".dockerignore",
    ".gitignore",
    ".env",
    "custom-config.js",
    "node_modules/mod/index.js",
  ])("refuses inherited %s", async (file) => {
    await put(file, "do not overwrite")
    await expect(emit()).rejects.toThrow()
    expect(await readFile(join(root, file), "utf8")).toBe("do not overwrite")
    expect(await readdir(root)).not.toContain(".b4")
  })
})
