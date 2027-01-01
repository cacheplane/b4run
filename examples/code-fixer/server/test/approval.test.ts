import { mkdtempSync } from "node:fs"
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, beforeEach, expect, it, vi } from "vitest"
import exportForReview, { display } from "../src/app/fix/tools/exportForReview.ts"
import prepareReview from "../src/app/fix/tools/prepareReview.ts"
import { candidateDigest } from "../src/review/candidate.ts"
import { verifyChanges } from "../src/review/verifier.ts"
import { fixtureContext } from "./fixture-context.ts"

// The verifier needs Docker. Here it passes, so each refusal comes from the binding.
vi.mock("../src/review/verifier.ts", () => ({ verifyChanges: vi.fn() }))
vi.mock("node:fs/promises", async (original) => {
  const real = await original<typeof import("node:fs/promises")>()
  return { ...real, rename: vi.fn(real.rename) }
})
const host = vi.hoisted(() => ({ root: "" }))
vi.mock("../src/project/workspace.ts", async (original) => {
  host.root = mkdtempSync(join(tmpdir(), "b4-code-fixer-approval-"))
  return { ...(await original<object>()), appRoot: host.root }
})
const state = () => join(host.root, ".b4/code-fixer")
const exported = () => readdir(join(state(), "review-outbox")).catch(() => [])

beforeEach(async () => {
  await rm(state(), { recursive: true, force: true })
  vi.mocked(verifyChanges)
    .mockReset()
    .mockResolvedValue({ passed: true } as Awaited<ReturnType<typeof verifyChanges>>)
})
afterAll(() => rm(host.root, { recursive: true, force: true }))

async function reviewed(workspaceId?: string) {
  const workspace = await fixtureContext(workspaceId)
  return { ...workspace, bundle: await prepareReview({}, workspace.ctx) }
}

it("exports the recorded bundle when nothing changed", async () => {
  const { ctx, bundle } = await reviewed()
  await expect(exportForReview({ digest: bundle.digest }, ctx)).resolves.toMatchObject({
    exported: true,
  })
  expect(await exported()).toEqual([`${bundle.digest}.json`])
  const receipt = await readFile(join(state(), "review-outbox", `${bundle.digest}.json`), "utf8")
  expect(JSON.parse(receipt)).toEqual({
    task: bundle.task,
    candidate: bundle.candidate,
    diff: bundle.diff,
  })
})

it("refuses when the workspace changed after verification, and names the file", async () => {
  const { ctx, current, bundle } = await reviewed()
  current["src/cli.ts"] += "// later edit\n"
  await expect(exportForReview({ digest: bundle.digest }, ctx)).rejects.toThrow(
    /^Workspace changed after bundle \w{12} was verified: src\/cli\.ts differs\. Run prepareReview again and request a new approval\.$/,
  )
  expect(await exported()).toEqual([])
})

it("refuses when a protected file changed after verification", async () => {
  const { ctx, current, bundle } = await reviewed()
  current["test/cli.test.ts"] = "pass"
  await expect(exportForReview({ digest: bundle.digest }, ctx)).rejects.toThrow(
    "Immutable file changed: test/cli.test.ts",
  )
})

it("never uses an approval for one fix on a later verified fix", async () => {
  const { ctx, current, bundle } = await reviewed()
  const original = current["src/cli.ts"] ?? ""
  current["src/cli.ts"] = `${original}// later edit\n`
  const later = await prepareReview({}, ctx)
  expect(later.digest).not.toBe(bundle.digest)
  await expect(exportForReview({ digest: bundle.digest }, ctx)).rejects.toThrow(
    `Approved bundle ${bundle.digest.slice(0, 12)} is not the latest verified for this workspace; ${later.digest.slice(0, 12)} is`,
  )
  // Putting the old bytes back doesn't revive the old approval either.
  current["src/cli.ts"] = original
  await expect(exportForReview({ digest: bundle.digest }, ctx)).rejects.toThrow("is not the latest")
  expect(await exported()).toEqual([])
  expect(display.running({ digest: bundle.digest })).toBe(
    `Export fix ${bundle.digest.slice(0, 12)}, which is not the latest verified fix (decline this)`,
  )
  expect(display.running({ digest: later.digest })).toContain("Export verified fix")
})

