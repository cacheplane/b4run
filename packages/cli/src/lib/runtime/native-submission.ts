import type { RunAgentInput } from "@ag-ui/core"
import type { ClientToolDefinition } from "@b4run/core"
import type { JsonSchemaResponseFormat } from "@b4run/langchain"
import { hash } from "./operation-ledger.js"

/** Private, preflight-checked invocation data. Never merge this object into a
 * public Run, Thread, journal entry or graph configurable. */
export interface NativeSubmission {
  readonly input: RunAgentInput
  readonly agentId: string
  readonly bodyHash: string
  readonly alias?: string
  readonly clientTools: readonly ClientToolDefinition[]
  readonly clientToolTtlMs: number
  readonly clientToolsAllowed: boolean
  readonly clientContinuation?: import("./native-client-tools.js").ClientContinuation
  readonly responseFormat?: JsonSchemaResponseFormat
}

export function nativeReceiptId(
  owner: string,
  thread: string,
  agent: string,
  token: string,
  generation: string,
) {
  // The Thread transaction supplies the generation fence. Starts and
  // continuations deliberately occupy the same native run-id namespace.
  return hash(["agui", owner, thread, generation, agent, token])
}
