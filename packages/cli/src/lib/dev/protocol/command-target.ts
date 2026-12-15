import type {
  AspInputRespondEntry,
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
  service: Pick<ProtocolServices, "storage" | "deploymentId" | "admission">,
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
  let selected = candidates[0]
  if (candidates.length > 1) {
    // Never disclose ambiguity through private storage hints. The shared
    // receipt query filters inaccessible operations before checking uniqueness.
    const [visible] = await service.admission.searchRuns(request, {
      metadata: {
        "b4.submissionId": metadata.submissionId,
        "b4.submissionKind": "b4",
        "b4.operationThreadId": threadId,
        ...(targetRunId ? { "b4.targetRunId": targetRunId } : {}),
      },
      limit: 1,
      offset: 0,
    })
    if (!visible) throw new ProtocolError("not_found", { resource: "thread" })
    const matches = candidates.filter((c) => c.operationAuthority?.runId === visible.run_id)
    if (matches.length !== 1) throw new ProtocolError("submission_ambiguous")
    selected = matches[0]
  }
  const original = selected?.operationAuthority
  if (!original) return
  return canonicalProtocolId(method === "run.create" ? original.runId : original.targetRunId)
}

/** Convert a Run's resume input to the one shared complete-set validator.
 * Never let an input object smuggle overrides into the command parameters. */
export function resumeParams(
  pending: readonly (
    | RuntimePendingRecord
    | Pick<AspInputRespondEntry, "namespace" | "interruptId">
  )[],
  input: unknown,
): AspInputRespondParams {
  if (!pending.length) throw new ProtocolError("stale_generation", { resource: "input" })
  const first = pending[0]
  if (first && pending.length === 1)
    return {
      namespace: first.namespace,
      interruptId: "input" in first ? first.input.data.interruptId : first.interruptId,
      response: input,
    }
  const batch = protocolRecord(input)
  if (Object.keys(batch).length !== 1 || !Object.hasOwn(batch, "responses"))
    throw new ProtocolError("incomplete_responses")
  const command = parseProtocolRequest("command", { id: 0, method: "input.respond", params: batch })
  if (command.method !== "input.respond") throw new ProtocolError("invalid_argument")
  return command.params
}
