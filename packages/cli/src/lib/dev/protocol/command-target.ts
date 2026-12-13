import type {
  AspInputRespondParams,
  RequestMetadataV1,
  RuntimePendingRecord,
} from "@b4run/sdk/agent-protocol"
import { hash } from "../../runtime/operation-ledger.js"
import { runtimeStorageRegistration } from "../../runtime/storage-host.js"
import { requestPrincipal } from "../auth.js"
import { createThreadAccessContext } from "../thread-access.js"
import { ProtocolError } from "./errors.js"
import { canonicalProtocolId, protocolRecord } from "./metadata.js"
import type { ProtocolServices } from "./services.js"
import { parseProtocolRequest } from "./validate.js"

/** Resolve a retry against its original target before considering the current
 * head. This private hint never authorizes a read, acceptance or replay. The
 * owning mutation service rechecks authority and fingerprints under its lock. */
export async function commandTarget(
  service: Pick<ProtocolServices, "storage" | "deploymentId">,
  request: Request,
  threadId: string,
  metadata: RequestMetadataV1 | undefined,
  method: "input.respond" | "input.inject" | "run.create",
): Promise<string | undefined> {
  if (!metadata?.submissionId) return
  const targetRunId = method === "run.create" ? undefined : metadata.expected?.runId
  const candidates = await runtimeStorageRegistration(service.storage).searchOperations({
    scopeKey: hash(createThreadAccessContext(service.deploymentId, requestPrincipal(request))),
    submissionId: metadata.submissionId,
    submissionKind: "b4",
    operationThreadId: threadId,
    ...(targetRunId ? { targetRunId } : {}),
    method,
  })
  if (candidates.length > 1) throw new ProtocolError("submission_ambiguous")
  const original = candidates[0]?.operationAuthority
  if (!original) return
  return canonicalProtocolId(method === "run.create" ? original.runId : original.targetRunId)
}

/** Convert a Run's resume input to the one shared complete-set validator.
 * Never let an input object smuggle overrides into the command parameters. */
export function resumeParams(
  pending: readonly RuntimePendingRecord[],
  input: unknown,
): AspInputRespondParams {
  if (!pending.length) throw new ProtocolError("stale_generation", { resource: "input" })
  const first = pending[0]
  if (first && pending.length === 1)
    return {
      namespace: first.namespace,
      interruptId: first.input.data.interruptId,
      response: input,
    }
  const batch = protocolRecord(input)
  if (Object.keys(batch).length !== 1 || !Object.hasOwn(batch, "responses"))
    throw new ProtocolError("incomplete_responses")
  const command = parseProtocolRequest("command", { id: 0, method: "input.respond", params: batch })
  if (command.method !== "input.respond") throw new ProtocolError("invalid_argument")
  return command.params
}
