import { existsSync } from "node:fs"
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { seedB4Config } from "@b4run/core"
import { THREAD_ACCESS_METADATA_KEY } from "@b4run/sdk"
import { openWorkspaceInstallation, openWorkspaceInstallationReader } from "@b4run/sqlite-storage"
import { inspectWorkspace } from "@b4run/workspace"
import { afterEach, expect, it } from "vitest"
import { createAimock } from "../../testing/dist/aimock-runner.js"
import { script } from "../../testing/dist/fixture-builder.js"
import { runBuildCommand } from "../src/commands/build.ts"
import {
  createRuntimeFetchHandler,
  type RuntimeFetchHandler,
} from "../src/lib/dev/runtime-fetch-handler.ts"
import { withManagedWorkspaceReader } from "../src/lib/runtime/managed-workspace-reader.ts"
import { loadStaticModules } from "../src/lib/runtime/static-modules.ts"
import { managedProviderFixture } from "./support/managed-provider.ts"

const roots: string[] = []
const handlers: RuntimeFetchHandler[] = []
afterEach(async () => {
  for (const handler of handlers.splice(0)) await handler.close()
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})
async function fixture() {
  const appRoot = await mkdtemp(join(tmpdir(), "b4-managed-runtime-"))
  roots.push(appRoot)
  const files = {
    "package.json": '{"type":"module"}',
    "b4.config.ts": "export default {}",
    "workspace/.keep": "",
    "source/main.txt": "initial",
    "src/app/inspect/index.ts": "export const workflow=async (input,ctx)=>ctx.tools.inspect(input)",
    "src/app/inspect/tools/inspect.ts": `export default async function inspect(input:{edit?:string;path?:string},ctx){if(input.edit)await ctx.fs.writeFile('main.txt',input.edit);return {id:ctx.workspace.id,source:new TextDecoder().decode(await ctx.workspace.readInitialFile(input.path??'main.txt')),current:await ctx.fs.readFile('main.txt')}}`,
  }
  for (const [path, text] of Object.entries(files)) {
    await mkdir(join(appRoot, path, ".."), { recursive: true })
    await writeFile(join(appRoot, path), text)
  }
  const physical = managedProviderFixture()
  const config = {
    sandbox: {
      provider: physical.provider,
      workspace: { source: { directory: "source", include: ["main.txt"] } },
    },
  }
  async function boot() {
    const handler = await createRuntimeFetchHandler({ appRoot, config })
    handlers.push(handler)
    return handler
  }
  return { appRoot, config, boot, ...physical }
}
const ids = new Map<string, string>()
function protocolId(id: string) {
  if (/^[0-9a-f-]{36}$/.test(id)) return id
  const uuid = ids.get(id) ?? crypto.randomUUID()
  ids.set(id, uuid)
  return uuid
}
async function run(handler: RuntimeFetchHandler, id: string, input = {}) {
  const response = await handler.fetch(
    new Request(`http://localhost/runs/wait`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        thread_id: protocolId(id),
        if_not_exists: "create",
        agent_id: "/inspect#workflow",
        input,
      }),
    }),
  )
  const body = (await response.json()) as {
    values?: Record<string, unknown>
    run?: { status: string; metadata: { b4: { generation: string } } }
  }
  if (body.run) workspaceKeys.set(protocolId(id), "protocol-" + body.run.metadata.b4.generation)
  return {
    status: response.status,
    runStatus: body.run?.status,
    body: (body.values ?? body) as Record<string, unknown>,
  }
}
it("resolves the live protocol generation for a co-located workspace reader", async () => {
  const { boot, appRoot, provider } = await fixture()
  const handler = await boot()
  const threadId = crypto.randomUUID()
  const signal = new AbortController().signal
  const read = () =>
    withManagedWorkspaceReader({ appRoot, provider, threadId, signal }, (reader) =>
      inspectWorkspace(reader, { signal }),
    )
  await run(handler, threadId, { edit: "original generation" })
  expect((await read()).files["main.txt"]).toBe("original generation")
  expect(
    (await handler.fetch(new Request("http://localhost/threads/" + threadId, { method: "DELETE" })))
      .status,
  ).toBe(204)
  await expect(read()).rejects.toThrow("No managed workspace")
  await run(handler, threadId)
  expect((await read()).files["main.txt"]).toBe("initial")
})

