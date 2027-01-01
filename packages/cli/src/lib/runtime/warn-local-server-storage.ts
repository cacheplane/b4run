import { join } from "node:path"
import type { B4Config } from "@b4run/core"

/** Where a Node server keeps threads, Runs and checkpoints without `runtimeStorage`. */
export function defaultRuntimeStoragePath(appRoot: string): string {
  return join(appRoot, ".b4", "agent-protocol", "v1", "runtime.sqlite")
}

/**
 * Advisory: a `checkpointer` or `threadsStore` without `runtimeStorage` reads
 * as "my threads are in that store", but a server keeps them in the local
 * SQLite file. Returns the warning so `b4 check` and server boot say the same
 * thing; in-process `b4 run` really does use `checkpointer` and never asks.
 */
export function localServerStorageWarning(
  appRoot: string,
  config: Pick<B4Config, "checkpointer" | "runtimeStorage" | "threadsStore">,
): string | undefined {
  if (config.runtimeStorage !== undefined) return undefined
  const names = (["checkpointer", "threadsStore"] as const).filter((name) => config[name])
  if (names.length === 0) return undefined
  const settings = names.map((name) => `\`${name}\``).join(" and ")
  return [
    `⚠ ${settings} ${names.length > 1 ? "are" : "is"} set, but \`runtimeStorage\` is not.`,
    `  A server does not save new threads there. Threads, Runs and checkpoints go to a local SQLite file:`,
    `  ${defaultRuntimeStoragePath(appRoot)}`,
    `  They are lost if the host replaces its disk, and are not shared between instances.`,
    `  To move them, set \`runtimeStorage\`, for example to \`postgresRuntimeStorage({ pool })\`. Existing threads are not copied.`,
    `  https://b4.run/docs/configuration#runtimestorage`,
  ].join("\n")
}
