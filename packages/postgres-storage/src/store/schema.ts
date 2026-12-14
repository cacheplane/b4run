import { lockSchema, type Migration, qualify, type TableNaming } from "../schema.js"
import type { SqlClient } from "../sql.js"

/** Text preserves JSON escapes (including NUL) and literal component spelling.
 * A fixed-width index avoids the btree tuple size limit on long addresses.
 * Reads and mutations also check the exact tuple. */
export const STORE_MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    up: (naming) => `
    CREATE TABLE ${qualify(naming, "store_items")} (
      address_hash text COLLATE "C" PRIMARY KEY,
      address text COLLATE "C" NOT NULL,
      value text NOT NULL,
      created_at text NOT NULL,
      updated_at text NOT NULL,
      revision bigint GENERATED ALWAYS AS IDENTITY
    )
  `,
  },
]

/** Runtime installations pin every catalog object under their prefix, including
 * indexes and sequences. Check before even the Store migration table is created.
 * The shared schema lock excludes an installation racing this first migration. */
export async function guardStoreInstallation(
  client: SqlClient,
  { schema, prefix }: TableNaming,
): Promise<void> {
  await client.query("SET TRANSACTION ISOLATION LEVEL READ COMMITTED")
  await lockSchema(client, schema)
  const suffix = "_runtime_installation"
  const { rows } = await client.query<{ relname: string }>(
    `
    SELECT c.relname FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname=$1 AND right(c.relname, length($2))=$2
  `,
    [schema, suffix],
  )
  const names = ["items_pkey", "items_revision_seq", "migrations_pkey"].map(
    (name) => `${prefix}_store_${name}`,
  )
  for (const { relname } of rows) {
    const runtimePrefix = `${relname.slice(0, -suffix.length)}_`
    if (names.some((name) => name.startsWith(runtimePrefix))) {
      throw new Error("Store tables overlap a runtime installation")
    }
  }
}
