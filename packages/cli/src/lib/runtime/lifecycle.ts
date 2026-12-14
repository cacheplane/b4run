import type { AspAgentStatus, Run, RuntimeTransaction } from "@b4run/sdk/agent-protocol"

/** Commit the closed ASP lifecycle data with its corresponding transition.
 * Journal append supplies Run and turn correlation outside that payload. */
export async function appendLifecycle(
  tx: RuntimeTransaction,
  run: Run,
  namespace: readonly string[],
  event: AspAgentStatus,
  timestamp: string,
) {
  await tx.journal.append({
    ownerRunId: run.run_id,
    namespace,
    event: {
      type: "event",
      method: "lifecycle",
      params: {
        namespace,
        timestamp: Date.parse(timestamp),
        data: { event, ...(run.agent_id ? { graphName: run.agent_id } : {}) },
      },
    },
  })
}
