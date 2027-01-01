import type { RuntimeRunRecord } from "@b4run/sdk/agent-protocol"
import { expect, it } from "vitest"
import { runHasEnded } from "../src/runtime/run-ended.ts"
import { run } from "./fixtures/runtime-data.ts"

const at = "2026-01-01T00:00:00.000Z"
const ownershipLoss = { detectedAt: at, ownerId: "dead", fence: 1, effectsUncertain: true as const }
const { unwoundAt: _unwound, ownershipLoss: _loss, ...base } = run
const settled = { ...base, metadata: { ...base.metadata, phase: "settled" as const } }
const executing = { ...base, metadata: { ...base.metadata, phase: "running" as const } }

// Deletion and the automatic cleanup of temporary threads both ask this.
it.each<readonly [string, RuntimeRunRecord, boolean]>([
  ["returned in its own process", { ...settled, unwoundAt: at }, true],
  ["was recorded as lost with its process", { ...settled, ownershipLoss }, true],
  ["settled but may still have a live owner", settled, false],
  ["is still executing", executing, false],
  ["is being recovered", { ...executing, ownershipLoss }, false],
])("a Run that %s", (_name, candidate, ended) => {
  expect(runHasEnded(candidate)).toBe(ended)
})
