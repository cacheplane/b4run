import type {
  RuntimeNamespaceRecord,
  RuntimeProtectedSourceRecord,
} from "@b4run/sdk/agent-protocol"
import { expect, it } from "vitest"
import { indexRunAuthorityFacts, runAuthorityFacts } from "../src/lib/runtime/operation-ledger.ts"
import { fixture } from "./fixtures/protocol-admission.ts"

it("partitions one snapshot without dropping duplicate, missing or contradictory lineage", async () => {
  const f = await fixture()
  try {
    const { threadId } = await f.admit()
    const snapshot = await f.snapshot(threadId)
    const [base] = snapshot.runs
    const [receipt] = snapshot.receipts
    if (!base || !receipt?.operation) throw new Error("Missing admission records")
    const runs = Array.from({ length: 128 }, (_, i) => ({
      ...base,
      run: { ...base.run, run_id: String(i) },
    }))
    let visits = 0
    const receipts = runs.slice(1).map(({ run }) => ({
      ...receipt,
      receipt: {
        ...receipt.receipt,
        get runId() {
          visits++
          return run.run_id
        },
      },
    }))
    const [duplicate, conflicting, response, injection] = receipts
    if (!duplicate || !conflicting || !response || !injection) throw new Error("Missing test rows")
    const rows = [
      ...receipts,
      duplicate,
      {
        ...conflicting,
        operation: {
          ...receipt.operation,
          protectedSource: { aliasId: "alias", digest: "conflict" },
        },
      },
      { ...response, operation: { ...receipt.operation, method: "input.respond" } },
      { ...injection, operation: { ...receipt.operation, method: "input.inject" } },
    ]
    const namespaces: RuntimeNamespaceRecord[] = ["2", "1", "2"].map((runId, index) => ({
      runId,
      v: 1,
      kind: "native_namespace",
      aliasId: String(index),
      namespace: ["child"],
      agentId: "/child#agent",
      namespaceGeneration: "generation",
      parentCheckpointId: "parent",
      checkpointId: "checkpoint",
      status: "closed",
      revision: 1,
    }))
    const sources: RuntimeProtectedSourceRecord[] = ["1", "2", "1"].map((runId, index) => ({
      runId,
      v: 1,
      kind: "protected_source",
      aliasId: String(index),
      threadId,
      generation: "generation",
      preRunCheckpointId: "parent",
      sourceRunId: "0",
      sourceCheckpointId: "checkpoint",
      checkpointOwnerRunId: "0",
      stoppedSource: null,
      sourceDigest: null,
      sourceRunIds: ["0"],
      agents: ["/child#agent"],
      digest: "digest",
    }))
    const indexed = indexRunAuthorityFacts(rows, namespaces, sources)
    const actual = runs.map(indexed)
    // Count record inspections rather than asserting a machine-dependent timing.
    expect(visits).toBeLessThan(rows.length * 6)
    expect(actual).toStrictEqual(
      runs.map((run) => runAuthorityFacts(run, rows, namespaces, sources)),
    )
    expect(actual[2]?.protectedSource?.reference).toBe("invalid_creator")
  } finally {
    await f.close()
  }
})
