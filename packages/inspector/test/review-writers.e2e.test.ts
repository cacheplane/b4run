import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { type MemoryRecord, sqliteMemoryStore } from "@b4run/memory"
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest"
import { POST as approve } from "../app/api/memory/[id]/approve/route"
import { POST as forget } from "../app/api/memory/[id]/forget/route"
import { POST as reject } from "../app/api/memory/[id]/reject/route"
import * as identity from "../src/store/identity"
import { resolveStore } from "../src/store/resolve"

const candidate: MemoryRecord = {
  id: "review",
  namespace: "route=/notes",
  kind: "semantic",
  status: "candidate",
  content: "Original",
  data: { subject: "one" },
  source: { type: "eval", id: "seed" },
  confidence: 1,
  tags: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
}
const { id } = candidate
const request = new Request("http://localhost/api/memory/review", {
  method: "POST",
  headers: { host: "localhost" },
})
const params = Promise.resolve({ id })
let appRoot: string
let writer: ReturnType<typeof sqliteMemoryStore>

beforeAll(async () => {
  appRoot = await mkdtemp(join(tmpdir(), "inspector-review-"))
  vi.stubEnv("B4_APP_ROOT", appRoot)
  await writeFile(join(appRoot, "package.json"), '{"type":"module"}')
  await writeFile(join(appRoot, "b4.config.ts"), "export default {}")
  writer = sqliteMemoryStore({ path: join(appRoot, ".b4", "memory.sqlite") })
})
beforeEach(async () => {
  await writer.put(candidate)
})
afterEach(() => vi.restoreAllMocks())
afterAll(async () => {
  vi.unstubAllEnvs()
  await rm(appRoot, { recursive: true, force: true })
})

it("refuses approval if the record changes while loading route policy", async () => {
  vi.spyOn(identity, "resolveIdentityKeys").mockImplementationOnce(async () => {
    await writer.put({ ...candidate, content: "Replacement" })
    return { keys: ["subject"], fallback: false }
  })
  expect((await approve(request, { params })).status).toBe(409)
  expect(await writer.get(id)).toMatchObject({
    content: "Replacement",
    status: "candidate",
  })
})

it.each([
  ["reject", reject],
  ["forget", forget],
] as const)(
  "does not %s a record replaced after inspection, even at the same timestamp",
  async (_, handle) => {
    const { store } = await resolveStore()
    const transact = store.transact
    if (!transact) throw new Error("Expected a transactional SQLite store")
    vi.spyOn(store, "transact").mockImplementationOnce(async (request) => {
      const result = await transact(request)
      await writer.delete(id)
      await writer.put(candidate)
      return result
    })
    expect((await handle(request, { params })).status).toBe(409)
    expect(await writer.get(id)).toMatchObject(candidate)
  },
)

it("uses the shared workspace identity without a route component", async () => {
  const dir = join(appRoot, "src/app/notes")
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, "index.ts"), "export const agent = {}")
  await writeFile(
    join(dir, "memory.ts"),
    'export default {kind:"semantic",scope:["workspace"],schema:{},identity:["subject"]}',
  )
  await writer.put({ ...candidate, namespace: "workspace=notes" })
  const response = await approve(request, { params })
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({
    identityKeys: ["subject"],
    identityFallback: false,
  })
})
