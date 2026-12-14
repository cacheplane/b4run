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
import { join } from "node:path"
import { sqliteRuntimeStorage } from "@b4run/sqlite-storage"
import { nodeBootFallbacks, toPosixAppRoot } from "../runtime/execute-route.js"
import {
  createRuntimeFetchHandler as createRuntimeFetchHandlerCore,
  type RuntimeFetchHandler,
} from "./runtime-fetch-core.js"

export type { RuntimeFetchHandler } from "./runtime-fetch-core.js"

export async function createRuntimeFetchHandler(
  options: Parameters<typeof createRuntimeFetchHandlerCore>[0],
): Promise<RuntimeFetchHandler> {
  const appRoot = toPosixAppRoot(options.appRoot)
  return await createRuntimeFetchHandlerCore({
    ...options,
    ...(!options.runtimeStorage && !options.requestStores
      ? {
          runtimeStorage: sqliteRuntimeStorage(appRoot),
          // A clean install cannot have work awaiting recovery. Avoid creating
          // an empty protocol database just to discover an empty queue.
          deferEmptyProtocolStorage: !lstatSync(
            join(appRoot, ".b4", "agent-protocol", "v1", "runtime.sqlite"),
            { throwIfNoEntry: false },
          ),
          protocolProfile: "node-sqlite" as const,
        }
      : {}),
    // Normalized here, before anything downstream keys a cache or derives the
    // workspace root from it: core's path jail assumes a POSIX-normalized
    // absolute root, and this is the node lane's single conversion point.
    appRoot,
    bootFallbacks: options.bootFallbacks ?? nodeBootFallbacks,
  })
}