it("uses normal runtime tools with persisted provenance across restart and isolates threads", async () => {
  const { boot } = await fixture()
  const first = await boot()
  const edited = await run(first, "one", { edit: "edited" })
  expect(edited.status).toBe(200)
  expect(edited.body).toMatchObject({ source: "initial", current: "edited" })
  const second = await run(first, "two")
  expect(second.body).toMatchObject({ source: "initial", current: "initial" })
  expect(second.body.id).not.toBe(edited.body.id)
  await first.close()
  const restarted = await boot()
  const retained = await run(restarted, "one")
  expect(retained.body).toEqual(edited.body)
  const deleted = await restarted.fetch(
    new Request("http://localhost/threads/" + protocolId("one"), { method: "DELETE" }),
  )
  expect(deleted.status).toBe(204)
  const retry = await run(restarted, "one")
  expect(retry.body).toMatchObject({ source: "initial", current: "initial" })
  expect(retry.body.id).not.toBe(edited.body.id)
})
it("rejects a second runtime owner and keeps initial-source reads within the permission boundary", async () => {
  const { boot } = await fixture()
  const handler = await boot()
  await expect(boot()).rejects.toThrow(/locked|busy/i)
  const result = await run(handler, "one", { path: "../outside" })
  expect(result.runStatus).toBe("error")
})
it("releases installation ownership when later boot validation fails", async () => {
  const { appRoot, config, boot } = await fixture()
  await expect(
    createRuntimeFetchHandler({
      appRoot,
      config: { ...config, server: { cors: { origins: ["*"], credentials: true } } },
    }),
  ).rejects.toThrow()
  await expect(boot()).resolves.toBeDefined()
})
it("allows shutdown cleanup to retry after a provider release failure", async () => {
  const { boot, provider } = await fixture()
  const handler = await boot()
  await run(handler, "one")
  const release = provider.workspaces!.release
  provider.workspaces!.release = async () => {
    throw new Error("release uncertain")
  }
  await expect(handler.close()).rejects.toThrow("release uncertain")
  expect(handler.state.closed).toBe(false)
  provider.workspaces!.release = release
  await handler.close()
  expect(handler.state.closed).toBe(true)
  await expect(boot()).resolves.toBeDefined()
})
it("captures development changes only for new associations", async () => {
  const { boot, appRoot } = await fixture()
  const handler = await boot()
  const first = await run(handler, "one")
  await writeFile(join(appRoot, "source/main.txt"), "new initial")
  expect((await run(handler, "two")).body.source).toBe("new initial")
  expect((await run(handler, "one")).body).toEqual(first.body)
})

it("boots the emitted Node manifest after original workspace source is removed", async () => {
  const { appRoot, config } = await fixture()
  await mkdir(join(appRoot, "node_modules/@b4run"), { recursive: true })
  await symlink(new URL("..", import.meta.url), join(appRoot, "node_modules/@b4run/cli"), "dir")
  seedB4Config(appRoot, { ...config, build: { targets: ["node"] } })
  await runBuildCommand({ cwd: appRoot, clean: true }, { stdout: () => {}, stderr: () => {} })
  const workspace = JSON.parse(await readFile(join(appRoot, ".b4/build/workspace.json"), "utf8"))
  await rm(join(appRoot, "source"), { recursive: true })
  const modules = await loadStaticModules(pathToFileURL(join(appRoot, ".b4/build/modules.mjs")))
  const handler = await createRuntimeFetchHandler({
    appRoot,
    config,
    modules: { ...modules, workspace },
  })
  handlers.push(handler)
  expect((await run(handler, "built")).body).toMatchObject({
    source: "initial",
    current: "initial",
  })
  await handler.close()
  await expect(
    createRuntimeFetchHandler({ appRoot, config, modules: { ...modules, workspace: null } }),
  ).rejects.toThrow()
})

it("resumes interrupted physical deletion and metadata cleanup at startup", async () => {
  const { boot, workspaces, records } = await fixture()
  const first = await boot()
  await run(first, "one")
  const destroy = workspaces.destroy
  workspaces.destroy = async () => {
    throw new Error("provider unavailable")
  }
  const deletion = await first.fetch(
    new Request("http://localhost/threads/" + protocolId("one"), { method: "DELETE" }),
  )
  expect(deletion.status).toBe(204)
  expect(
    (await first.fetch(new Request("http://localhost/threads/" + protocolId("one")))).status,
  ).toBe(404)
  await first.close()
  expect(records.size).toBe(1)
  workspaces.destroy = destroy
  const restarted = await boot()
  await expect.poll(() => records.size, { timeout: 4000 }).toBe(0)
  expect(
    (await restarted.fetch(new Request("http://localhost/threads/" + protocolId("one")))).status,
  ).toBe(404)
  expect((await run(restarted, "one")).body).toMatchObject({
    source: "initial",
    current: "initial",
  })
})

