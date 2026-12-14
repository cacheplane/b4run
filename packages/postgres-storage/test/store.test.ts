import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { declareStoreContract } from "../../../test/agent-protocol/store-contract.ts"
import {
  createPostgresPool,
  createPostgresStore,
  openPostgresRuntimeInstallation,
} from "../src/node.ts"

describe.skipIf(process.env.B4_TEST_PGSTORAGE !== "1")("real Postgres", () => {
  let container: StartedPostgreSqlContainer
  beforeAll(async () => {
    container = await new PostgreSqlContainer("postgres:16").withStartupTimeout(180_000).start()
  }, 240_000)
  afterAll(async () => {
    await container?.stop()
  })
  declareStoreContract(() => {
    const tablePrefix = `t_${crypto.randomUUID().replaceAll("-", "")}`
    return () =>
      createPostgresStore({ tablePrefix, connectionString: container.getConnectionUri() })
  })

  it("survives fresh runtime installations and hides stray managed addresses", async () => {
    const pool = createPostgresPool({ connectionString: container.getConnectionUri() })
    try {
      const item = { namespace: ["b4", "other"], key: "k", value: { ok: true } }
      const first = await openPostgresRuntimeInstallation({ pool })
      await first.close()
      const store = createPostgresStore({ pool })
      await store.put(item)
      const before = await store.get(item)
      expect(before?.item).toMatchObject(item)
      await store.close()
      await pool.query(
        "INSERT INTO b4_store_items(address_hash,address,value,created_at,updated_at) VALUES ('stray', $1, '{}', '', '')",
        [JSON.stringify([["b4", "memory", "stray"], "k"])],
      )
      const second = await openPostgresRuntimeInstallation({ pool, tablePrefix: "fresh" })
      await second.close()
      expect(second.installationId).not.toBe(first.installationId)
      const reopened = createPostgresStore({ pool })
      expect(await reopened.get(item)).toEqual(before)
      expect(await reopened.search({ namespace_prefix: ["b4"] })).toEqual([before?.item])
      expect(await reopened.listNamespaces({})).toEqual([item.namespace])
      await reopened.close()
    } finally {
      await pool.end()
    }
  }, 120_000)

  it("refuses Store DDL inside a pinned runtime catalog and leaves it reopenable", async () => {
    const pool = createPostgresPool({ connectionString: container.getConnectionUri() })
    const options = { pool, schema: "isolated", tablePrefix: "reserved" }
    try {
      const runtime = await openPostgresRuntimeInstallation(options)
      await runtime.close()
      for (const tablePrefix of ["reserved", "reserved_child"]) {
        const other = createPostgresStore({ ...options, tablePrefix })
        await expect(other.ready()).rejects.toThrow(/runtime/i)
      }
      const reopened = await openPostgresRuntimeInstallation(options)
      expect(reopened.installationId).toEqual(runtime.installationId)
      await reopened.close()
    } finally {
      await pool.end()
    }
  }, 120_000)
})
