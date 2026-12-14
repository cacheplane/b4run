// Keep this entry edge-safe for CLI and embedded consumers.
export {
  type ApproveResult,
  approveWithReconcile,
  classifyWrite,
  type WriteOp,
  type WritePolicy,
  writePolicyFor,
} from "./approval.js"
