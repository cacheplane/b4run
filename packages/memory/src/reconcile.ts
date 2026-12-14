// Keep this entry edge-safe for CLI and embedded consumers.
export {
  type ApproveResult,
  approveWithReconcile,
  classifyWrite,
  deleteInspectedMemory,
  type InspectedMemory,
  inspectMemory,
  MemoryMutationError,
  type WriteOp,
  type WritePolicy,
  writePolicyFor,
} from "./approval.js"
