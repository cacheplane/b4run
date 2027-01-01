import type { B4ToolContext } from "@b4run/sdk"
import { recordVerified } from "../../../review/bundle.js"
import { inspectCandidate } from "../../../review/inspect.js"
import { renderReviewDiff, summarizeChanges } from "../../../review/patch.js"
import { verifyChanges } from "../../../review/verifier.js"

/** Verify the source repair independently and record the exact bundle for review. */
export default async function prepareReview(_input: Record<string, never>, ctx: B4ToolContext) {
  // Compare the workspace with its captured source and reject edits outside the allowed files.
  const { manifest, candidate, baseline, initial } = await inspectCandidate(ctx)

  // Apply these exact changes in a fresh workspace and run both test suites.
  const verification = await verifyChanges(manifest.id, candidate.changes, ctx.signal, initial)
  if (!verification.passed) throw new Error("Independent verification failed")

  // Keep the record on the host, where the agent can't edit it. The export tool
  // and the approval request read it back by digest.
  const bundle = {
    task: manifest.id,
    candidate,
    files: summarizeChanges(baseline, candidate.changes),
    diff: renderReviewDiff(baseline, candidate.changes),
    verification,
  }
  await recordVerified(bundle)
  return { digest: candidate.receiptDigest, ...bundle }
}
