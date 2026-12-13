import type {
  RuntimeRunRecord,
  RuntimeThreadRecord,
  RuntimeTransaction,
} from "@b4run/sdk/agent-protocol"
import { ProtocolError } from "../dev/protocol/errors.js"
import { exactRunPermissionAgents, runAuthorityFacts } from "./operation-ledger.js"
import { authorizeInheritedAgents } from "./state.js"

/** Immutable replay survives Run removal. Keep the same contributing Agent
 * checks as a live Thread read without preserving a deleted result or grant. */
export async function retainJournalAuthority(
  tx: RuntimeTransaction,
  thread: RuntimeThreadRecord,
  row: RuntimeRunRecord,
): Promise<RuntimeThreadRecord["protectedMetadata"]> {
  if (
    !row.run.agent_id ||
    row.run.thread_id !== tx.scope.threadId ||
    row.metadata.generation !== tx.scope.generation
  )
    throw new ProtocolError("storage_unavailable")
  const agents = new Set([row.run.agent_id])
  await authorizeInheritedAgents(thread, async (id) => {
    agents.add(id)
  })
  const authority = runAuthorityFacts(
    row,
    await tx.receipts.list(),
    await tx.nativeNamespaces.list(),
    await tx.protectedSources.list(),
  )
  for (const id of exactRunPermissionAgents(tx.scope.threadId, row.run.run_id, authority))
    agents.add(id)
  for (const cp of await tx.checkpoints.list())
    if (cp.ownerRunId === row.run.run_id && cp.projection?.agentId)
      agents.add(cp.projection.agentId)
  for (const item of await tx.pending.list())
    if (item.ownerRunId === row.run.run_id && item.proposal) agents.add(item.proposal.agentId)
  return { ...thread.protectedMetadata, inheritedAgents: [...agents].sort() }
}
