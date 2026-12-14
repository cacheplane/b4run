import { createRuntimeFetchHandler } from "../../src/lib/dev/runtime-fetch-core.ts"
import { nodeBootFallbacks, toPosixAppRoot } from "../../src/lib/runtime/execute-route.ts"

// Exercise native-only installations with their own savers and stores.
// The full Node host uses a separate coordinated namespace for new writes.
export function createStandaloneNativeHandler(
  options: Parameters<typeof createRuntimeFetchHandler>[0],
) {
  return createRuntimeFetchHandler({
    ...options,
    appRoot: toPosixAppRoot(options.appRoot),
    bootFallbacks: options.bootFallbacks ?? nodeBootFallbacks,
  })
}
