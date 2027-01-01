import { appendFile, readdir, readFile } from "node:fs/promises"
import { join } from "node:path"
import { type AgentRunResult, createAgentHarness, script } from "@b4run/testing"
import { afterEach, beforeEach, expect, it } from "vitest"
import { repairCriteria } from "../../../examples/code-fixer/server/src/app/fix/evals/scoring.ts"
import type prepareReview from "../../../examples/code-fixer/server/src/app/fix/tools/prepareReview.ts"
import { hostApp, hostWorkspace, removeHostApp } from "../evaluation/host-app.ts"
import { replayFixture, taskInput } from "../evaluation/replay.ts"

// The in-process harness leaves the request's label out; approval-http.test.ts covers it.
let appRoot: string
let repaired: AgentRunResult
let h: Awaited<ReturnType<typeof createAgentHarness>>
beforeEach(async () => {
  appRoot = await hostApp()
  h = await createAgentHarness({ appRoot, route: "/fix#agent" })
}, 120_000)
afterEach(async () => {
  await h?.close({ destroyWorkspaces: true })
  await removeHostApp(appRoot)
})

const exported = () =>
  readdir(join(appRoot, ".b4/code-fixer/review-outbox")).catch((): string[] => [])
const result = (run: AgentRunResult, name: string) => {
  const entry = run.toolResults.filter((tool) => tool.name === name).at(-1)
  const content = entry?.content
  return {
    isError: entry?.isError,
    text: typeof content === "string" ? content : JSON.stringify(content),
  }
}
type Prepared = Awaited<ReturnType<typeof prepareReview>>

async function repair(): Promise<Prepared> {
  const run = await h.run({ input: taskInput, fixtures: await replayFixture("cli-flags") })
  repaired = run
  return JSON.parse(result(run, "prepareReview").text)
}
async function prepareAgain(input: string): Promise<Prepared> {
  const run = await h.run({
    input,
    fixtures: script().user(input).callsTool("prepareReview", {}).replies("Prepared."),
  })
  return JSON.parse(result(run, "prepareReview").text)
}
async function request(digest: string, input = "Request approval") {
  const run = await h.run({
    input,
    fixtures: script()
      .user(input)
      .callsTool("exportForReview", { digest })
      .replies("Review request handled."),
  })
  expect(run.interrupts).toHaveLength(1)
  expect(run.interrupts[0]?.detail).toMatchObject({ argsPreview: JSON.stringify({ digest }) })
  return run
}
const answer = (run: AgentRunResult, decision: string) =>
  h.resume({
    resume: run.interrupts.map(({ interruptId }) => ({
      interruptId,
      status: "resolved" as const,
      payload: decision,
    })),
  })
const edit = ({ candidate }: Prepared) =>
  appendFile(
    join(hostWorkspace(appRoot, candidate.workspaceId), "src/cli.ts"),
    "// changed after review\n",
  )

it("asks before exporting, and exports the recorded bundle when nothing changed", async () => {
  const bundle = await repair()
  const pending = await request(bundle.digest)
  expect(pending.interrupts[0]).toMatchObject({
    kind: "tool",
    detail: { toolName: "exportForReview", argsPreview: JSON.stringify({ digest: bundle.digest }) },
  })
  // The replay passes the eval's own criteria. Its command results are stand-ins here.
  expect(
    repairCriteria({
      ...pending,
      toolCalls: [...repaired.toolCalls, ...pending.toolCalls],
      toolResults: [...repaired.toolResults, ...pending.toolResults],
    }),
  ).toEqual({
    reproduced: true,
    verified: true,
    approval: true,
    visible: true,
    independent: true,
    scope: true,
  })
  expect(await exported()).toEqual([])
  await answer(pending, "once")
  expect(await exported()).toEqual([`${bundle.digest}.json`])
  const receipt = await readFile(
    join(appRoot, ".b4/code-fixer/review-outbox", `${bundle.digest}.json`),
    "utf8",
  )
  expect(JSON.parse(receipt).candidate).toEqual(bundle.candidate)
}, 120_000)

it("refuses an approved call when the workspace changed while it waited", async () => {
  const bundle = await repair()
  const pending = await request(bundle.digest)
  await edit(bundle)
  const refused = result(await answer(pending, "once"), "exportForReview")
  expect(refused.isError).toBe(true)
  expect(refused.text).toContain("src/cli.ts differs")
  expect(await exported()).toEqual([])
}, 120_000)

it("needs a new approval for a later verified fix, and never honors the old digest", async () => {
  const first = await repair()
  await edit(first)
  const second = await prepareAgain("Prepare the edited fix")
  expect(second.digest).not.toBe(first.digest)

  const stale = result(await answer(await request(first.digest), "once"), "exportForReview")
  expect(stale.isError).toBe(true)
  expect(stale.text).toContain(
    `is not the latest verified for this workspace; ${second.digest.slice(0, 12)} is`,
  )
  expect(await exported()).toEqual([])

  await answer(await request(second.digest, "Ask about the edited fix"), "once")
  expect(await exported()).toEqual([`${second.digest}.json`])
}, 120_000)

it("refuses a digest the verifier never recorded", async () => {
  await repair()
  const pending = await request("0".repeat(64))
  const refused = result(await answer(pending, "once"), "exportForReview")
  expect(refused.isError).toBe(true)
  expect(refused.text).toContain("No verified bundle has digest 000000000000")
  expect(await exported()).toEqual([])
}, 120_000)

it("asks again for every export, even after an always answer", async () => {
  const first = await repair()
  await answer(await request(first.digest), "always")
  expect(await exported()).toEqual([`${first.digest}.json`])
  await edit(first)
  const second = await prepareAgain("Prepare the edited fix")
  await answer(await request(second.digest, "Ask about the edited fix"), "deny")
  expect(await exported()).toEqual([`${first.digest}.json`])
}, 120_000)
