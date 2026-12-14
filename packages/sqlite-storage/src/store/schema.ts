/** A separate database file from the runtime installation. AUTOINCREMENT
 * prevents a deleted row's revision being issued again after a restart. */
export const STORE_SCHEMA = `
  CREATE TABLE IF NOT EXISTS store_items (
    revision INTEGER PRIMARY KEY AUTOINCREMENT,
    address TEXT NOT NULL UNIQUE,
    value TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  ) STRICT
`
