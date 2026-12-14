import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { type MemoryRecord, sqliteMemoryStore } from "@b4run/memory"
import { afterEach, beforeEach, expect, it } from "vitest"
import { runMemoryCommand } from "../src/commands/memory.ts"
import {
  handleMemoryApproveRequest,
  handleMemoryRejectRequest,
} from "../src/lib/dev/memory-handler.ts"
import { createRuntimeFetchHandler } from "../src/lib/dev/runtime-fetch-handler.ts"
import { buildStaticRouteModule } from "../src/lib/runtime/static-modules-core.ts"

const candidate: MemoryRecord = {
  id: "pending",
  kind: "semantic",
  namespace: "route=/notes|user=alice",
  status: "candidate",
  data: { subject: "user", predicate: "prefers", value: "tea" },
  content: "Prefers tea",
  source: { type: "eval", id: "seed" },
  confidence: 1,
  tags: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
}
const { id, namespace } = candidate
const access = { visible: (scope: string) => scope === namespace }
const io = { stdout: () => {}, stderr: () => {} }
let appRoot: string
let memoryStore: ReturnType<typeof sqliteMemoryStore>
beforeEach(async () => {
  appRoot = await mkdtemp(join(tmpdir(), "b4-memory-writers-"))
  memoryStore = sqliteMemoryStore({
    path: join(appRoot, ".b4", "memory.sqlite"),
  })
  await memoryStore.put(candidate)
})
afterEach(async () => {
  await rm(appRoot, { recursive: true, force: true })
})

it.each([
  [namespace, 409],
  ["route=/notes|user=bob", 404],
] as const)(
  "HTTP approval cannot follow an id deleted by the CLI and recreated in %s",
  async (newScope, status) => {
    const response = await handleMemoryApproveRequest({
      appRoot,
      memoryStore,
      id,
      access,
      async resolveIdentityKeys(_, scope) {
        expect(scope).toBe(namespace)
        await runMemoryCommand(["reject", id], { cwd: appRoot }, io)
        await memoryStore.put({ ...candidate, namespace: newScope })
        return { keys: ["subject"], fallback: false }
      },
    })
    expect(response.status).toBe(status)
    expect(await memoryStore.get(id)).toMatchObject({
      namespace: newScope,
      status: "candidate",
    })
  },
)

it("HTTP rejection cannot delete a replacement in another principal's namespace", async () => {
  const replacement = { ...candidate, namespace: "route=/notes|user=bob" }
  let write: Promise<void> | undefined
  const response = await handleMemoryRejectRequest({
    memoryStore,
    id,
    access: {
      visible(scope) {
        // SQLite writes synchronously. Replace after inspection and before deletion.
        write = memoryStore.put(replacement)
        return access.visible(scope)
      },
    },
  })
  await write
  expect(response.status).toBe(404)
  expect(await memoryStore.get(id)).toMatchObject(replacement)
})

it("CLI and HTTP reject preserve a newly approved record while explicit forget deletes it", async () => {
  await runMemoryCommand(["approve", id], { cwd: appRoot }, io)
  expect((await handleMemoryRejectRequest({ memoryStore, id })).status).toBe(409)
  await expect(runMemoryCommand(["reject", id], { cwd: appRoot }, io)).rejects.toThrow(
    /not a candidate/,
  )
  expect((await memoryStore.get(id))?.status).toBe("active")
  await runMemoryCommand(["forget", id], { cwd: appRoot }, io)
  expect(await memoryStore.get(id)).toBeNull()
})

it("HTTP review fails closed when the store only offers ordinary writes", async () => {
  const { transact: _, ...legacy } = memoryStore
  expect((await handleMemoryApproveRequest({ appRoot, memoryStore: legacy, id })).status).toBe(503)
  expect((await handleMemoryRejectRequest({ memoryStore: legacy, id })).status).toBe(503)
  expect((await memoryStore.get(id))?.status).toBe("candidate")
})

