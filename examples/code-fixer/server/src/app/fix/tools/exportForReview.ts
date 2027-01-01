import { mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import type { B4ToolContext } from "@b4run/sdk"
import { appRoot } from "../../../project/workspace.js"
import { approvedBundle, describeBundle } from "../../../review/bundle.js"
import { inspectCandidate } from "../../../review/inspect.js"
import { verifyChanges } from "../../../review/verifier.js"

/** The approval request shows this sentence, read from the verification record. */
export const display = {
  icon: "write",
  running: ({ digest }: { digest: string }) => describeBundle(digest),
}

/** Export one verified bundle locally, after a person approves this call. */
export default async function exportForReview(input: { digest: string }, ctx: B4ToolContext) {
  // The digest only says which record to use. Everything exported comes from that record.
  const inspected = await inspectCandidate(ctx)
  const { task, candidate, diff } = await approvedBundle(input.digest, inspected.candidate)

  const verification = await verifyChanges(task, candidate.changes, ctx.signal, inspected.initial)
  if (!verification.passed) throw new Error("Independent verification failed")
  const outbox = join(appRoot, ".b4/code-fixer/review-outbox")
  await mkdir(outbox, { recursive: true })
  const filename = `${candidate.receiptDigest}.json`
  // The receipt is deterministic so retrying the same approved bytes is idempotent.
  const receipt = JSON.stringify({ task, candidate, diff }, null, 2)
  try {
    await writeFile(join(outbox, filename), receipt, { flag: "wx" })
  } catch (error) {
    if (
      (error as NodeJS.ErrnoException).code !== "EEXIST" ||
      (await readFile(join(outbox, filename), "utf8")) !== receipt
    )
      throw error
  }
  return {
    exported: true,
    task,
    file: filename,
    message: "Verified patch exported for local review.",
  }
}
