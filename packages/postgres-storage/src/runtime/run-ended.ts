import type { RuntimeRunRecord } from "@b4run/sdk/agent-protocol"

/** True once nothing executes this Run any more: its process recorded that the
 * invocation returned, or recovery recorded that the process was lost. A settled
 * Run with neither may still have a live owner, so its Thread must be kept. */
export function runHasEnded(run: RuntimeRunRecord): boolean {
  return run.metadata.phase === "settled" && Boolean(run.unwoundAt || run.ownershipLoss)
}