it("refuses a digest the verifier never recorded, even for the code in the workspace", async () => {
  const { ctx, current, bundle } = await reviewed()
  current["src/cli.ts"] += "// never verified\n"
  const unverified = candidateDigest({
    ...bundle.candidate,
    changes: { "src/cli.ts": current["src/cli.ts"] ?? "" },
  })
  await expect(exportForReview({ digest: unverified }, ctx)).rejects.toThrow("No verified bundle")
  await expect(exportForReview({ digest: "../latest" }, ctx)).rejects.toThrow("64 hex")
  expect(display.running({ digest: unverified })).toContain("no verification record")
  expect(display.running({ digest: "../latest" })).toContain("no verification record")
})

it("records nothing when independent verification fails", async () => {
  const { ctx } = await fixtureContext()
  vi.mocked(verifyChanges).mockResolvedValue({ passed: false } as Awaited<
    ReturnType<typeof verifyChanges>
  >)
  await expect(prepareReview({}, ctx)).rejects.toThrow("Independent verification failed")
  expect(await readdir(join(state(), "verified")).catch(() => [])).toEqual([])
})

it("refuses an approval from another thread's workspace", async () => {
  const first = await reviewed("first")
  const second = await reviewed("second")
  expect(second.bundle.digest).not.toBe(first.bundle.digest)
  await expect(exportForReview({ digest: first.bundle.digest }, second.ctx)).rejects.toThrow(
    "was verified for another workspace",
  )
})

it("refuses without a host path when the latest marker is missing", async () => {
  const { ctx, bundle } = await reviewed()
  await rm(join(state(), "verified/latest-operation"))
  await expect(exportForReview({ digest: bundle.digest }, ctx)).rejects.toThrow(
    `No verified bundle has digest ${bundle.digest.slice(0, 12)}. Run prepareReview again and request a new approval.`,
  )
  expect(display.running({ digest: bundle.digest })).toContain("no verification record")
})

it("stays refused, and recovers, if recording stops between its two writes", async () => {
  const { ctx, current, bundle } = await reviewed()
  current["src/cli.ts"] += "// later edit\n"
  // The first rename stores the record; the second, which moves the marker, never happens.
  const real = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises")
  vi.mocked(rename).mockImplementationOnce(real.rename).mockRejectedValueOnce(new Error("killed"))
  await expect(prepareReview({}, ctx)).rejects.toThrow("killed")
  const records = await readdir(join(state(), "verified"))
  const digest = records
    .filter((name) => /^[a-f0-9]{64}\.json$/.test(name))
    .map((name) => name.slice(0, 64))
    .find((name) => name !== bundle.digest) as string
  expect(digest).toMatch(/^[a-f0-9]{64}$/)

  // The marker still names the older bundle, and neither message claims it came later.
  await expect(exportForReview({ digest }, ctx)).rejects.toThrow(
    `Approved bundle ${digest.slice(0, 12)} is not the latest verified for this workspace; ${bundle.digest.slice(0, 12)} is. Run prepareReview again`,
  )
  await expect(exportForReview({ digest: bundle.digest }, ctx)).rejects.toThrow(
    "Workspace changed after bundle",
  )
  expect(await exported()).toEqual([])
  expect((await prepareReview({}, ctx)).digest).toBe(digest)
  await expect(exportForReview({ digest }, ctx)).resolves.toMatchObject({ exported: true })
})

it("describes the approval from the record, and refuses an altered record", async () => {
  const { ctx, bundle } = await reviewed()
  const name = bundle.digest.slice(0, 12)
  expect(display.running({ digest: bundle.digest })).toBe(
    `Export verified fix ${name}, 1 file: src/cli.ts (+2 -0)`,
  )
  await mkdir(join(state(), "verified"), { recursive: true })
  await writeFile(
    join(state(), "verified", `${bundle.digest}.json`),
    JSON.stringify({
      ...bundle,
      candidate: { ...bundle.candidate, changes: { "src/cli.ts": "other" } },
    }),
  )
  await expect(exportForReview({ digest: bundle.digest }, ctx)).rejects.toThrow("digest mismatch")
})
