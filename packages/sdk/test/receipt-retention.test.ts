import { describe, expect, it } from "vitest"
import type { RuntimeReceiptRecord, RuntimeRunRecord } from "../src/agent-protocol/index.ts"
import { retainedReceipt, unresolvedReceiptTurns } from "../src/internal/receipt-retention.ts"

const acceptedAt = "2026-11-01T00:00:00.000Z"
const settledAt = "2026-11-10T00:00:00.000Z"
const expiry = "2026-11-17T00:00:00.000Z"
const run: RuntimeRunRecord = {
  run: {
    run_id: "run",
    thread_id: "thread",
    agent_id: "root",
    created_at: acceptedAt,
    updated_at: settledAt,
    status: "success",
    metadata: {},
  },
  metadata: {
    v: 1,
    generation: "generation",
    turnId: "run",
    phase: "settled",
    continuation: "closed",
    acceptedAt,
    settledAt,
    effectsUncertain: false,
  },
  namespace: [],
  preRunCheckpointId: null,
  result: null,
}
const receipt: RuntimeReceiptRecord = {
  receiptId: "private-ledger-key",
  state: "accepted",
  fingerprint: "private-fingerprint",
  receipt: {
    submissionId: "native-token",
    submissionKind: "agui",
    runId: "run",
    turnId: "run",
    acceptedAt,
    replayed: false,
    disposition: "accepted",
  },
  operation: {
    scopeKey: "principal",
    method: "run.create",
    operationThreadId: "thread",
    targetRunId: "run",
    protectedSource: { aliasId: "alias", digest: "digest" },
    normalization: {
      messages: true,
      mechanicalDefaults: {},
      configDefaults: { value: "private-default" },
    },
    resolved: {
      agent_id: "root",
      input: "private-input",
      native: { data: "private-native-body" },
    },
    provenance: { sourceThreadId: "source" },
  },
}

describe("settled submission receipts", () => {
  it("expires at settlement plus seven days, preserving authority and scope only", () => {
    expect(retainedReceipt(receipt, run, "2026-11-16T23:59:59.999Z")).toBe(receipt)
    const spent = retainedReceipt(receipt, run, expiry)
    expect(spent.state).toBe("spent")
    expect(spent.receipt).toMatchObject({
      submissionId: "native-token",
      submissionKind: "agui",
      runId: "run",
      turnId: "run",
    })
    expect(spent.operation).toMatchObject({
      scopeKey: "principal",
      targetRunId: "run",
      operationThreadId: "thread",
      resolved: { agent_id: "root" },
      provenance: receipt.operation?.provenance,
      protectedSource: receipt.operation?.protectedSource,
    })
    expect(JSON.stringify(spent)).not.toMatch(/private-(input|native-body|fingerprint|default)/)
    expect(retainedReceipt(spent, run, acceptedAt)).toBe(spent)
  })
  it("never guesses a missing settlement or discards unresolved obligations", () => {
    expect(retainedReceipt(receipt, undefined, expiry)).toBe(receipt)
    expect(retainedReceipt(receipt, run, expiry, true)).toBe(receipt)
    expect(
      retainedReceipt(receipt, { ...run, execution: { ownerId: "owner", fence: 1 } }, expiry),
    ).toBe(receipt)
    for (const metadata of [
      { ...run.metadata, phase: "running" as const },
      { ...run.metadata, continuation: "waiting" as const },
      { ...run.metadata, settledAt: "invalid" },
      { ...run.metadata, webhook: { state: "pending" as const, attempts: 2 } },
    ])
      expect(retainedReceipt(receipt, { ...run, metadata }, expiry)).toBe(receipt)
    expect(retainedReceipt(receipt, undefined, expiry, false, settledAt).state).toBe("spent")
  })

  it("keeps a complete turn while a linked segment or maintenance job still needs it", () => {
    const child = {
      ...run,
      run: { ...run.run, run_id: "continuation" },
      metadata: { ...run.metadata, previousRunId: "run", phase: "running" as const },
    }
    expect(unresolvedReceiptTurns([run, child], [], [])).toEqual(new Set(["run"]))
    const job = {
      jobId: "cleanup",
      runId: "run",
      kind: "rollback" as const,
      status: "pending" as const,
      payload: {},
    }
    expect(unresolvedReceiptTurns([run], [], [job])).toEqual(new Set(["run"]))
    expect(unresolvedReceiptTurns([run], [], [{ ...job, status: "complete" }])).toEqual(new Set())
  })

  it("preserves contributor and applied input identities while dropping execution payloads", () => {
    const operation = receipt.operation
    if (!operation) throw new Error("Missing test receipt context")
    const injection = {
      ...receipt,
      operation: {
        ...operation,
        method: "input.inject",
        resolved: {
          ...operation.resolved,
          namespace: ["child"],
          namespaceGeneration: "epoch",
          injectionAgent: "child",
          permissionAgents: ["child"],
        },
      },
      receipt: { ...receipt.receipt, inputId: "input" },
    }
    expect(retainedReceipt(injection, run, expiry)).toBe(injection)
    const spent = retainedReceipt(
      { ...injection, receipt: { ...injection.receipt, disposition: "applied" } },
      run,
      expiry,
    )
    expect(spent.state).toBe("spent")
    expect(spent.receipt.inputId).toBe("input")
    expect(spent.operation?.resolved).toEqual({
      agent_id: "root",
      namespace: ["child"],
      namespaceGeneration: "epoch",
      injectionAgent: "child",
      permissionAgents: ["child"],
    })
  })
})