const workspaceKeys = new Map<string, string>()
function key(id: string) {
  const value = workspaceKeys.get(id)
  if (!value) throw new Error("missing generation")
  return value
}
async function createThread(
  handler: RuntimeFetchHandler,
  metadata: Record<string, unknown>,
): Promise<string> {
  const response = await handler.fetch(
    new Request("http://localhost/threads", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ metadata }),
    }),
  )
  expect(response.status).toBe(200)
  const body = (await response.json()) as { thread_id: string }
  return body.thread_id
}

it("resolves each thread's workspace from its own metadata, once, and keeps it across restart", async () => {
  const { appRoot } = await fixture()
  // Each candidate source lives in its OWN directory: `source-capture`'s
  // exact-inventory check requires the walked directory's file set to equal
  // `include` precisely, so alpha and beta cannot share a directory with each
  // other (or with the base fixture's `source/main.txt`).
  await mkdir(join(appRoot, "source-alpha"), { recursive: true })
  await mkdir(join(appRoot, "source-beta"), { recursive: true })
  await writeFile(join(appRoot, "source-alpha/alpha.txt"), "alpha")
  await writeFile(join(appRoot, "source-beta/beta.txt"), "beta")
  const seen: string[] = []
  const physical = managedProviderFixture()
  const config = {
    sandbox: {
      provider: physical.provider,
      workspace: async (thread: { threadId: string; metadata: Record<string, unknown> }) => {
        seen.push(thread.threadId)
        const isBeta = thread.metadata.task === "beta"
        const file = isBeta ? "beta.txt" : "alpha.txt"
        return {
          source: {
            directory: isBeta ? "source-beta" : "source-alpha",
            include: [file],
            files: [{ path: "main.txt", text: file }],
          },
        }
      },
    },
  }
  const boot = async () => {
    const handler = await createRuntimeFetchHandler({ appRoot, config })
    handlers.push(handler)
    return handler
  }
  const first = await boot()
  const a = await createThread(first, { task: "alpha" })
  const b = await createThread(first, { task: "beta" })
  expect((await run(first, a)).body).toMatchObject({ source: "alpha.txt", current: "alpha.txt" })
  expect((await run(first, b)).body).toMatchObject({ source: "beta.txt", current: "beta.txt" })
  // Pin the captured DIRECTORY itself, not only the `main.txt` overlay: read
  // the real captured file by name, whose content is its own physical
  // content ("alpha"/"beta") rather than the filename `files` stamped into
  // `main.txt`. This proves each thread's admitted workspace is rooted in
  // its own resolved source directory, not merely that `main.txt` differs.
  expect((await run(first, a, { path: "alpha.txt" })).body).toMatchObject({ source: "alpha" })
  expect((await run(first, b, { path: "beta.txt" })).body).toMatchObject({ source: "beta" })
  await run(first, a)
  expect(seen).toEqual([a, b])
  await first.close()
  const restarted = await boot()
  expect((await run(restarted, b)).body).toMatchObject({ source: "beta.txt" })
  // The already-admitted thread `a` keeps its own workspace across restart
  // too, and the resolver is not re-invoked for it (only its physical
  // record is reattached).
  expect((await run(restarted, a)).body).toMatchObject({ source: "alpha.txt" })
  expect(seen).toEqual([a, b])
})

it("passes the stored metadata with the reserved key stripped, and empty metadata for a run without a prior thread", async () => {
  const { appRoot } = await fixture()
  const seen: Record<string, unknown>[] = []
  const physical = managedProviderFixture()
  const config = {
    sandbox: {
      provider: physical.provider,
      workspace: async (thread: { threadId: string; metadata: Record<string, unknown> }) => {
        seen.push(thread.metadata)
        return { source: { directory: "source", include: ["main.txt"] } }
      },
    },
  }
  const handler = await createRuntimeFetchHandler({ appRoot, config })
  handlers.push(handler)
  const withId = await createThread(handler, {
    task: "x",
  })
  await run(handler, withId)
  await run(handler, "without")
  expect(seen[0]).toMatchObject({ task: "x" })
  expect(seen[0]).not.toHaveProperty(THREAD_ACCESS_METADATA_KEY)
  expect(seen[1]).toEqual({})
})

