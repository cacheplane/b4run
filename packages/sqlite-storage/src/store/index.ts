import { createStoreAdapter, type StoreAdapter, type StoreRow } from "@b4run/sdk"
import { openDb } from "../internal/db.js"
import { STORE_SCHEMA } from "./schema.js"

export interface SqliteStoreOptions {
  /** Dedicated Store file, independent of the runtime installation. */
  readonly path: string
}

export function createSqliteStore({ path }: SqliteStoreOptions): StoreAdapter {
  const db = openDb(path, { synchronous: "FULL" })
  try {
    db.exec("PRAGMA busy_timeout=5000")
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE name='runtime_installation'").get())
      throw new Error("Store requires its own SQLite file")
    db.exec(STORE_SCHEMA)
    const select =
      "SELECT address, value, created_at, updated_at, CAST(revision AS TEXT) AS revision FROM store_items"
    const one = db.prepare(`${select} WHERE address=?`)
    const all = db.prepare(select)
    const remove = db.prepare("DELETE FROM store_items WHERE address=?")
    const replace = db.prepare(
      "INSERT OR REPLACE INTO store_items (address,value,created_at,updated_at) VALUES (?,?,?,?)",
    )
    const read = (address: string) => one.get(address) as unknown as StoreRow | undefined
    return createStoreAdapter({
      async ready() {},
      async close() {
        db.close()
      },
      async read(address) {
        return read(address)
      },
      async scan() {
        return all.all() as unknown as StoreRow[]
      },
      async mutate(address, decide) {
        // Take the writer lock before reading, even for a missing address.
        db.exec("BEGIN IMMEDIATE")
        try {
          const { result, write } = decide(read(address))
          if (write === null) remove.run(address)
          else if (write) replace.run(address, write.value, write.created_at, write.updated_at)
          db.exec("COMMIT")
          return result
        } catch (error) {
          db.exec("ROLLBACK")
          throw error
        }
      },
    })
  } catch (error) {
    db.close()
    throw error
  }
}
