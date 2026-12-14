import { once } from "node:events"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { Worker } from "node:worker_threads"
import { afterAll, expect, it } from "vitest"
import { declareStoreContract } from "../../../test/agent-protocol/store-contract.ts"
import { createSqliteStore, openRuntimeInstallation } from "../src/index.ts"

const dir = mkdtempSync(join(tmpdir(), "b4-store-"))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

declareStoreContract(() => {
  const path = join(dir, crypto.randomUUID())
  return () => createSqliteStore({ path })
})

it("survives fresh runtime installations and hides stray managed addresses", async () => {
  const path = join(dir, "store.sqlite")
  const first = openRuntimeInstallation(mkdtempSync(join(dir, "app-")))
  const store = createSqliteStore({ path })
  const item = { namespace: ["b4", "other"], key: "k", value: { ok: true } }
  const before = await (async () => {
    try {
      await store.put(item)
      return await store.get(item)
    } finally {
      await store.close()
      first.close()
    }
  })()
  expect(before?.item).toMatchObject(item)
  const db = new DatabaseSync(path)
  try {
    db.prepare(
      "INSERT INTO store_items(address,value,created_at,updated_at) VALUES (?, '{}', '', '')",
    ).run(JSON.stringify([["b4", "memory", "stray"], "k"]))
  } finally {
    db.close()
  }
  const second = openRuntimeInstallation(mkdtempSync(join(dir, "app-")))
  const reopened = createSqliteStore({ path })
  try {
    expect(second.installationId).not.toBe(first.installationId)
    expect(await reopened.get(item)).toEqual(before)
    expect(await reopened.search({ namespace_prefix: ["b4"] })).toEqual([before?.item])
    expect(await reopened.listNamespaces({})).toEqual([item.namespace])
    expect(() => createSqliteStore({ path: second.path })).toThrow(/own SQLite file/)
  } finally {
    await reopened.close()
    second.close()
  }
})

it("re-reads a stale condition after an independent SQLite writer commits", async () => {
  const path = join(dir, "contended.sqlite")
  const store = createSqliteStore({ path })
  const item = { namespace: [], key: "writer", value: { version: 1 } }
  const probe = new DatabaseSync(path)
  try {
    await store.put(item)
    const observed = await store.get(item)
    if (!observed) throw new Error("Missing first version")
    // The worker owns an uncommitted replacement while the main connection
    // still sees the old row. Its event loop can release the lock while the
    // synchronous SQLite writer waits inside BEGIN IMMEDIATE.
    const worker = new Worker(
      `
      const {workerData,parentPort}=require("node:worker_threads")
      const {DatabaseSync}=require("node:sqlite")
      const db = new DatabaseSync(workerData)
      db.exec("BEGIN IMMEDIATE")
      db.prepare("INSERT OR REPLACE INTO store_items(address,value,created_at,updated_at) SELECT address,?,created_at,updated_at FROM store_items").run('{"version":2}')
      parentPort.once("message",()=>setTimeout(()=>{
        db.exec("COMMIT")
        db.close()
      },100))
      parentPort.postMessage("locked")
    `,
      { eval: true, workerData: path },
    )
    try {
      await once(worker, "message")
      expect(() => probe.exec("BEGIN IMMEDIATE")).toThrow(/locked/)
      expect(await store.get(item)).toEqual(observed)
      const done = once(worker, "exit")
      worker.postMessage("commit")
      expect(await store.delete(item, observed.etag)).toBe("precondition_failed")
      expect(await done).toEqual([0])
      expect((await store.get(item))?.item.value).toEqual({ version: 2 })
    } finally {
      await worker.terminate()
    }
  } finally {
    probe.close()
    await store.close()
  }
}, 30_000)