it("builds a resolver app to a resolver artifact and resolves per thread from the built manifest", async () => {
  const { appRoot } = await fixture()
  await mkdir(join(appRoot, "source-beta"), { recursive: true })
  await writeFile(join(appRoot, "source-beta/beta.txt"), "beta")
  await mkdir(join(appRoot, "node_modules/@b4run"), { recursive: true })
  await symlink(new URL("..", import.meta.url), join(appRoot, "node_modules/@b4run/cli"), "dir")
  const seen: string[] = []
  const physical = managedProviderFixture()
  const config = {
    build: { targets: ["node"] as const },
    sandbox: {
      provider: physical.provider,
      workspace: async (thread: { threadId: string; metadata: Record<string, unknown> }) => {
        seen.push(thread.threadId)
        return thread.metadata.task === "beta"
          ? {
              source: {
                directory: "source-beta",
                include: ["beta.txt"],
                files: [{ path: "main.txt", text: "beta-overlay" }],
              },
            }
          : { source: { directory: "source", include: ["main.txt"] } }
      },
    },
  }
  seedB4Config(appRoot, config)
  await runBuildCommand({ cwd: appRoot, clean: true }, { stdout: () => {}, stderr: () => {} })
  const workspace = JSON.parse(await readFile(join(appRoot, ".b4/build/workspace.json"), "utf8"))
  expect(workspace).toEqual({ version: 2, kind: "resolver" })
  const modules = await loadStaticModules(pathToFileURL(join(appRoot, ".b4/build/modules.mjs")))
  const handler = await createRuntimeFetchHandler({
    appRoot,
    config,
    modules: { ...modules, workspace },
  })
  handlers.push(handler)
  const beta = await createThread(handler, { task: "beta" })
  const plain = await createThread(handler, {})
  expect((await run(handler, beta)).body).toMatchObject({
    source: "beta-overlay",
    current: "beta-overlay",
  })
  expect((await run(handler, beta, { path: "beta.txt" })).body).toMatchObject({ source: "beta" })
  expect((await run(handler, plain)).body).toMatchObject({ source: "initial", current: "initial" })
  expect(seen).toEqual([beta, plain])
  await handler.close()
})

it("refuses to boot a resolver app from a stale static artifact", async () => {
  const { appRoot, config: staticConfig } = await fixture()
  await mkdir(join(appRoot, "node_modules/@b4run"), { recursive: true })
  await symlink(new URL("..", import.meta.url), join(appRoot, "node_modules/@b4run/cli"), "dir")
  seedB4Config(appRoot, { ...staticConfig, build: { targets: ["node"] } })
  await runBuildCommand({ cwd: appRoot, clean: true }, { stdout: () => {}, stderr: () => {} })
  const workspace = JSON.parse(await readFile(join(appRoot, ".b4/build/workspace.json"), "utf8"))
  expect(workspace.version).toBe(1)
  const modules = await loadStaticModules(pathToFileURL(join(appRoot, ".b4/build/modules.mjs")))
  const physical = managedProviderFixture()
  const resolverConfig = {
    sandbox: {
      provider: physical.provider,
      workspace: async () => ({ source: { directory: "source", include: ["main.txt"] } }),
    },
  }
  await expect(
    createRuntimeFetchHandler({
      appRoot,
      config: resolverConfig,
      modules: { ...modules, workspace },
    }),
  ).rejects.toThrow(/rebuild/i)
})

it("refuses to boot a static app from a stale resolver artifact", async () => {
  const { appRoot, config: staticConfig } = await fixture()
  await mkdir(join(appRoot, "node_modules/@b4run"), { recursive: true })
  await symlink(new URL("..", import.meta.url), join(appRoot, "node_modules/@b4run/cli"), "dir")
  const physical = managedProviderFixture()
  const resolverConfig = {
    build: { targets: ["node"] as const },
    sandbox: {
      provider: physical.provider,
      workspace: async () => ({ source: { directory: "source", include: ["main.txt"] } }),
    },
  }
  seedB4Config(appRoot, resolverConfig)
  await runBuildCommand({ cwd: appRoot, clean: true }, { stdout: () => {}, stderr: () => {} })
  const workspace = JSON.parse(await readFile(join(appRoot, ".b4/build/workspace.json"), "utf8"))
  expect(workspace).toEqual({ version: 2, kind: "resolver" })
  const modules = await loadStaticModules(pathToFileURL(join(appRoot, ".b4/build/modules.mjs")))
  await expect(
    createRuntimeFetchHandler({
      appRoot,
      config: staticConfig,
      modules: { ...modules, workspace },
    }),
  ).rejects.toThrow(/rebuild/i)
})

