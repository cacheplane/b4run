import { createStoreAdapter, type StoreAdapter, type StoreRow } from "@b4run/sdk"
import { sha256Hex } from "@b4run/sdk/pure"
import { withTransaction } from "../internal/tx.js"
import type { PostgresStoreOptions } from "../options.js"
import {
  assertIdentifier,
  DEFAULT_SCHEMA,
  DEFAULT_TABLE_PREFIX,
  qualify,
  runMigrations,
} from "../schema.js"
import { type SqlClient, throwNoPool } from "../sql.js"
import { guardStoreInstallation, STORE_MIGRATIONS } from "./schema.js"

export function createPostgresStore(options: PostgresStoreOptions = {}): StoreAdapter {
  const pool = options.pool ?? throwNoPool()
  const schema = options.schema ?? DEFAULT_SCHEMA
  const prefix = options.tablePrefix ?? DEFAULT_TABLE_PREFIX
  assertIdentifier("schema", schema)
  assertIdentifier("tablePrefix", prefix)
  assertIdentifier("Store migrations table", `${prefix}_store_migrations`)
  const table = qualify({ schema, prefix }, "store_items")
  let init: Promise<void> | undefined
  function ready() {
    init ??= options.assumeMigrated
      ? Promise.resolve()
      : runMigrations(pool, STORE_MIGRATIONS, {
          schema,
          prefix,
          component: "store",
          beforeMigration: guardStoreInstallation,
        })
    return init
  }
  const select = `SELECT address,value,created_at,updated_at,revision::text AS revision FROM ${table}`
  const read = async (client: Pick<SqlClient, "query">, address: string, hash: string) => {
    const { rows } = await client.query<StoreRow>(
      `${select} WHERE address_hash=$1 AND address=$2`,
      [hash, address],
    )
    return rows[0]
  }
  return createStoreAdapter({
    ready,
    async close() {
      if (options.ownsPool) await pool.end()
    },
    async read(address) {
      await ready()
      return read(pool, address, sha256Hex(address))
    },
    async scan() {
      await ready()
      return (await pool.query<StoreRow>(select)).rows
    },
    async mutate(address, decide) {
      await ready()
      const hash = sha256Hex(address)
      return withTransaction(pool, async (client) => {
        // Row locks alone cannot cover a missing tuple. Acquire the lock in
        // its own statement so the subsequent read sees the previous commit.
        await client.query("SET TRANSACTION ISOLATION LEVEL READ COMMITTED")
        await client.query("SET LOCAL lock_timeout='5s'")
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
          `${table}:${hash}`,
        ])
        const current = await read(client, address, hash)
        const { result, write } = decide(current)
        if (write === null) {
          await client.query(`DELETE FROM ${table} WHERE address_hash=$1 AND address=$2`, [
            hash,
            address,
          ])
        } else if (write) {
          if (current) {
            await client.query(
              `UPDATE ${table} SET value=$3,updated_at=$4,revision=DEFAULT WHERE address_hash=$1 AND address=$2`,
              [hash, address, write.value, write.updated_at],
            )
          } else {
            await client.query(
              `INSERT INTO ${table} (address_hash,address,value,created_at,updated_at) VALUES ($1,$2,$3,$4,$5)`,
              [hash, address, write.value, write.created_at, write.updated_at],
            )
          }
        }
        return result
      })
    },
  })
}
