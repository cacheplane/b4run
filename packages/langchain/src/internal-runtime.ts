/** Trusted CLI/runtime plumbing; no author-facing root export. */
export {
  agentBackendAdapter,
  bindMaterializedAgentRuntime,
  prepareNativeAgentInput,
} from "./agent-adapter.js"
export { bindRuntimeChildReplayReader } from "./replay-checkpoint-reader.js"