it("fails b4 build on a misspelt sandbox key even with no workspace or thread", async () => {
  const { appRoot } = await fixture()
  const physical = managedProviderFixture()
  seedB4Config(appRoot, {
    build: { targets: ["node"] },
    sandbox: { provider: physical.provider, thred: async () => ({}) },
  } as never)
  await expect(
    runBuildCommand({ cwd: appRoot, clean: true }, { stdout: () => {}, stderr: () => {} }),
  ).rejects.toThrow(/sandbox.thred is not a sandbox option/)
})

function threadConfig(physical: ReturnType<typeof managedProviderFixture>, seen: string[]) {
  return {
    sandbox: {
      provider: physical.provider,
      network: { mode: "deny" as const },
      thread: async (thread: { threadId: string; metadata: Record<string, unknown> }) => {
        seen.push(thread.threadId)
        const big = thread.metadata.size === "big"
        return {
          workspace: { source: { directory: "source", include: ["main.txt"] } },
          environment: { image: big ? "factory:big" : "factory:small" },
          policy: { resources: { memoryMb: big ? 8192 : 512 } },
        }
      },
    },
  }
}
function identityOf(appRoot: string, threadId: string): string | undefined {
  const reader = openWorkspaceInstallationReader(appRoot)
  try {
    return reader.associations.get(key(threadId))?.intent.environment.identity
  } finally {
    reader.close()
  }
}

it("resolves each thread's image, policy and workspace once, and keeps them across restart", async () => {
  const { appRoot } = await fixture()
  const seen: string[] = []
  const physical = managedProviderFixture()
  const config = threadConfig(physical, seen)
  const boot = async () => {
    const handler = await createRuntimeFetchHandler({ appRoot, config })
    handlers.push(handler)
    return handler
  }
  const first = await boot()
  const small = await createThread(first, { size: "small" })
  const big = await createThread(first, { size: "big" })
  expect((await run(first, small)).body).toMatchObject({ source: "initial" })
  expect((await run(first, big)).body).toMatchObject({ source: "initial" })
  expect(identityOf(appRoot, small)).toBe("immutable-template@factory:small")
  expect(identityOf(appRoot, big)).toBe("immutable-template@factory:big")
  expect(physical.policies.get(key(small))).toEqual({
    network: { mode: "deny" },
    resources: { memoryMb: 512 },
  })
  expect(physical.policies.get(key(big))).toEqual({
    network: { mode: "deny" },
    resources: { memoryMb: 8192 },
  })
  await first.close()
  physical.policies.clear()
  const restarted = await boot()
  expect((await run(restarted, big)).body).toMatchObject({ source: "initial" })
  expect(physical.policies.get(key(big))).toEqual({
    network: { mode: "deny" },
    resources: { memoryMb: 8192 },
  })
  expect(seen).toEqual([small, big])
})

it("builds a thread-sandbox app to the thread artifact and resolves per thread from the built manifest", async () => {
  const { appRoot } = await fixture()
  await mkdir(join(appRoot, "node_modules/@b4run"), { recursive: true })
  await symlink(new URL("..", import.meta.url), join(appRoot, "node_modules/@b4run/cli"), "dir")
  const seen: string[] = []
  const physical = managedProviderFixture()
  const config = { build: { targets: ["node"] as const }, ...threadConfig(physical, seen) }
  seedB4Config(appRoot, config)
  await runBuildCommand({ cwd: appRoot, clean: true }, { stdout: () => {}, stderr: () => {} })
  const workspace = JSON.parse(await readFile(join(appRoot, ".b4/build/workspace.json"), "utf8"))
  expect(workspace).toEqual({ version: 2, kind: "thread" })
  const modules = await loadStaticModules(pathToFileURL(join(appRoot, ".b4/build/modules.mjs")))
  const handler = await createRuntimeFetchHandler({
    appRoot,
    config,
    modules: { ...modules, workspace },
  })
  handlers.push(handler)
  const big = await createThread(handler, { size: "big" })
  expect((await run(handler, big)).body).toMatchObject({ source: "initial" })
  expect(identityOf(appRoot, big)).toBe("immutable-template@factory:big")
  expect(seen).toEqual([big])
  await handler.close()
  // The same build, booted with a workspace resolver instead: the form changed.
  await expect(
    createRuntimeFetchHandler({
      appRoot,
      config: {
        sandbox: {
          provider: physical.provider,
          workspace: async () => ({ source: { directory: "source", include: ["main.txt"] } }),
        },
      },
      modules: { ...modules, workspace },
    }),
  ).rejects.toThrow(/rebuild/i)
})

