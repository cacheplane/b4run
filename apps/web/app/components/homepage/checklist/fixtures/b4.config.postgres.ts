import { config, type ServeRuntimeOptions } from "@b4run/cli"
import {
  createPostgresPermissionsStore,
  createPostgresPool,
  createPostgresThreadsStore,
  postgresCheckpointer,
  postgresRuntimeStorage,
} from "@b4run/postgres-storage/node"

const pool = createPostgresPool({ connectionString: process.env.DATABASE_URL })

// Pass these options directly to serveRuntime on the Node host.
export const hostStorage = {
  runtimeStorage: postgresRuntimeStorage({ pool }),
} satisfies Pick<ServeRuntimeOptions, "runtimeStorage">

export default config({
  checkpointer: postgresCheckpointer({ pool }),
  threadsStore: createPostgresThreadsStore({ pool }),
  permissions: { store: createPostgresPermissionsStore({ pool, mode: "non-interactive" }) },
})
