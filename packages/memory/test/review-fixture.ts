import type { MemoryRecord } from "../src/index.js"

export const namespace = "route=/a%2Fb"
export const now = "2026-07-03T00:00:00.000Z"
export const policy = { identityKeys: ["subject", "predicate"], policyVersion: "policy-1" }
export const reviewer = { securityDomain: "workspace", reviewer: "alice", idempotencyKey: "intent" }
export function fact(
  id: string,
  value: string,
  status: MemoryRecord["status"] = "candidate",
): MemoryRecord {
  return {
    id,
    namespace,
    status,
    kind: "semantic",
    content: value,
    data: { subject: "team", predicate: "color", value },
    source: { type: "tool", id: "remember" },
    confidence: 1,
    tags: [],
    createdAt: now,
    updatedAt: now,
  }
}