it("gates each thread's filesystem calls with its own permissions", async () => {
  const { appRoot } = await fixture()
  await mkdir(join(appRoot, "src/app/probe/tools"), { recursive: true })
  await writeFile(
    join(appRoot, "src/app/probe/index.ts"),
    "export const workflow=async (input,ctx)=>ctx.tools.probe(input)",
  )
  await writeFile(
    join(appRoot, "src/app/probe/tools/probe.ts"),
    "export default async function probe(input:{path:string},ctx){try{await ctx.fs.writeFile(input.path,'x');return {ok:true}}catch(error){return {error:error instanceof Error?error.message:String(error)}}}",
  )
  const physical = managedProviderFixture()
  const config = {
    permissions: { mode: "non-interactive" as const, allow: { writeFile: ["/everyone/"] } },
    sandbox: {
      provider: physical.provider,
      thread: async (thread: { metadata: Record<string, unknown> }) => ({
        workspace: { source: { directory: "source", include: ["main.txt"] } },
        permissions:
          thread.metadata.role === "writer"
            ? { allow: { writeFile: ["/outside/"] } }
            : { allow: {} },
      }),
    },
  }
  const handler = await createRuntimeFetchHandler({ appRoot, config })
  handlers.push(handler)
  const probe = async (id: string, path: string) => {
    const response = await handler.fetch(
      new Request(`http://localhost/runs/wait`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          thread_id: protocolId(id),
          if_not_exists: "create",
          agent_id: "/probe#workflow",
          input: { path },
        }),
      }),
    )
    return ((await response.json()) as { values: Record<string, unknown> }).values as {
      ok?: true
      error?: string
    }
  }
  const writer = await createThread(handler, { role: "writer" })
  const reader = await createThread(handler, { role: "reader" })
  expect(await probe(writer, "/outside/file.txt")).toEqual({ ok: true })
  expect((await probe(reader, "/outside/file.txt")).error).toMatch(
    /Permission denied \(fail-closed\)/,
  )
  // The app's own allow-list does not reach a thread with permissions of its own.
  expect((await probe(writer, "/everyone/file.txt")).error).toMatch(
    /Permission denied \(fail-closed\)/,
  )
})

it("scopes a thread over a configured permissions store (e.g. Postgres): its denials apply, its allows and grants do not", async () => {
  const { appRoot } = await fixture()
  await mkdir(join(appRoot, "src/app/probe/tools"), { recursive: true })
  await writeFile(
    join(appRoot, "src/app/probe/index.ts"),
    "export const workflow=async (input,ctx)=>ctx.tools.probe(input)",
  )
  await writeFile(
    join(appRoot, "src/app/probe/tools/probe.ts"),
    "export default async function probe(input:{path:string},ctx){try{await ctx.fs.writeFile(input.path,'x');return {ok:true}}catch(error){return {error:error instanceof Error?error.message:String(error)}}}",
  )
  const granted: string[] = []
  // Stands in for any non-file store (the Postgres one): the thread store reads only its mode
  // and deny verdicts, and never writes to it.
  const store = {
    mode: "non-interactive" as const,
    async load() {},
    match: (tool: string, candidate: string) =>
      tool === "writeFile" && candidate.startsWith("/outside/secret")
        ? ("deny" as const)
        : tool === "writeFile" && candidate.startsWith("/everyone/")
          ? ("allow" as const)
          : ("unknown" as const),
    async addAllow(tool: string, pattern: string) {
      granted.push(`${tool} ${pattern}`)
    },
  }
  const physical = managedProviderFixture()
  const config = {
    permissions: { store },
    sandbox: {
      provider: physical.provider,
      thread: async () => ({
        workspace: { source: { directory: "source", include: ["main.txt"] } },
        permissions: { allow: { writeFile: ["/outside/"] } },
      }),
    },
  }
  const handler = await createRuntimeFetchHandler({ appRoot, config })
  handlers.push(handler)
  const probe = async (path: string) => {
    const response = await handler.fetch(
      new Request("http://localhost/runs/wait", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          thread_id: protocolId("one"),
          if_not_exists: "create",
          agent_id: "/probe#workflow",
          input: { path },
        }),
      }),
    )
    return ((await response.json()) as { values: Record<string, unknown> }).values as {
      ok?: true
      error?: string
    }
  }
  expect(await probe("/outside/file.txt")).toEqual({ ok: true })
  // The app store's deny verdict wins over the thread's allow.
  expect((await probe("/outside/secret.txt")).error).toMatch(/Permission denied by user/)
  expect((await probe("/everyone/file.txt")).error).toMatch(/Permission denied \(fail-closed\)/)
  expect(granted).toEqual([])
})

