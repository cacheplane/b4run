import { randomUUID } from "node:crypto"
import { readFileSync } from "node:fs"
import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { appRoot } from "../project/workspace.js"
import { type ReviewCandidate, validateCandidate } from "./candidate.js"
import type { FileChange } from "./patch.js"

/** What a person reviews: one candidate that passed independent verification. */
export interface ReviewBundle {
  task: string
  candidate: ReviewCandidate
  files: FileChange[]
  diff: string
  verification: { passed: boolean }
}

// Host storage beside the review outbox. The agent's tools run in its container,
// which has no path to this directory, so only this code can write a record.
const directory = join(appRoot, ".b4/code-fixer/verified")
const bundleFile = (digest: string) => {
  if (!/^[a-f0-9]{64}$/.test(digest)) throw new Error("A bundle digest is 64 hex characters")
  return join(directory, `${digest}.json`)
}
const latestFile = (workspaceId: string) => join(directory, `latest-${workspaceId}`)
const next = "Run prepareReview again and request a new approval."

/** Record a verified bundle, and make it the only one its workspace may export. */
export async function recordVerified(bundle: ReviewBundle): Promise<void> {
  if (!bundle.verification.passed) throw new Error("Only a verified bundle can be recorded")
  const { receiptDigest, workspaceId } = validateCandidate(bundle.candidate)
  await mkdir(directory, { recursive: true })
  await replaceFile(bundleFile(receiptDigest), JSON.stringify(bundle, null, 2))
  await replaceFile(latestFile(workspaceId), receiptDigest)
}

/** The approval request's sentence, written from the record instead of the model's words. */
export function describeBundle(digest: string): string {
  try {
    const { files } = JSON.parse(readFileSync(bundleFile(digest), "utf8")) as ReviewBundle
    const changed = files.map((file) => `${file.path} (+${file.added} -${file.removed})`)
    const count = `${files.length} file${files.length === 1 ? "" : "s"}`
    return `Export verified fix ${digest.slice(0, 12)}, ${count}: ${changed.join(", ")}`
  } catch {
    return "Export a fix that has no verification record (decline this)"
  }
}

/**
 * The recorded bundle an approval covers. Throws unless it is the latest one
 * verified for this workspace and the workspace still holds exactly its bytes.
 */
export async function approvedBundle(
  digest: string,
  current: ReviewCandidate,
): Promise<ReviewBundle> {
  const bundle = await readBundle(digest)
  const approved = validateCandidate(bundle.candidate)
  const name = digest.slice(0, 12)
  if (approved.receiptDigest !== digest) throw new Error(`Record ${name} holds another bundle`)
  if (approved.workspaceId !== current.workspaceId)
    throw new Error(`Approved bundle ${name} was verified for another workspace. ${next}`)
  const latest = await readFile(latestFile(current.workspaceId), "utf8")
  if (latest !== digest)
    throw new Error(
      `Approved bundle ${name} was replaced by ${latest.slice(0, 12)}, verified later. ` +
        "Request a new approval for the latest bundle.",
    )
  if (current.receiptDigest !== digest) {
    const paths = new Set([...Object.keys(approved.changes), ...Object.keys(current.changes)])
    const differing = [...paths].filter((path) => approved.changes[path] !== current.changes[path])
    throw new Error(
      `Workspace changed after bundle ${name} was verified: ${differing.sort().join(", ") || "source"} differs. ${next}`,
    )
  }
  return bundle
}

async function readBundle(digest: string): Promise<ReviewBundle> {
  const path = bundleFile(digest)
  try {
    return JSON.parse(await readFile(path, "utf8")) as ReviewBundle
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
    throw new Error(`No verified bundle has digest ${digest.slice(0, 12)}. ${next}`)
  }
}

/** Readers see the old file or the new one, never half of one. */
async function replaceFile(path: string, text: string): Promise<void> {
  const temporary = `${path}.${randomUUID()}.tmp`
  await writeFile(temporary, text)
  await rename(temporary, path)
}
