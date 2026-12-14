import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import type { MemoryRecord } from "@b4run/memory"
import { sqliteMemoryStore } from "@b4run/memory"
import { afterEach, describe, expect, test } from "vitest"

import { startRuntimeServer } from "../src/lib/dev/runtime-server.ts"
import { memoryReview } from "./helpers/memory-review.ts"

const tempDirs: string[] = []
const servers: Array<{ close: () => Promise<void> }> = []

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()))
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { force: true, recursive: true })))
})

const scope = "workspace=fixture|route=/noop"
const namespace = ["b4", "memory", scope]

async function reviewServer(appRoot: string) {
  const server = await startRuntimeServer({ appRoot })
  servers.push(server)
  return memoryReview({ base: server.url })
}

describe("managed memory through Store HTTP", () => {
  test("search returns the candidate at its full address", async () => {
    const appRoot = await createFixtureApp()
    await seedRecord(appRoot, {
      id: "memory_cand_list",
      content: "The user prefers concise summaries.",
      status: "candidate",
    })
    const review = await reviewServer(appRoot)
    const response = await review.candidates()
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      items: [
        {
          namespace,
          key: "memory_cand_list",
          value: { id: "memory_cand_list", status: "candidate" },
        },
      ],
    })
  })

  test("approval activates the candidate and removes it from candidate searches", async () => {
    const appRoot = await createFixtureApp()
    const key = "memory_cand_approve"
    await seedRecord(appRoot, {
      id: key,
      content: "The user wants primary sources cited.",
      status: "candidate",
    })
    const review = await reviewServer(appRoot)
    const response = await review.approve(await review.inspect(scope, key))
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      item: { namespace, key, value: { id: key, status: "active" } },
      action: "activated",
      superseded: [],
      removed: [],
      replayed: false,
    })
    const list = await review.candidates()
    expect(list.status).toBe(200)
    expect(await list.json()).toEqual({ items: [] })
  })

  test("approval supersedes a contradicting active record", async () => {
    const appRoot = await createFixtureApp()
    // Same identity (default keys [subject, predicate]), different value —
    // approval must supersede the active row, not leave two actives.
    await seedRecord(appRoot, {
      id: "memory_active_old",
      content: "The user prefers long summaries.",
      status: "active",
      data: { subject: "user", predicate: "prefers", object: "long summaries" },
    })
    await seedRecord(appRoot, {
      id: "memory_cand_contradiction",
      content: "The user prefers short summaries.",
      status: "candidate",
      data: { subject: "user", predicate: "prefers", object: "short summaries" },
    })
    const review = await reviewServer(appRoot)
    const key = "memory_cand_contradiction"
    const response = await review.approve(await review.inspect(scope, key))
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      item: {
        namespace,
        key,
        value: { id: key, status: "active", supersedes: ["memory_active_old"] },
      },
      action: "superseded",
      superseded: [
        {
          namespace,
          key: "memory_active_old",
          value: { status: "superseded" },
        },
      ],
      removed: [],
      replayed: false,
    })

    // The old record is demoted in the store — no two-actives state.
    const store = sqliteMemoryStore({ path: join(appRoot, ".b4", "memory.sqlite") })
    const oldRecord = await store.get("memory_active_old")
    expect(oldRecord?.status).toBe("superseded")
    const approved = await store.get("memory_cand_contradiction")
    expect(approved?.status).toBe("active")
    expect(approved?.supersedes).toContain("memory_active_old")
  })

  test("approval returns a non-disclosing 404 for an unknown key", async () => {
    const review = await reviewServer(await createFixtureApp())
    const response = await review.approve({
      namespace,
      key: "no-such-id",
      if_revision: '"unknown"',
    })
    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({
      code: "not_found",
      message: "Resource not found",
    })
  })

  test("approval returns 409 for a non-candidate record", async () => {
    const appRoot = await createFixtureApp()
    const key = "memory_already_active"
    await seedRecord(appRoot, {
      id: key,
      content: "Already active, not a candidate.",
      status: "active",
    })
    const review = await reviewServer(appRoot)
    const response = await review.approve(await review.inspect(scope, key))
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ code: "not_candidate" })
  })

  test("conditional DELETE removes only the reviewed candidate and returns an empty 204", async () => {
    const appRoot = await createFixtureApp()
    const key = "memory_cand_reject"
    await seedRecord(appRoot, {
      id: key,
      content: "The user wants footnotes.",
      status: "candidate",
    })
    const review = await reviewServer(appRoot)
    const inspected = await review.inspect(scope, key)
    const response = await review.remove(inspected)
    expect(response.status).toBe(204)
    expect(await response.text()).toBe("")
    expect((await review.approve(inspected)).status).toBe(404)
  })
})

async function seedRecord(
  appRoot: string,
  overrides: Pick<MemoryRecord, "id" | "content" | "status"> & Partial<Pick<MemoryRecord, "data">>,
): Promise<void> {
  const store = sqliteMemoryStore({ path: join(appRoot, ".b4", "memory.sqlite") })
  const record: MemoryRecord = {
    kind: "semantic",
    namespace: scope,
    data: {},
    source: { type: "eval", id: "seed" },
    confidence: 1,
    tags: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  }
  await store.put(record)
}

async function createFixtureApp(): Promise<string> {
  const parent = await mkdtemp(join(tmpdir(), "b4-cli-memory-endpoints-"))
  tempDirs.push(parent)
  const appRoot = join(parent, "fixture")
  const files: Readonly<Record<string, string>> = {
    "b4.config.ts": "export default {};\n",
    "package.json": '{"type":"module"}\n',
    "src/app/noop/index.ts": "export const graph = async () => ({ ok: true });\n",
  }
  await Promise.all(
    Object.entries(files).map(async ([relativePath, source]) => {
      const filePath = join(appRoot, relativePath)
      await mkdir(join(filePath, ".."), { recursive: true })
      await writeFile(filePath, source, "utf8")
    }),
  )
  return appRoot
}
