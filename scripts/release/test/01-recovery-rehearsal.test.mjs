// Run the other half on a second existing test worker. The explicit fault
// harness still runs both files serially.
import assert from "node:assert/strict"
import test from "node:test"

import { registerRecoveryInterruptions } from "./support/recovery-interruptions.mjs"
import * as module from "./support/recovery-rehearsal.mjs"

registerRecoveryInterruptions("after")

// The first worker also runs the baseline, lost-response and fence reset arcs.
// Run both full fence comparisons here to balance the existing worker pair.
test("real fence HTTP recovery includes complete paginated histories and fresh phase readers", {
  timeout: 240000,
}, async (t) => {
  const rehearsal = await module.createRecoveryHttpRehearsal({ realFence: true })
  try {
    const result = await rehearsal.drive()
    assert.equal(result.phase, "COMPLETE")
    assert.equal(result.effects.length, 32)
    assert.equal(result.originalAssetsVerified, 45)
    assert.equal(result.lanesVerified, 5)
    assert.equal(result.noopWrites, 0)
    assert.equal(result.nextVersionDisposition, "selected")
    assert.ok(result.fenceObservations.length >= 60)
    assert.ok(
      result.fenceObservations.every((f) => f.complete && f.pages === 14 && f.writers === 4),
    )
    assert.ok(result.fenceHistoryNotModified > 600)
    const initialPublicationReads =
      result.githubPrimaryRequests -
      result.githubPrimaryByStage["published-noop"] -
      result.githubPrimaryByStage["next-version"]
    assert.ok(
      initialPublicationReads < 1000,
      "real-fence initial publication fixture retains its primary-read bound",
    )
    assert.ok(
      result.githubPrimaryRequests < 1200,
      "real-fence rehearsal including later replay/arbitration retains its regression bound",
    )
    assert.equal(result.evidenceReadScopes.length, 3)
    assert.ok(result.evidenceReadScopes.every((count) => count < 250))
    assert.ok(result.githubPrimaryByStage["five-lanes"] < 350)
    const unconditional = await module.createRecoveryHttpRehearsal({
      realFence: true,
      conditionalReads: false,
    })
    try {
      const baseline = await unconditional.drive()
      assert.deepEqual(baseline.effects, result.effects)
      assert.deepEqual(baseline.fenceObservations, result.fenceObservations)
      assert.equal(baseline.httpRequests, result.httpRequests)
      assert.equal(baseline.githubNotModified, 0)
      assert.ok(result.githubPrimaryRequests < baseline.githubPrimaryRequests / 4)
      t.diagnostic(
        JSON.stringify({
          realFence: true,
          metadataFieldsPerRun: 220,
          paddingBytesPerRun: 8000,
          httpRequests: result.httpRequests,
          fenceObservations: result.fenceObservations.length,
          conditionalPrimary: result.githubPrimaryRequests,
          unconditionalPrimary: baseline.githubPrimaryRequests,
          confirmations304: result.githubNotModified,
          fenceHistory304: result.fenceHistoryNotModified,
        }),
      )
    } finally {
      await unconditional.close()
    }
    for (const stage of [
      "adopt",
      "five-lanes",
      "audit-dispatch",
      "audit-escrow",
      "finalize",
      "publish",
    ]) {
      const first = rehearsal.requests.find(
        (q) => q.stage === stage && q.fence && q.path.endsWith("/runs"),
      )
      assert.equal(first.httpStatus, 200, `cold reader at ${stage}`)
      assert.equal(first.conditional, false)
    }
  } finally {
    await rehearsal.close()
  }
})
