/**
 * The node-flavoured `createRuntimeFetchHandler`: the transport-agnostic core
 * from `runtime-fetch-core.ts` with `nodeBootFallbacks` pre-applied, so every
 * store the caller did not inject resolves from disk exactly as it always
 * has. This is the import site for `b4 dev`, `b4 start`, the testing
 * harness, and anything else running on node.
 *
 * Edge runtimes import the core directly (via `@b4run/cli/fetch`), pass no
 * fallbacks, and inject their stores instead.
 */

import { lstatSync } from "node:fs"
import { dirname, join } from "node:path"
import { createSqliteStore, sqliteRuntimeStorage } from "@b4run/sqlite-storage"
import { nodeBootFallbacks, toPosixAppRoot } from "../runtime/execute-route.js"
import { loadRouteMemory } from "../runtime/load-memory.js"
import {
  defaultRuntimeStoragePath,
  localServerStorageWarning,
} from "../runtime/warn-local-server-storage.js"
import { createWebhookTransport } from "../runtime/webhook-transport.js"
import { DEV_CHILD_RESTART_ENV } from "./dev-child-env.js"
import {
  bootRuntimeFetchHandler,
  type createRuntimeFetchHandler as createRuntimeFetchHandlerCore,
  type RuntimeFetchHandler,
} from "./runtime-fetch-core.js"

export type { RuntimeFetchHandler } from "./runtime-fetch-core.js"

export async function createRuntimeFetchHandler(
  options: Parameters<typeof createRuntimeFetchHandlerCore>[0] & {
    /** Internal: set by @b4run/testing, whose output belongs to the user's tests. */
    readonly suppressStorageWarning?: boolean
  },
): Promise<RuntimeFetchHandler> {
  const appRoot = toPosixAppRoot(options.appRoot)
  return await bootRuntimeFetchHandler(
    {
      ...options,
      nodeLifetime: true,
      webhookTransport: createWebhookTransport,
      ...(!options.requestStores && options.protocolProfile !== "host-reduced"
        ? { defaultStore: () => createSqliteStore({ path: join(appRoot, ".b4", "store.sqlite") }) }
        : {}),
      loadStoreMemory: async (entry) => {
        const file = join(dirname(entry), "memory.ts")
        return lstatSync(file, { throwIfNoEntry: false }) ? loadRouteMemory(file) : null
      },
      // Normalized here, before anything downstream keys a cache or derives the
      // workspace root from it: core's path jail assumes a POSIX-normalized
      // absolute root, and this is the node lane's single conversion point.
      appRoot,
      bootFallbacks: options.bootFallbacks ?? nodeBootFallbacks,
    },
    // Called only when this server falls back to the local database.
    (root, config) => {
      const checkpointer = options.checkpointer ?? config?.checkpointer
      const threadsStore = options.threadsStore ?? config?.threadsStore
      const warning = options.suppressStorageWarning
        ? undefined
        : localServerStorageWarning(root, {
            ...(checkpointer ? { checkpointer } : {}),
            ...(threadsStore ? { threadsStore } : {}),
          })
      // stdout, like the other boot lines: `b4 dev` does not forward its
      // child's stderr, so a console.warn here would never be seen there.
      // Follow-up: forward that stderr (dev-child.ts, dev-session.ts), then
      // make this a console.warn.
      if (warning) {
        // A `b4 dev` restart repeats only the headline; the first start said the rest.
        const restarted = process.env[DEV_CHILD_RESTART_ENV] === "1"
        console.log(restarted ? warning.split("\n", 1)[0] : warning)
      }
      return {
        factory: sqliteRuntimeStorage(root),
        // A new default installation has no pending work. Leave it unopened
        // until first use, while existing installations recover during boot.
        defer: !lstatSync(defaultRuntimeStoragePath(root), { throwIfNoEntry: false }),
      }
    },
  )
}