it("records an interactive Always resumed through /commands in the thread's grants, never in .b4/permissions.json", async () => {
  const previousMode = process.env.B4_PERMISSIONS_MODE
  delete process.env.B4_PERMISSIONS_MODE // the app's default mode, interactive
  const aimock = await createAimock({ fixtures: [] })
  const previousBaseUrl = process.env.OPENAI_BASE_URL
  const previousKey = process.env.OPENAI_API_KEY
  process.env.OPENAI_BASE_URL = aimock.baseUrl
  process.env.OPENAI_API_KEY = previousKey ?? "test-not-used"
  try {
    // One turn, two calls to the approval-gated tool. "Once" would park again on the second
    // call; "Always" records the grant, and the second call runs under it without asking.
    aimock.addFixtures(
      script()
        .user("deploy twice")
        .callsTool("deployProd", { env: "staging" })
        .callsTool("deployProd", { env: "prod" })
        .replies("Deployed twice.")
        .build(),
    )
    const { appRoot } = await fixture()
    const files = {
      "src/app/park/index.ts": `import { agent } from "@b4run/sdk"\nexport default agent({ model: "gpt-5-mini", systemPrompt: "Use the tools.", tools: { approve: ["deployProd"] } })\n`,
      "src/app/park/tools/deployProd.ts":
        "/** Deploy to an environment. */\nexport default async function deployProd(input: { env: string }): Promise<string> { return 'deployed to ' + input.env }\n",
    }
    for (const [path, text] of Object.entries(files)) {
      await mkdir(join(appRoot, path, ".."), { recursive: true })
      await writeFile(join(appRoot, path), text)
    }
    const physical = managedProviderFixture()
    const config = {
      sandbox: {
        provider: physical.provider,
        thread: async () => ({
          workspace: { source: { directory: "source", include: ["main.txt"] } },
          permissions: { allow: {} },
        }),
      },
    }
    const handler = await createRuntimeFetchHandler({ appRoot, config })
    handlers.push(handler)
    const threadId = protocolId("one")
    const send = async (path: string, body?: unknown) => {
      const response = await handler.fetch(
        new Request(
          new URL(path, "http://localhost"),
          body === undefined
            ? {}
            : {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify(body),
              },
        ),
      )
      expect(response.status).toBe(200)
      return JSON.parse(await response.text())
    }
    const pending = async () => (await send(`/threads/${threadId}`)).metadata.b4.pending
    const first = await send("/runs/wait", {
      agent_id: "/park#agent",
      thread_id: threadId,
      if_not_exists: "create",
      input: { messages: [{ role: "user", content: "deploy twice" }] },
    })
    expect(first.run.status).toBe("interrupted")
    const parked = await pending()
    expect(parked).toHaveLength(1)
    const [{ namespace, data }] = parked
    expect(data.payload.allowAlways).toBe(true)
    const accepted = await send(`/threads/${threadId}/commands`, {
      id: 1,
      method: "input.respond",
      params: {
        namespace,
        interruptId: data.interruptId,
        response: { decision: "always", grant: data.b4.grant },
      },
    })
    expect(accepted).toMatchObject({ type: "success", id: 1 })
    const resumed = await send(`/runs/${accepted.result.runId}/wait`)
    // Both calls completed under the one decision, without re-parking.
    expect(resumed.run.status).toBe("success")
    expect(JSON.stringify(resumed.messages)).toContain("deployed to staging")
    expect(JSON.stringify(resumed.messages)).toContain("deployed to prod")
    expect(await pending()).toEqual([])
    expect(existsSync(join(appRoot, ".b4", "permissions.json"))).toBe(false)
    await handler.close()
    const installation = openWorkspaceInstallation(appRoot)
    try {
      expect(
        installation.threadSandboxes.grants(`protocol-${first.run.metadata.b4.generation}`),
      ).toEqual({ tool: ["deployProd"] })
    } finally {
      installation.close()
    }
  } finally {
    await aimock.close()
    if (previousBaseUrl === undefined) delete process.env.OPENAI_BASE_URL
    else process.env.OPENAI_BASE_URL = previousBaseUrl
    if (previousKey === undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY = previousKey
    if (previousMode === undefined) delete process.env.B4_PERMISSIONS_MODE
    else process.env.B4_PERMISSIONS_MODE = previousMode
  }
}, 60_000)

// Tool-output offloading under a managed workspace: the spilled file must land in
// the THREAD's workspace (its backend, under its root), so the stub's
// `tool-outputs/…` path is readable back through the sandboxed readFile tool. The
// live defect wrote to the host `<appRoot>/workspace` path, the sandbox write
// threw, and the full multi-megabyte result went inline into the model context.
it("offloads an oversized tool result into the sandbox workspace and reads it back through readFile", async () => {
  const aimock = await createAimock({ fixtures: [] })
  const previousBaseUrl = process.env.OPENAI_BASE_URL
  const previousKey = process.env.OPENAI_API_KEY
  process.env.OPENAI_BASE_URL = aimock.baseUrl
  process.env.OPENAI_API_KEY = previousKey ?? "test-not-used"
  try {
    aimock.addFixtures(
      script()
        .user("dump it")
        .callsTool("dump", {}, { id: "call_dump" })
        .callsTool("readFile", { path: "tool-outputs/dump-call_dump.txt" }, { id: "call_read" })
        .replies("Read it.")
        .build(),
    )
    const { appRoot } = await fixture()
    const files = {
      "src/app/big/index.ts": `import { agent } from "@b4run/sdk"\nexport default agent({ model: "gpt-5-mini", systemPrompt: "Use the tools." })\n`,
      "src/app/big/tools/dump.ts":
        "/** Dump a large result. */\nexport default async function dump(): Promise<string> { return Array.from({ length: 10000 }, (_, i) => 'row ' + i).join('\\n') + '\\nEND-OF-DUMP' }\n",
    }
    for (const [path, text] of Object.entries(files)) {
      await mkdir(join(appRoot, path, ".."), { recursive: true })
      await writeFile(join(appRoot, path), text)
    }
    const physical = managedProviderFixture({ jail: true })
    const config = {
      sandbox: {
        provider: physical.provider,
        thread: async () => ({
          workspace: { source: { directory: "source", include: ["main.txt"] } },
        }),
      },
    }
    const handler = await createRuntimeFetchHandler({ appRoot, config })
    handlers.push(handler)
    const response = await handler.fetch(
      new Request("http://localhost/runs/wait", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          thread_id: protocolId("one"),
          if_not_exists: "create",
          agent_id: "/big#agent",
          input: { messages: [{ role: "user", content: "dump it" }] },
        }),
      }),
    )
    expect(response.status).toBe(200)
    const { messages } = (await response.json()) as {
      messages: { role: string; content: unknown }[]
    }
    expect(messages.filter((message) => message.role === "tool")).toMatchObject([
      { name: "dump" },
      { name: "readFile" },
    ])
    const toolMessages = messages
      .filter((message) => message.role === "tool")
      .map(({ content }) => (typeof content === "string" ? content : JSON.stringify(content)))
    expect(toolMessages).toHaveLength(2)
    const [stub, readBack] = toolMessages as [string, string]
    // What the model received for the oversized call is a bounded stub pointing at tool-outputs/.
    expect(stub).toContain("Tool output offloaded")
    expect(stub).toContain("tool-outputs/dump-call_dump.txt")
    expect(stub).not.toContain("END-OF-DUMP")
    expect(stub.length).toBeLessThan(2_000)
    // The file lives in the sandbox workspace, and readFile reads it back in full.
    const [record] = [...physical.records.values()]
    expect(record?.files.has("/workspace/tool-outputs/dump-call_dump.txt")).toBe(true)
    expect(readBack).toContain("row 9999")
    expect(readBack).toContain("END-OF-DUMP")
    expect(existsSync(join(appRoot, "workspace", "tool-outputs"))).toBe(false)
    await handler.close()
  } finally {
    await aimock.close()
    if (previousBaseUrl === undefined) delete process.env.OPENAI_BASE_URL
    else process.env.OPENAI_BASE_URL = previousBaseUrl
    if (previousKey === undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY = previousKey
  }
}, 60_000)
