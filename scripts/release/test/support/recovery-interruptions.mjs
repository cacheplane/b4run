import assert from "node:assert/strict"
import test from "node:test"
import { createRecoveryHttpRehearsal } from "./recovery-rehearsal.mjs"

// Each file drives one full HTTP arc at a time. Two files let Node schedule
// CPU-heavy validation on separate workers without adding runners or raising
// the controller's file concurrency or the matrix's two-rehearsal limit.
export function registerRecoveryInterruptions(when) {
  assert.ok(when === "before" || when === "after")
  test(`interruptions ${when} every recovery mutation resume without duplicate publication`, {
    timeout: 1200000,
  }, async (t) => {
    // The baseline test binds this inventory to the complete production arc.
    for (let at = 1; at <= 32; at++) {
      await t.test(`effect ${at} ${when}`, { timeout: 120000 }, async () => {
        const rehearsal = await createRecoveryHttpRehearsal({ fault: { at, when } })
        try {
          const result = await rehearsal.drive()
          assert.equal(result.faultTriggered, true)
          assert.equal(result.phase, "COMPLETE")
          assert.equal(result.noopWrites, 0)
          assert.equal(result.nextVersionDisposition, "selected")
          assert.equal(result.originalAssetsVerified, 45)
          assert.equal(result.duplicateUploads, 0)
          assert.equal(result.npmPublishAttempts, 0)
          assert.equal(result.duplicateDrafts, 0)
          assert.equal(result.duplicateAuditRequests, 0)
          assert.equal(result.resumes.length, 1)
        } finally {
          await rehearsal.close()
        }
      })
    }
  })
}