it.each([
  [namespace, ["route", "user"]],
  ["workspace=notes", ["workspace"]],
] as const)(
  "HTTP approval uses the built identity for %s without route files",
  async (target, scope) => {
    await memoryStore.put({ ...candidate, namespace: target })
    await memoryStore.put({
      ...candidate,
      namespace: target,
      id: "old",
      status: "active",
      data: { subject: "user", predicate: "likes" },
    })
    const route = buildStaticRouteModule({
      routeId: "/notes",
      routePath: "src/app/notes/index.ts",
      routeFile: join(appRoot, "src/app/notes/index.ts"),
      kind: "workflow",
      routeModule: { workflow: async () => ({}) },
      tools: [],
      memoryModule: {
        default: {
          kind: "semantic",
          schema: {},
          scope,
          identity: ["subject"],
        },
      },
    })
    const handler = await createRuntimeFetchHandler({
      appRoot,
      config: {},
      modules: { routes: [route] },
      memoryStore: async () => memoryStore,
    })
    try {
      const response = await handler.fetch(
        new Request(`http://localhost/memory/candidates/${id}/approve`, {
          method: "POST",
        }),
      )
      expect(response.status).toBe(200)
      expect((await memoryStore.get("old"))?.status).toBe("superseded")
    } finally {
      await handler.close()
    }
  },
)

it.each([
  ['throw new Error("broken route")', '["subject"]', /broken route/],
  ["export const agent = {}", "null", /identity/],
] as const)(
  "CLI approval fails closed for route %s and identity %s",
  async (entry, identity, reason) => {
    const dir = join(appRoot, "src/app/notes")
    await mkdir(dir, { recursive: true })
    await writeFile(join(appRoot, "package.json"), '{"type":"module"}')
    await writeFile(join(appRoot, "b4.config.ts"), "export default {}")
    await writeFile(join(dir, "index.ts"), entry)
    await writeFile(
      join(dir, "memory.ts"),
      `export default { kind: "semantic", scope: ["route"], schema: {}, identity: ${identity} }`,
    )
    await expect(runMemoryCommand(["approve", id], { cwd: appRoot }, io)).rejects.toThrow(reason)
    expect((await memoryStore.get(id))?.status).toBe("candidate")
  },
)

it("CLI approval finds the runtime identity for a grouped route", async () => {
  const dir = join(appRoot, "src/app/(local)/notes")
  await mkdir(dir, { recursive: true })
  await writeFile(join(appRoot, "package.json"), '{"type":"module"}')
  await writeFile(join(appRoot, "b4.config.ts"), "export default {}")
  await writeFile(join(dir, "index.ts"), "export const agent = {}")
  await writeFile(
    join(dir, "memory.ts"),
    'export default { kind: "semantic", scope: ["route"], schema: {}, identity: ["subject"] }',
  )
  const grouped = { ...candidate, namespace: "route=/(local)/notes" }
  await memoryStore.put(grouped)
  await memoryStore.put({
    ...grouped,
    id: "old",
    status: "active",
    data: { subject: "user", predicate: "likes" },
  })
  await runMemoryCommand(["approve", id], { cwd: appRoot }, io)
  expect((await memoryStore.get("old"))?.status).toBe("superseded")
})

it("CLI approval checks exact scope and rejects conflicting shared semantic identities", async () => {
  await writeFile(join(appRoot, "package.json"), '{"type":"module"}')
  await writeFile(join(appRoot, "b4.config.ts"), "export default {}")
  async function declare(name: string, scope: string[], identity: string[]) {
    const dir = join(appRoot, "src/app", name)
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, "index.ts"), "export const agent = {}")
    await writeFile(
      join(dir, "memory.ts"),
      `export default ${JSON.stringify({ kind: "semantic", schema: {}, scope, identity })}`,
    )
  }
  await declare("private", ["user", "workspace"], ["predicate"])
  await declare("shared", ["workspace"], ["subject"])
  const shared = { ...candidate, namespace: "workspace=notes" }
  await memoryStore.put(shared)
  await memoryStore.put({
    ...shared,
    id: "old",
    status: "active",
    data: { subject: "user", predicate: "likes" },
  })
  await runMemoryCommand(["approve", id], { cwd: appRoot }, io)
  expect((await memoryStore.get("old"))?.status).toBe("superseded")

  await declare("conflicting", ["workspace"], ["predicate"])
  await memoryStore.put({ ...shared, id: "other" })
  await expect(runMemoryCommand(["approve", "other"], { cwd: appRoot }, io)).rejects.toThrow(
    /conflicting/i,
  )
  expect((await memoryStore.get("other"))?.status).toBe("candidate")
})
