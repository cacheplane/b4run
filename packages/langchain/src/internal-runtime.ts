/** Trusted CLI/runtime plumbing; no author-facing root export. */
export {
  agentBackendAdapter,
  bindMaterializedAgentRuntime,
  prepareNativeAgentInput,
} from "./agent-adapter.js"
export type { FinalizeAnswer } from "./agent-middleware.js"
export { type ModelCallFailure, modelCallFailure } from "./model-call-failure.js"
export { bindRuntimeChildReplayReader } from "./replay-checkpoint-reader.js"
