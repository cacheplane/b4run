import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import test from "node:test"
import { snapshotFenceHistory } from "./support/recovery-rehearsal-fence.mjs"

test("static fence pages retain exact HTTP bytes and validators across reads", () => {
  const runs = Array.from({ length: 101 }, (_, id) => ({ id, status: "completed" }))
  runs[0].status = "in_progress"
  const history = snapshotFenceHistory(runs)
  assert.equal(history.length, runs.length)
  for (const number of [1, 2, 3]) {
    const text = JSON.stringify({
      total_count: runs.length,
      workflow_runs: runs.slice((number - 1) * 100, number * 100),
    })
    const page = history.page(number)
    assert.deepEqual(page, { text, tag: `"${createHash("sha256").update(text).digest("hex")}"` })
    assert.ok(Object.isFrozen(page))
    assert.equal(history.page(number), page)
  }
  runs[0].status = "completed"
  const fresh = snapshotFenceHistory(runs)
  assert.notEqual(fresh.page(1).tag, history.page(1).tag)
  assert.equal(fresh.page(2).tag, history.page(2).tag)
})
