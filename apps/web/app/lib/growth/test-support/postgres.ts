import { fileURLToPath } from "node:url"
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql"
import { afterAll } from "vitest"
import { createPgExecutor, type SqlExecutor } from "../database"
import { applyMigrations } from "../migrations"

export const GROWTH_DB_TESTS_ENABLED = process.env.B4_TEST_GROWTH_DB === "1"

const MIGRATIONS_DIRECTORY = fileURLToPath(new URL("../migrations", import.meta.url))

// Vitest isolates files. Share only the server within a file, including when
// two callbacks overlap. A skipped suite never starts Docker.
let server: Promise<StartedPostgreSqlContainer> | undefined
let nextDatabase = 0

afterAll(async () => {
  const pending = server
  server = undefined
  if (pending) await (await pending).stop()
}, 120_000)

export async function withMigratedDatabase<T>(
  fn: (executor: SqlExecutor, connectionUri: string) => Promise<T>,
): Promise<T> {
  server ??= new PostgreSqlContainer("postgres:16-alpine").start()
  const container = await server
  const admin = createPgExecutor(container.getConnectionUri())
  // The name comes only from this counter. A database per callback isolates
  // extensions, advisory locks and clients that connect independently by URI.
  const name = `growth_test_${++nextDatabase}`
  try {
    await admin.query(`CREATE DATABASE ${name}`)
    try {
      const url = new URL(container.getConnectionUri())
      url.pathname = `/${name}`
      const connectionUri = url.toString()
      const executor = createPgExecutor(connectionUri)
      try {
        await applyMigrations({ directory: MIGRATIONS_DIRECTORY, executor })
        return await fn(executor, connectionUri)
      } finally {
        await executor.end()
      }
    } finally {
      await admin.query(`DROP DATABASE ${name}`)
    }
  } finally {
    await admin.end()
  }
}
