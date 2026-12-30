import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { Worker } from "node:worker_threads"

import { canonicalAbandonmentBytes, canonicalAbandonmentReleaseBody } from "../abandonment.mjs"
import { authorizeAuditExecutor } from "../audit-executor.mjs"
import { runReleaseCli } from "../cli.mjs"
import { timeDiscovery, withDiscoveryTimings } from "../discovery-timing.mjs"
import {
  CANONICAL_RELEASE_PACKAGE_ORDER,
  canonicalManifestBytes,
  HISTORICAL_B4_RELEASE_PACKAGE_ORDER,
} from "../manifest.mjs"
import { abandonmentReleaseMarker, canonicalReleaseBody } from "../metadata.mjs"
import { canonicalNpmEvidenceBytes } from "../npm-evidence.mjs"
import {
  classifyProductionEvent,
  createProductionInventoryReader,
  NON_RELEASE_CONTENT_PATHS,
  observeDurableSmokeReceipts,
  observeProductionCandidate,
  resolveProductionCandidate,
  validateProductionAuditRun,
} from "../observe.mjs"
import { planRelease } from "../planner.mjs"
import { canonicalReleaseRecordBytes } from "../release-record.mjs"
import {
  aggregateSmokeResults,
  canonicalAggregateSmokeResultBytes,
  canonicalSmokeResultBytes,
  REQUIRED_RELEASE_SMOKE_LANES,
} from "../smoke-result.mjs"
import { canonicalTerminalRecordBytes } from "../terminal-record-store.mjs"
import { canonicalAuditResultBytes } from "../terminal-records.mjs"
import { createPreparationHandoff } from "../workflow-handoff.mjs"
import { auditExecutorFixture } from "./support/audit-executor-fixture.mjs"
import {
  TAGGED_COMMIT,
  TAGGED_OBJECT,
  TAGGED_VERSION,
  tagged0153Record,
} from "./support/tagged-0153-record-fixture.mjs"
import { record as terminalRecordFixture } from "./support/terminal-record-fixture.mjs"

const VERSION = "0.8.22"
const COMMIT_SHA = "0123456789abcdef0123456789abcdef01234567"
const PARENT_SHA = "1123456789abcdef0123456789abcdef01234567"
const TAG_SHA = "2123456789abcdef0123456789abcdef01234567"
const MARKER = Object.freeze({
  schemaVersion: 1,
  publishingOwner: "release-controller",
  epoch: "fixed-group-v1",
  npmTrustedPublisherEnvironment: null,
  abandonmentEnvironment: "release-abandonment",
})

test("production event classification distinguishes exact refs from schedules", () => {
  assert.deepEqual(classifyProductionEvent({ ref: "refs/heads/main", after: COMMIT_SHA }), {
    kind: "exact-ref",
    ref: COMMIT_SHA,
    expectedVersion: null,
    npmBootstrap: false,
  })
  assert.deepEqual(classifyProductionEvent({ schedule: "17 * * * *" }), {
    kind: "scheduled",
    ref: null,
    expectedVersion: null,
    npmBootstrap: false,
  })
  assert.deepEqual(
    classifyProductionEvent({
      inputs: { version: VERSION, commitSha: COMMIT_SHA },
    }),
    { kind: "exact-ref", ref: COMMIT_SHA, expectedVersion: VERSION, npmBootstrap: false },
  )
  assert.throws(
    () => classifyProductionEvent({ schedule: "17 * * * *", after: COMMIT_SHA }),
    /ambiguous/u,
  )
})

test("only an explicit boolean dispatch input selects first-publication observation", () => {
  for (const npmBootstrap of [true, false]) {
    assert.deepEqual(
      classifyProductionEvent({
        inputs: { version: VERSION, commitSha: COMMIT_SHA, npmBootstrap },
      }),
      { kind: "exact-ref", ref: COMMIT_SHA, expectedVersion: VERSION, npmBootstrap },
    )
  }
  for (const npmBootstrap of ["true", "false", 1, 0, null, {}, [], "TRUE"]) {
    assert.throws(
      () =>
        classifyProductionEvent({
          inputs: { version: VERSION, commitSha: COMMIT_SHA, npmBootstrap },
        }),
      /dispatch inputs are invalid/u,
      String(npmBootstrap),
    )
  }
  assert.throws(
    () =>
      classifyProductionEvent({
        inputs: { version: VERSION, commitSha: COMMIT_SHA, npmBootstrap: true, operation: "x" },
      }),
    /dispatch inputs are invalid/u,
  )
  assert.throws(
    () => classifyProductionEvent({ schedule: "17 * * * *", npmBootstrap: true }),
    /ambiguous|invalid/u,
  )
  assert.throws(
    () =>
      classifyProductionEvent({ ref: "refs/heads/main", after: COMMIT_SHA, npmBootstrap: true }),
    /ambiguous|invalid|exact main/u,
  )
})

test("production candidate resolution uses the exact immutable ref or scheduled arbitration", async () => {
  const calls = []
  const exact = await resolveProductionCandidate({
    terminalRecordRef: "HEAD",
    event: { ref: "refs/heads/main", after: COMMIT_SHA },
    inventory: inventoryReader(),
    git: {
      async listTree() {
        return ""
      },
    },
    github: {
      async listReleases() {
        return { status: "PRESENT", value: [] }
      },
    },
    marker: MARKER,
    discovery: {
      async discoverManagedCandidate(input) {
        calls.push(["exact", input.ref])
        return selection()
      },
      async discoverScheduledCandidate() {
        calls.push(["global", null])
        return selection()
      },
    },
  })
  assert.deepEqual(exact, selection())

  const scheduled = await resolveProductionCandidate({
    terminalRecordRef: "HEAD",
    event: { schedule: "17 * * * *" },
    inventory: inventoryReader(),
    git: {
      async listTree() {
        return ""
      },
    },
    github: {
      async listReleases() {
        return { status: "PRESENT", value: [] }
      },
    },
    marker: MARKER,
    discovery: {
      async discoverManagedCandidate() {
        throw new Error("exact discovery must not run")
      },
      async discoverScheduledCandidate() {
        calls.push(["scheduled", null])
        return selection()
      },
    },
  })
  assert.deepEqual(scheduled, selection())
  assert.deepEqual(calls, [
    ["exact", COMMIT_SHA],
    ["global", null],
    ["scheduled", null],
  ])
})

test("production exact dispatch accepts a verified current-version no-candidate no-op", async () => {
  const reads = []
  const resolved = await resolveProductionCandidate({
    terminalRecordRef: "HEAD",
    event: { inputs: { version: VERSION, commitSha: COMMIT_SHA } },
    inventory: {
      async read({ ref }) {
        reads.push(ref)
        return inventory()
      },
    },
    git: {
      async listTree() {
        return ""
      },
    },
    github: {
      async listReleases() {
        return { status: "PRESENT", value: [] }
      },
    },
    marker: MARKER,
    discovery: {
      async discoverManagedCandidate() {
        return noCandidateSelection()
      },
      async discoverScheduledCandidate() {
        return noCandidateSelection()
      },
    },
  })

  assert.deepEqual(resolved, noCandidateSelection())
  assert.deepEqual(reads, [COMMIT_SHA])
})

test("production exact no-candidate dispatch rejects inventory version drift", async () => {
  await assert.rejects(
    resolveProductionCandidate({
      terminalRecordRef: "HEAD",
      event: { inputs: { version: VERSION, commitSha: COMMIT_SHA } },
      inventory: {
        async read() {
          return {
            status: "valid",
            packages: inventory().packages.map((pkg) => ({
              ...pkg,
              version: "0.8.21",
            })),
          }
        },
      },
      git: {},
      github: {},
      marker: MARKER,
      discovery: {
        async discoverManagedCandidate() {
          return noCandidateSelection()
        },
        async discoverScheduledCandidate() {
          return noCandidateSelection()
        },
      },
    }),
    /dispatch inputs do not match/u,
  )
})

test("production exact-ref resolution cannot leapfrog an older globally selected candidate", async () => {
  const newer = { ...candidate(), version: "0.8.23" }
  const older = { ...candidate(), commitSha: PARENT_SHA }
  const resolved = await resolveProductionCandidate({
    terminalRecordRef: "HEAD",
    event: { ref: "refs/heads/main", after: COMMIT_SHA },
    inventory: inventoryReader(),
    git: {
      async listTree() {
        return ""
      },
    },
    github: {
      async listReleases() {
        return { status: "PRESENT", value: [] }
      },
    },
    marker: MARKER,
    discovery: {
      async discoverManagedCandidate() {
        return {
          candidate: newer,
          state: "CANDIDATE_VALIDATED",
          disposition: "selected",
          tag: null,
          conflicts: [],
        }
      },
      async discoverScheduledCandidate() {
        return {
          candidate: older,
          state: "CANDIDATE_TAGGED",
          disposition: "selected",
          tag: `v${VERSION}`,
          conflicts: [],
        }
      },
    },
  })

  assert.equal(resolved.candidate.version, VERSION)
  assert.equal(resolved.candidate.commitSha, PARENT_SHA)
  assert.equal(resolved.state, "CANDIDATE_TAGGED")
})

test("production candidate resolution rejects a mixed or extended discovery selection", async () => {
  await assert.rejects(
    resolveProductionCandidate({
      terminalRecordRef: "HEAD",
      event: { ref: "refs/heads/main", after: COMMIT_SHA },
      inventory: inventoryReader(),
      git: {},
      github: {},
      marker: MARKER,
      discovery: {
        async discoverManagedCandidate() {
          return { ...selection(), replayCandidate: candidate() }
        },
        async discoverScheduledCandidate() {
          throw new Error("scheduled discovery must not run")
        },
      },
    }),
    /selection is malformed/u,
  )

  await assert.rejects(
    resolveProductionCandidate({
      terminalRecordRef: "HEAD",
      event: { ref: "refs/heads/main", after: COMMIT_SHA },
      inventory: inventoryReader(),
      git: {},
      github: {},
      marker: MARKER,
      discovery: {
        async discoverManagedCandidate() {
          return {
            ...selection(),
            candidate: { ...candidate(), commitSha: PARENT_SHA },
          }
        },
        async discoverScheduledCandidate() {
          throw new Error("scheduled discovery must not run")
        },
      },
    }),
    /candidate identity does not match/u,
  )
})

test("production inventory reader loads and validates the immutable commit", async () => {
  const refs = []
  const reader = createProductionInventoryReader({
    root: "/repo",
    git: {},
    async readReleaseInventory({ root, ref }) {
      assert.equal(root, "/repo")
      refs.push(ref)
      return rawInventory()
    },
    assertValidReleaseInventory() {
      return {
        packages: [...CANONICAL_RELEASE_PACKAGE_ORDER].sort(),
        version: VERSION,
      }
    },
  })

  assert.deepEqual(await reader.read({ ref: COMMIT_SHA }), inventory())
  assert.deepEqual(refs, [COMMIT_SHA])
})

test("production observation proves an early tagged candidate without fabricating digests", async () => {
  const { observation, diagnostics } = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: gitReader(),
    github: githubReader(),
    npm: npmReader(),
  })

  assert.deepEqual(diagnostics, [])
  assert.equal(observation.inventory.packages.length, 21)
  assert.ok(
    observation.inventory.packages.every(
      (pkg) =>
        pkg.tarballSha256 === null && pkg.attestationSha256 === null && pkg.integrity === null,
    ),
  )
  assert.deepEqual(observation.tag, {
    status: "present",
    commitSha: COMMIT_SHA,
  })
  assert.ok(observation.registry.packages.every((pkg) => pkg.status === "e404"))
  assert.ok(
    observation.smokes.every((smoke) => smoke.workflowRunId === null && smoke.runAttempt === null),
  )

  const plan = planRelease({
    candidate: candidate(),
    observation,
    mode: "controller",
  })
  assert.equal(plan.state, "CANDIDATE_TAGGED")
  assert.equal(plan.disposition, "would-transition")
  assert.equal(plan.nextTransition, "prepare-artifacts")
  assert.deepEqual(plan.conflicts, [])
})

test("production observation maps adapter authorization and timeout failures to ambiguity", async () => {
  const github = githubReader({
    getRef: async () => envelope("AMBIGUOUS", "ref", null, "HTTP_403"),
    listReleases: async () => envelope("AMBIGUOUS", "releases", null, "TIMEOUT"),
  })
  const npm = npmReader({
    observePackageVersion: async () => envelope("AMBIGUOUS", "package-version", null, "HTTP_401"),
  })

  const { observation, diagnostics } = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: gitReader(),
    github,
    npm,
  })

  assert.equal(observation.tag.status, "ambiguous")
  assert.equal(observation.release.status, "ambiguous")
  assert.ok(observation.registry.packages.every((pkg) => pkg.status === "ambiguous"))
  assert.ok(diagnostics.some((entry) => entry.code === "HTTP_403"))
  assert.ok(diagnostics.some((entry) => entry.code === "TIMEOUT"))
  const plan = planRelease({
    candidate: candidate(),
    observation,
    mode: "controller",
  })
  assert.equal(plan.disposition, "blocked")
  assert.ok(plan.conflicts.includes("candidate-tag-ambiguous"))
  assert.ok(plan.conflicts.includes("registry-package-ambiguous"))
})

test("production CI correlation ignores unrelated commit checks", async () => {
  const github = githubReader({
    async getCommitCheckRuns() {
      return present("commit-check-runs", [
        {
          id: 9,
          name: "lint",
          head_sha: COMMIT_SHA,
          status: "completed",
          conclusion: "success",
          check_suite: { id: 20 },
        },
        {
          id: 10,
          name: "validate",
          head_sha: COMMIT_SHA,
          status: "completed",
          conclusion: "success",
          check_suite: { id: 20 },
        },
        {
          id: 11,
          name: "validate",
          head_sha: COMMIT_SHA,
          status: "completed",
          conclusion: "success",
          check_suite: { id: 99 },
        },
      ])
    },
  })

  const { observation, diagnostics } = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: gitReader(),
    github,
    npm: npmReader(),
    attestations: attestationVerifier([]),
  })

  assert.deepEqual(diagnostics, [])
  assert.deepEqual(observation.ci, {
    status: "success",
    workflow: "CI",
    check: "validate",
    commitSha: COMMIT_SHA,
    workflowRunId: 30,
    runAttempt: 1,
  })
  const plan = planRelease({
    candidate: candidate(),
    observation,
    mode: "controller",
  })
  assert.equal(plan.disposition, "would-transition")
  assert.deepEqual(plan.conflicts, [])
})

test("production CI correlation cannot authorize a pull-request run at the candidate SHA", async () => {
  const github = githubReader({
    async getCommitCheckRuns() {
      return present("commit-check-runs", [
        {
          id: 10,
          name: "validate",
          head_sha: COMMIT_SHA,
          status: "completed",
          conclusion: "success",
          check_suite: { id: 19 },
        },
      ])
    },
    async listWorkflowRuns({ workflow }) {
      return present(
        "workflow-runs",
        workflow === "ci.yml"
          ? [
              {
                ...ciRuns()[0],
                id: 29,
                check_suite_id: 19,
                head_branch: "feature",
                event: "pull_request",
              },
            ]
          : [],
      )
    },
  })

  const { observation } = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: gitReader(),
    github,
    npm: npmReader(),
  })

  assert.notEqual(observation.ci.status, "success")
})

test("production CI correlation selects the exact main push when a PR suite shares its SHA", async () => {
  const github = githubReader({
    async getCommitCheckRuns() {
      return present("commit-check-runs", [
        {
          id: 9,
          name: "validate",
          head_sha: COMMIT_SHA,
          status: "completed",
          conclusion: "success",
          check_suite: { id: 19 },
        },
        {
          id: 10,
          name: "validate",
          head_sha: COMMIT_SHA,
          status: "completed",
          conclusion: "success",
          check_suite: { id: 20 },
        },
      ])
    },
    async listWorkflowRuns({ workflow }) {
      return present(
        "workflow-runs",
        workflow === "ci.yml"
          ? [
              {
                ...ciRuns()[0],
                id: 29,
                check_suite_id: 19,
                head_branch: "feature",
                event: "pull_request",
              },
              ciRuns()[0],
            ]
          : [],
      )
    },
  })

  const { observation, diagnostics } = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: gitReader(),
    github,
    npm: npmReader(),
  })

  assert.deepEqual(diagnostics, [])
  assert.equal(observation.ci.status, "success")
  assert.equal(observation.ci.workflowRunId, 30)
})

test("production observation derives publication start only from exact all-attempt job evidence", async () => {
  const run = {
    id: 40,
    name: "Release",
    path: ".github/workflows/release.yml",
    head_sha: COMMIT_SHA,
    head_branch: `v${VERSION}`,
    status: "in_progress",
    conclusion: null,
    run_attempt: 1,
  }
  const pendingGithub = githubReader({
    async listWorkflowRuns({ workflow }) {
      return present("workflow-runs", workflow === "ci.yml" ? ciRuns() : [run])
    },
    async listActionsRunJobs({ runId }) {
      assert.equal(runId, run.id)
      return present("actions-run-jobs", [publisherJob({ startedAt: null })])
    },
  })
  const pending = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: gitReader(),
    github: pendingGithub,
    npm: npmReader(),
  })
  assert.equal(pending.observation.registry.publishJobStarted, false)
  assert.deepEqual(pending.diagnostics, [])

  const startedGithub = githubReader({
    async listWorkflowRuns({ workflow }) {
      return present("workflow-runs", workflow === "ci.yml" ? ciRuns() : [run])
    },
    async listActionsRunJobs() {
      return present("actions-run-jobs", [publisherJob({ startedAt: "2026-08-25T10:00:00.000Z" })])
    },
  })
  const started = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: gitReader(),
    github: startedGithub,
    npm: npmReader(),
  })
  assert.equal(started.observation.registry.publishJobStarted, true)
  assert.equal(started.observation.registry.mutationStarted, true)

  const mixedGithub = githubReader({
    async listWorkflowRuns({ workflow }) {
      return present(
        "workflow-runs",
        workflow === "ci.yml" ? ciRuns() : [{ ...run, head_sha: PARENT_SHA }],
      )
    },
    async listActionsRunJobs() {
      throw new Error("mixed run identity must be rejected before job discovery")
    },
  })
  const mixed = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: gitReader(),
    github: mixedGithub,
    npm: npmReader(),
  })
  assert.ok(mixed.observation.registry.packages.every((pkg) => pkg.status === "ambiguous"))
  assert.ok(mixed.diagnostics.some((entry) => entry.code === "PUBLISHER_RUN_IDENTITY_MISMATCH"))
  const mixedPlan = planRelease({
    candidate: candidate(),
    observation: mixed.observation,
    mode: "controller",
  })
  assert.equal(mixedPlan.disposition, "blocked")
  assert.ok(mixedPlan.conflicts.includes("registry-package-ambiguous"))
})

test("production publication history ignores the branch coordinator and scheduler-timestamped skipped jobs", async () => {
  const tagRun = {
    id: 40,
    name: "Release",
    path: ".github/workflows/release.yml",
    head_sha: COMMIT_SHA,
    head_branch: `v${VERSION}`,
    status: "completed",
    conclusion: "failure",
    run_attempt: 1,
  }
  const coordinator = {
    ...tagRun,
    id: 39,
    head_branch: "main",
    conclusion: "success",
  }
  const github = githubReader({
    async listWorkflowRuns({ workflow }) {
      return present("workflow-runs", workflow === "ci.yml" ? ciRuns() : [coordinator, tagRun])
    },
    async listActionsRunJobs({ runId }) {
      assert.equal(runId, tagRun.id)
      return present("actions-run-jobs", [
        {
          id: 401,
          runAttempt: 1,
          name: "publish-npm",
          status: "completed",
          conclusion: "skipped",
          startedAt: "2026-08-25T10:00:00.000Z",
          completedAt: "2026-08-25T10:00:01.000Z",
        },
      ])
    },
  })

  const { observation, diagnostics } = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: gitReader(),
    github,
    npm: npmReader(),
    attestations: attestationVerifier([]),
  })

  assert.deepEqual(diagnostics, [])
  assert.equal(observation.registry.publishJobStarted, false)
  assert.equal(observation.registry.mutationStarted, false)
})

test("production publication history permits only the current exact-tag detect before publish materializes", async () => {
  const currentRun = {
    id: 40,
    name: "Release",
    path: ".github/workflows/release.yml",
    head_sha: COMMIT_SHA,
    head_branch: `v${VERSION}`,
    status: "in_progress",
    conclusion: null,
    run_attempt: 1,
  }
  const github = githubReader({
    async listWorkflowRuns({ workflow }) {
      return present("workflow-runs", workflow === "ci.yml" ? ciRuns() : [currentRun])
    },
    async listActionsRunJobs({ runId }) {
      assert.equal(runId, currentRun.id)
      return present("actions-run-jobs", [
        {
          id: 401,
          runAttempt: 1,
          name: "detect",
          status: "in_progress",
          conclusion: null,
          startedAt: "2026-08-31T15:44:39.000Z",
          completedAt: null,
        },
      ])
    },
  })

  const blocked = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: gitReader(),
    github,
    npm: npmReader(),
    attestations: attestationVerifier([]),
  })
  assert.ok(blocked.diagnostics.some((entry) => entry.code === "PUBLISHER_JOB_HISTORY_INVALID"))

  const current = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: gitReader(),
    github,
    npm: npmReader(),
    attestations: attestationVerifier([]),
    currentPublisherRun: {
      runId: currentRun.id,
      runAttempt: currentRun.run_attempt,
      ref: `refs/tags/v${VERSION}`,
      sha: COMMIT_SHA,
    },
  })
  assert.deepEqual(current.diagnostics, [])
  assert.equal(current.observation.registry.publishJobStarted, false)
  assert.equal(current.observation.registry.mutationStarted, false)
})

test("production observation binds a prepared artifact to its exact run and release record", async () => {
  const prepared = preparedArtifactFixture()
  const github = githubReader({
    async listActionsArtifacts() {
      return present("actions-artifacts", [prepared.payloadMetadata])
    },
    async listActionsRunArtifacts({ runId }) {
      assert.equal(runId, 200)
      return present("actions-run-artifacts", [prepared.payloadMetadata, prepared.recordMetadata])
    },
    async getActionsRunAttempt({ runId }) {
      assert.equal(runId, 200)
      return present("actions-run-attempt", prepareRun())
    },
    async downloadActionsArtifact({ artifactId, maximumBytes }) {
      assert.ok(maximumBytes > 0)
      assert.ok(maximumBytes <= 40 * 1024 * 1024)
      const archive =
        Number(artifactId) === prepared.payloadMetadata.id
          ? prepared.payloadArchive
          : prepared.recordArchive
      return {
        status: "PRESENT",
        operation: "actions-artifact-download",
        httpStatus: 200,
        code: null,
        contentBase64: archive.toString("base64"),
      }
    },
  })

  const { observation, diagnostics, recovery } = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: gitReader(),
    github,
    npm: npmReader(),
    attestations: attestationVerifier([]),
    includeRecovery: true,
  })

  assert.deepEqual(diagnostics, [])
  assert.equal(observation.artifacts.status, "prepared")
  assert.equal(observation.artifacts.manifestSha256, prepared.record.manifestSha256)
  assert.equal(observation.artifacts.releaseRecordAsset.sha256, prepared.recordSha256)
  assert.ok(observation.inventory.packages.every((pkg) => pkg.tarballSha256 !== null))
  assert.deepEqual(recovery.candidate, candidate())
  assert.deepEqual(recovery.manifest, prepared.manifest)
  assert.deepEqual(recovery.releaseRecord, prepared.record)
  assert.equal(recovery.npmEvidence, null)
  assert.equal(recovery.auditDispatch, null)
  assert.equal(recovery.auditResult, null)
  const plan = planRelease({
    candidate: candidate(),
    observation,
    mode: "controller",
  })
  assert.equal(plan.state, "ARTIFACTS_PREPARED")
  assert.equal(plan.nextTransition, "attest-artifacts")
  assert.deepEqual(plan.conflicts, [])
})

test("production observation binds preparation to its historical exact run attempt", async () => {
  const prepared = preparedArtifactFixture()
  const github = githubReader({
    async listActionsArtifacts() {
      return present("actions-artifacts", [prepared.payloadMetadata])
    },
    async listActionsRunArtifacts() {
      return present("actions-run-artifacts", [prepared.payloadMetadata, prepared.recordMetadata])
    },
    async getActionsRun() {
      throw new Error("the mutable current run endpoint must not identify preparation")
    },
    async getActionsRunAttempt({ runId, attempt }) {
      assert.equal(runId, 200)
      assert.equal(attempt, 1)
      return present("actions-run-attempt", prepareRun())
    },
    async downloadActionsArtifact({ artifactId }) {
      return binary(
        "actions-artifact-download",
        Number(artifactId) === prepared.payloadMetadata.id
          ? prepared.payloadArchive
          : prepared.recordArchive,
      )
    },
  })

  const { observation, diagnostics } = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: gitReader(),
    github,
    npm: npmReader(),
    attestations: attestationVerifier([]),
  })

  assert.deepEqual(diagnostics, [])
  assert.equal(observation.artifacts.status, "prepared")
})

test("production observation revalidates a sealed CI attempt after a later rerun", async () => {
  const prepared = preparedArtifactFixture()
  const github = githubReader({
    async getCommitCheckRuns() {
      return present("commit-check-runs", [
        {
          id: 11,
          name: "validate",
          head_sha: COMMIT_SHA,
          status: "completed",
          conclusion: "success",
          check_suite: { id: 21 },
        },
      ])
    },
    async listWorkflowRuns({ workflow }) {
      return present(
        "workflow-runs",
        workflow === "ci.yml" ? [{ ...ciRuns()[0], run_attempt: 2, check_suite_id: 21 }] : [],
      )
    },
    async listActionsArtifacts() {
      return present("actions-artifacts", [prepared.payloadMetadata])
    },
    async getActionsRunAttempt({ runId, attempt }) {
      if (runId === 30) {
        assert.equal(attempt, 1)
        return present("actions-run-attempt", ciRuns()[0])
      }
      assert.equal(runId, 200)
      assert.equal(attempt, 1)
      return present("actions-run-attempt", prepareRun())
    },
    async listActionsRunJobs({ runId }) {
      assert.equal(runId, 30)
      return present("actions-run-jobs", [
        {
          id: 301,
          runAttempt: 1,
          name: "validate",
          status: "completed",
          conclusion: "success",
          startedAt: "2026-08-24T00:00:00.000Z",
          completedAt: "2026-08-24T00:01:00.000Z",
        },
        {
          id: 302,
          runAttempt: 2,
          name: "validate",
          status: "completed",
          conclusion: "success",
          startedAt: "2026-08-25T00:00:00.000Z",
          completedAt: "2026-08-25T00:01:00.000Z",
        },
      ])
    },
    async listActionsRunArtifacts() {
      return present("actions-run-artifacts", [prepared.payloadMetadata, prepared.recordMetadata])
    },
    async downloadActionsArtifact({ artifactId }) {
      return binary(
        "actions-artifact-download",
        Number(artifactId) === prepared.payloadMetadata.id
          ? prepared.payloadArchive
          : prepared.recordArchive,
      )
    },
  })

  const { observation, diagnostics } = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: gitReader(),
    github,
    npm: npmReader(),
  })

  assert.deepEqual(diagnostics, [])
  assert.equal(observation.ci.runAttempt, 1)
  assert.equal(observation.artifacts.status, "prepared")
})

test("production observation deliberately ignores remote attestations until exact Release escrow exists", async () => {
  const prepared = preparedArtifactFixture()
  for (const remoteCount of [0, 1, 2]) {
    let discoveryCalls = 0
    let downloadCalls = 0
    const github = githubReader({
      async listActionsArtifacts() {
        return present("actions-artifacts", [prepared.payloadMetadata])
      },
      async getActionsRunAttempt() {
        return present("actions-run-attempt", prepareRun())
      },
      async listActionsRunArtifacts() {
        return present("actions-run-artifacts", [prepared.payloadMetadata, prepared.recordMetadata])
      },
      async downloadActionsArtifact({ artifactId }) {
        return binary(
          "actions-artifact-download",
          Number(artifactId) === prepared.payloadMetadata.id
            ? prepared.payloadArchive
            : prepared.recordArchive,
        )
      },
      async getAttestations() {
        discoveryCalls += 1
        return present(
          "attestations",
          Array.from({ length: remoteCount }, (_unused, index) => ({
            id: index + 1,
          })),
        )
      },
      async downloadAttestationBundle() {
        downloadCalls += 1
        throw new Error("remote attestation transport must not be consumed")
      },
    })

    const { observation, diagnostics } = await observeProductionCandidate({
      terminalRecordRef: "HEAD",
      candidate: candidate(),
      inventory: inventory(),
      marker: MARKER,
      git: gitReader(),
      github,
      npm: npmReader(),
    })

    assert.deepEqual(diagnostics, [])
    assert.equal(discoveryCalls, 0)
    assert.equal(downloadCalls, 0)
    assert.equal(observation.artifacts.status, "prepared")
    assert.ok(observation.inventory.packages.every((pkg) => pkg.attestationSha256 === null))
    const plan = planRelease({
      candidate: candidate(),
      observation,
      mode: "controller",
    })
    assert.equal(plan.state, "ARTIFACTS_PREPARED")
    assert.equal(plan.nextTransition, "attest-artifacts")
    assert.deepEqual(plan.conflicts, [])
  }
})

test("production observation permits replacement of an orphaned pre-escrow payload", async () => {
  const orphaned = preparedArtifactFixture({
    artifactId: 90,
    prepareRunId: 190,
    recordId: 91,
  })
  const github = githubReader({
    async listActionsArtifacts() {
      return present("actions-artifacts", [orphaned.payloadMetadata])
    },
    async getActionsRunAttempt({ runId }) {
      assert.equal(runId, 190)
      return present("actions-run-attempt", prepareRun({ id: 190 }))
    },
    async listActionsRunArtifacts({ runId }) {
      assert.equal(runId, 190)
      return present("actions-run-artifacts", [orphaned.payloadMetadata])
    },
    async downloadActionsArtifact({ artifactId }) {
      assert.equal(artifactId, orphaned.payloadMetadata.id)
      return binary("actions-artifact-download", orphaned.payloadArchive)
    },
  })

  const { observation, diagnostics } = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: gitReader(),
    github,
    npm: npmReader(),
  })

  assert.deepEqual(diagnostics, [])
  assert.equal(observation.artifacts.status, "absent")
  assert.ok(observation.inventory.packages.every((pkg) => pkg.tarballSha256 === null))
  const plan = planRelease({
    candidate: candidate(),
    observation,
    mode: "controller",
  })
  assert.equal(plan.state, "CANDIDATE_TAGGED")
  assert.equal(plan.nextTransition, "prepare-artifacts")
  assert.deepEqual(plan.conflicts, [])
})

test("production observation permits replacement after an expired payload proves no handoff", async () => {
  const orphaned = preparedArtifactFixture({
    artifactId: 90,
    prepareRunId: 190,
    recordId: 91,
  })
  const expired = { ...orphaned.payloadMetadata, expired: true }
  const github = githubReader({
    async listActionsArtifacts() {
      return present("actions-artifacts", [expired])
    },
    async listActionsRunArtifacts({ runId }) {
      assert.equal(runId, 190)
      return present("actions-run-artifacts", [expired])
    },
    async downloadActionsArtifact() {
      throw new Error("expired orphan bytes must not be downloaded")
    },
  })

  const { observation, diagnostics } = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: gitReader(),
    github,
    npm: npmReader(),
  })

  assert.deepEqual(diagnostics, [])
  assert.equal(observation.artifacts.status, "absent")
  const plan = planRelease({
    candidate: candidate(),
    observation,
    mode: "controller",
  })
  assert.equal(plan.state, "CANDIDATE_TAGGED")
  assert.equal(plan.nextTransition, "prepare-artifacts")
})

test("production observation rejects a live replacement mixed with a different expired handoff", async () => {
  const replacement = preparedArtifactFixture()
  const expiredFixture = preparedArtifactFixture({
    artifactId: 90,
    prepareRunId: 190,
    recordId: 91,
  })
  const expired = { ...expiredFixture.payloadMetadata, expired: true }
  const conflictingRecord = {
    ...expiredFixture.record,
    manifestSha256: "f".repeat(64),
  }
  const conflictingRecordBytes = canonicalReleaseRecordBytes(conflictingRecord)
  const conflictingArchive = storedZip([
    { name: "release-record.json", bytes: conflictingRecordBytes },
  ])
  const conflictingMetadata = {
    ...expiredFixture.recordMetadata,
    digest: `sha256:${digest(conflictingArchive)}`,
  }
  const github = githubReader({
    async listActionsArtifacts() {
      return present("actions-artifacts", [expired, replacement.payloadMetadata])
    },
    async getActionsRunAttempt({ runId }) {
      return present("actions-run-attempt", prepareRun({ id: runId }))
    },
    async listActionsRunArtifacts({ runId }) {
      return present(
        "actions-run-artifacts",
        runId === 190
          ? [expired, conflictingMetadata]
          : [replacement.payloadMetadata, replacement.recordMetadata],
      )
    },
    async downloadActionsArtifact({ artifactId }) {
      const archives = new Map([
        [conflictingMetadata.id, conflictingArchive],
        [replacement.payloadMetadata.id, replacement.payloadArchive],
        [replacement.recordMetadata.id, replacement.recordArchive],
      ])
      return binary("actions-artifact-download", archives.get(Number(artifactId)))
    },
  })

  const { observation, diagnostics } = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: gitReader(),
    github,
    npm: npmReader(),
  })

  assert.equal(observation.artifacts.status, "ambiguous")
  assert.ok(diagnostics.some((entry) => entry.code === "EXPIRED_HANDOFF_CONFLICT"))
})

test("production observation never accepts a noncanonical release-record handoff name", async () => {
  const orphaned = preparedArtifactFixture()
  const disguised = {
    ...orphaned.recordMetadata,
    id: 102,
    name: "unrelated-output",
  }
  const github = githubReader({
    async listActionsArtifacts() {
      return present("actions-artifacts", [orphaned.payloadMetadata])
    },
    async getActionsRunAttempt() {
      return present("actions-run-attempt", prepareRun())
    },
    async listActionsRunArtifacts() {
      return present("actions-run-artifacts", [orphaned.payloadMetadata, disguised])
    },
    async downloadActionsArtifact({ artifactId }) {
      assert.equal(artifactId, orphaned.payloadMetadata.id)
      return binary("actions-artifact-download", orphaned.payloadArchive)
    },
  })

  const { observation, diagnostics } = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: gitReader(),
    github,
    npm: npmReader(),
  })

  assert.deepEqual(diagnostics, [])
  assert.equal(observation.artifacts.status, "absent")
})

test("production observation rejects duplicate canonical release-record handoffs", async () => {
  const prepared = preparedArtifactFixture()
  const duplicate = { ...prepared.recordMetadata, id: 102 }
  const github = githubReader({
    async listActionsArtifacts() {
      return present("actions-artifacts", [prepared.payloadMetadata])
    },
    async getActionsRunAttempt() {
      return present("actions-run-attempt", prepareRun())
    },
    async listActionsRunArtifacts() {
      return present("actions-run-artifacts", [
        prepared.payloadMetadata,
        prepared.recordMetadata,
        duplicate,
      ])
    },
    async downloadActionsArtifact({ artifactId }) {
      assert.equal(artifactId, prepared.payloadMetadata.id)
      return binary("actions-artifact-download", prepared.payloadArchive)
    },
  })

  const { observation, diagnostics } = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: gitReader(),
    github,
    npm: npmReader(),
  })

  assert.equal(observation.artifacts.status, "ambiguous")
  assert.ok(diagnostics.some((entry) => entry.code === "RELEASE_RECORD_HANDOFF_AMBIGUOUS"))
})

test("production observation correlates one replacement handoff despite an older orphan", async () => {
  const orphaned = preparedArtifactFixture({
    artifactId: 90,
    prepareRunId: 190,
    recordId: 91,
  })
  const replacement = preparedArtifactFixture()
  const github = githubReader({
    async listActionsArtifacts() {
      return present("actions-artifacts", [orphaned.payloadMetadata, replacement.payloadMetadata])
    },
    async getActionsRunAttempt({ runId }) {
      return present("actions-run-attempt", prepareRun({ id: runId }))
    },
    async listActionsRunArtifacts({ runId }) {
      return present(
        "actions-run-artifacts",
        runId === 190
          ? [orphaned.payloadMetadata]
          : [replacement.payloadMetadata, replacement.recordMetadata],
      )
    },
    async downloadActionsArtifact({ artifactId }) {
      const archives = new Map([
        [orphaned.payloadMetadata.id, orphaned.payloadArchive],
        [replacement.payloadMetadata.id, replacement.payloadArchive],
        [replacement.recordMetadata.id, replacement.recordArchive],
      ])
      return binary("actions-artifact-download", archives.get(Number(artifactId)))
    },
  })

  const { observation, diagnostics } = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: gitReader(),
    github,
    npm: npmReader(),
  })

  assert.deepEqual(diagnostics, [])
  assert.equal(observation.artifacts.status, "prepared")
  assert.equal(observation.artifacts.releaseRecordAsset.sha256, replacement.recordSha256)
  const plan = planRelease({
    candidate: candidate(),
    observation,
    mode: "controller",
  })
  assert.equal(plan.state, "ARTIFACTS_PREPARED")
  assert.equal(plan.nextTransition, "attest-artifacts")
})

test("production observation rejects a prepared artifact from a mixed workflow run", async () => {
  const prepared = preparedArtifactFixture()
  const github = githubReader({
    async listActionsArtifacts() {
      return present("actions-artifacts", [prepared.payloadMetadata])
    },
    async getActionsRunAttempt() {
      return present("actions-run-attempt", {
        ...prepareRun(),
        path: ".github/workflows/ci.yml",
        head_branch: "main",
      })
    },
    async listActionsRunArtifacts() {
      throw new Error("mixed prepare-run identity must block before handoff discovery")
    },
    async downloadActionsArtifact({ artifactId }) {
      assert.equal(artifactId, prepared.payloadMetadata.id)
      return binary("actions-artifact-download", prepared.payloadArchive)
    },
  })

  const { observation, diagnostics } = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: gitReader(),
    github,
    npm: npmReader(),
  })

  assert.equal(observation.artifacts.status, "ambiguous")
  assert.ok(diagnostics.some((entry) => entry.code === "PREPARE_RUN_IDENTITY_MISMATCH"))
})

test("production observation rejects live prepared evidence from a pull-request run", async () => {
  const prepared = preparedArtifactFixture()
  const github = githubReader({
    async listActionsArtifacts() {
      return present("actions-artifacts", [prepared.payloadMetadata])
    },
    async getActionsRunAttempt() {
      return present("actions-run-attempt", {
        ...prepareRun(),
        event: "pull_request",
      })
    },
    async listActionsRunArtifacts() {
      throw new Error("invalid prepare-run event must block before handoff discovery")
    },
    async downloadActionsArtifact({ artifactId }) {
      assert.equal(artifactId, prepared.payloadMetadata.id)
      return binary("actions-artifact-download", prepared.payloadArchive)
    },
  })

  const { observation, diagnostics } = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: gitReader(),
    github,
    npm: npmReader(),
  })

  assert.equal(observation.artifacts.status, "ambiguous")
  assert.ok(diagnostics.some((entry) => entry.code === "PREPARE_RUN_IDENTITY_MISMATCH"))
})

test("production observation rejects retained prepared evidence from a pull-request run", async () => {
  const prepared = preparedArtifactFixture()
  const expired = { ...prepared.payloadMetadata, expired: true }
  const github = githubReader({
    async listActionsArtifacts() {
      return present("actions-artifacts", [expired])
    },
    async getActionsRunAttempt() {
      return present("actions-run-attempt", {
        ...prepareRun(),
        event: "pull_request",
      })
    },
    async listActionsRunArtifacts() {
      return present("actions-run-artifacts", [expired, prepared.recordMetadata])
    },
    async downloadActionsArtifact({ artifactId }) {
      assert.equal(artifactId, prepared.recordMetadata.id)
      return binary("actions-artifact-download", prepared.recordArchive)
    },
  })

  const { observation, diagnostics } = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: gitReader(),
    github,
    npm: npmReader(),
  })

  assert.equal(observation.artifacts.status, "ambiguous")
  assert.ok(diagnostics.some((entry) => entry.code === "PREPARE_RUN_IDENTITY_MISMATCH"))
})

test("production observation binds a prepared manifest to the exact successful CI run", async () => {
  const prepared = preparedArtifactFixture({
    ci: { workflow: "CI", runId: 31, runAttempt: 2 },
  })
  const github = githubReader({
    async listActionsArtifacts() {
      return present("actions-artifacts", [prepared.payloadMetadata])
    },
    async getActionsRunAttempt() {
      return present("actions-run-attempt", prepareRun())
    },
    async listActionsRunArtifacts() {
      return present("actions-run-artifacts", [prepared.payloadMetadata, prepared.recordMetadata])
    },
    async downloadActionsArtifact({ artifactId }) {
      return binary(
        "actions-artifact-download",
        Number(artifactId) === prepared.payloadMetadata.id
          ? prepared.payloadArchive
          : prepared.recordArchive,
      )
    },
  })

  const { observation, diagnostics } = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: gitReader(),
    github,
    npm: npmReader(),
  })

  assert.equal(observation.artifacts.status, "ambiguous")
  assert.ok(
    diagnostics.some((entry) => entry.code === "MANIFEST_CI_IDENTITY_MISMATCH"),
    JSON.stringify(diagnostics),
  )
})

test("production observation binds retained Release manifests to the exact successful CI run", async () => {
  const escrow = attestedReleaseFixture({
    ci: { workflow: "CI", runId: 31, runAttempt: 2 },
  })
  const github = releaseFixtureReader(escrow)

  const { observation, diagnostics } = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: gitReader(),
    github,
    npm: npmReader(),
  })

  assert.equal(observation.release.status, "ambiguous")
  assert.ok(diagnostics.some((entry) => entry.code === "MANIFEST_CI_IDENTITY_MISMATCH"))
})

test("production observation rejects a retained manifest sealed by a pull-request CI run", async () => {
  const escrow = attestedReleaseFixture({
    ci: { workflow: "CI", runId: 31, runAttempt: 1 },
  })
  const github = releaseFixtureReader(escrow, {
    async getActionsRunAttempt({ runId, attempt }) {
      if (Number(runId) === 31 && attempt === 1) {
        return present("actions-run-attempt", {
          ...ciRuns()[0],
          id: 31,
          head_branch: "main",
          event: "pull_request",
        })
      }
      return present("actions-run-attempt", prepareRun({ id: runId }))
    },
    async listActionsRunJobs({ runId }) {
      if (Number(runId) === 31) {
        return present("actions-run-jobs", [
          {
            id: 311,
            runAttempt: 1,
            name: "validate",
            status: "completed",
            conclusion: "success",
            startedAt: "2026-08-24T00:00:00.000Z",
            completedAt: "2026-08-24T00:01:00.000Z",
          },
        ])
      }
      return present("actions-run-jobs", [publisherJob({ startedAt: null })])
    },
  })

  const { observation, diagnostics } = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: gitReader(),
    github,
    npm: npmReader(),
  })

  assert.equal(observation.release.status, "ambiguous")
  assert.ok(
    diagnostics.some((entry) => entry.code === "MANIFEST_CI_IDENTITY_MISMATCH"),
    JSON.stringify(diagnostics),
  )
})

test("production observation partitions and binds the exact draft Release base namespace", async () => {
  const escrow = attestedReleaseFixture()
  escrow.release.tag_name = "untagged-opaque"
  const github = githubReader({
    async listActionsArtifacts() {
      return present("actions-artifacts", [])
    },
    async listReleases() {
      return present("releases", [
        {
          id: 999,
          tag_name: "untagged-unrelated",
          draft: true,
          immutable: false,
          body: `${escrow.release.body}${escrow.release.body}`,
        },
        escrow.release,
      ])
    },
    async getRelease({ releaseId }) {
      assert.equal(releaseId, escrow.release.id)
      return present("release", escrow.release)
    },
    async listReleaseAssets({ releaseId }) {
      assert.equal(releaseId, escrow.release.id)
      return present("release-assets", escrow.assets)
    },
    async downloadReleaseAsset({ assetId }) {
      const bytes = escrow.bytesById.get(Number(assetId))
      assert.ok(bytes)
      return {
        status: "PRESENT",
        operation: "release-asset-download",
        httpStatus: 200,
        code: null,
        contentBase64: bytes.toString("base64"),
      }
    },
  })

  const { observation, diagnostics } = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: gitReader(),
    github,
    npm: npmReader(),
    attestations: attestationVerifier([]),
  })

  assert.deepEqual(diagnostics, [])
  assert.equal(observation.release.status, "draft")
  assert.equal(observation.release.bodySha256, digest(Buffer.from(escrow.release.body)))
  assert.equal(observation.release.assets.length, 45)
  assert.equal(observation.escrow.status, "present")
  assert.equal(observation.artifacts.status, "attested")
  assert.ok(observation.inventory.packages.every((pkg) => pkg.attestationSha256 !== null))
  const plan = planRelease({
    candidate: candidate(),
    observation,
    mode: "controller",
  })
  assert.equal(plan.state, "CANDIDATE_ESCROWED")
  assert.equal(plan.nextTransition, "publish-npm-packages")
  assert.deepEqual(plan.conflicts, [])
})

test("production observation fails closed on duplicate marker-backed draft Releases", async () => {
  const escrow = attestedReleaseFixture()
  escrow.release.tag_name = "untagged-opaque"
  const duplicate = { ...escrow.release, id: escrow.release.id + 1 }
  let exactReads = 0
  const github = githubReader({
    async listActionsArtifacts() {
      return present("actions-artifacts", [])
    },
    async listReleases() {
      return present("releases", [escrow.release, duplicate])
    },
    async getRelease() {
      exactReads += 1
      throw new Error("ambiguous drafts must fail before an exact Release read")
    },
  })

  const { observation, diagnostics } = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: gitReader(),
    github,
    npm: npmReader(),
  })

  assert.equal(exactReads, 0)
  assert.equal(observation.release.status, "ambiguous")
  assert.ok(diagnostics.some((entry) => entry.code === "RELEASE_IDENTITY_AMBIGUOUS"))
})

test("production observation rejects a retained attestation winner without its exact Actions run", async () => {
  const escrow = attestedReleaseFixture()
  const github = releaseFixtureReader(escrow, {
    async getActionsRunAttempt({ runId }) {
      assert.equal(runId, escrow.marker.attestationSet.workflowRunId)
      return present("actions-run-attempt", prepareRun({ id: 999 }))
    },
    async listActionsRunJobs({ runId }) {
      assert.equal(runId, escrow.marker.attestationSet.workflowRunId)
      return present("actions-run-jobs", [publisherJob({ startedAt: null })])
    },
  })

  const { observation, diagnostics } = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: gitReader(),
    github,
    npm: npmReader(),
    attestations: attestationVerifier([]),
  })

  assert.equal(observation.release.status, "ambiguous")
  assert.ok(diagnostics.some((entry) => entry.code === "RELEASE_ATTESTATION_RUN_IDENTITY_MISMATCH"))
})

test("production observation keeps exact durable escrow after attestation run retention", async () => {
  const escrow = attestedReleaseFixture()
  const github = releaseFixtureReader(escrow, {
    async getActionsRunAttempt() {
      return envelope("AMBIGUOUS", "actions-run-attempt", 404, "NOT_FOUND")
    },
    async listActionsRunJobs() {
      return envelope("AMBIGUOUS", "actions-run-jobs", 404, "NOT_FOUND")
    },
  })

  const { observation, diagnostics } = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: gitReader(),
    github,
    npm: npmReader(),
    attestations: attestationVerifier([]),
  })

  assert.deepEqual(diagnostics, [])
  assert.equal(observation.release.status, "draft")
  assert.equal(observation.artifacts.status, "attested")
  assert.equal(observation.escrow.status, "present")
})

test("production observation rejects self-consistent escrow and terminal bundles without cryptographic proof", async () => {
  for (const retained of [attestedReleaseFixture(), auditedReleaseFixture()]) {
    const github = githubReader({
      async listReleases() {
        return present("releases", [retained.release])
      },
      async getRelease({ releaseId }) {
        assert.equal(releaseId, retained.release.id)
        return present("release", retained.release)
      },
      async listReleaseAssets() {
        return present("release-assets", retained.assets)
      },
      async downloadReleaseAsset({ assetId }) {
        return binary("release-asset-download", retained.bytesById.get(Number(assetId)))
      },
    })

    const { observation, diagnostics } = await observeProductionCandidate({
      terminalRecordRef: "HEAD",
      candidate: candidate(),
      inventory: inventory(),
      marker: MARKER,
      git: gitReader(),
      github,
      npm: npmReader(),
      attestations: attestationVerifier([], "INVALID"),
    })

    assert.equal(observation.release.status, "ambiguous")
    assert.ok(diagnostics.some((entry) => entry.code === "RELEASE_CONTENT_INVALID"))
    assert.equal(
      planRelease({ candidate: candidate(), observation, mode: "controller" }).disposition,
      "blocked",
    )
  }
})

test("production observation rejects 128 oversized audit assets before downloading any asset", async () => {
  const audited = auditedReleaseFixture()
  const oversized = Array.from({ length: 128 }, (_, index) => ({
    id: 10_000 + index,
    name: `audit-attempt-${10_000 + index}-1.json`,
    digest: `sha256:${String(index).padStart(64, "0")}`,
    size: 1024 * 1024 + 1,
  }))
  let downloads = 0
  const github = githubReader({
    async listReleases() {
      return present("releases", [audited.release])
    },
    async getRelease({ releaseId }) {
      assert.equal(releaseId, audited.release.id)
      return present("release", audited.release)
    },
    async listReleaseAssets() {
      return present("release-assets", [...audited.assets.slice(0, 45), ...oversized])
    },
    async downloadReleaseAsset() {
      downloads += 1
      throw new Error("oversized metadata must block before download")
    },
  })

  const { observation, diagnostics } = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: gitReader(),
    github,
    npm: npmReader(),
  })

  assert.equal(downloads, 0)
  assert.equal(observation.release.status, "ambiguous")
  assert.ok(diagnostics.some((entry) => entry.code === "RELEASE_ASSET_SIZE_LIMIT_EXCEEDED"))
})

test("production observation requires the canonical main Release target", async () => {
  const escrow = attestedReleaseFixture()
  const offTarget = {
    ...escrow,
    release: { ...escrow.release, target_commitish: "release-controller-temp" },
  }
  const github = releaseFixtureReader(offTarget)

  const { observation, diagnostics } = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: gitReader(),
    github,
    npm: npmReader(),
    attestations: attestationVerifier([]),
  })

  assert.equal(observation.release.status, "ambiguous")
  assert.ok(diagnostics.some((entry) => entry.code === "RELEASE_IDENTITY_INVALID"))
})

test("production observation uses durable escrow after exact Actions retention expiry", async () => {
  const escrow = attestedReleaseFixture()
  const prepared = preparedArtifactFixture()
  const expired = { ...prepared.payloadMetadata, expired: true }
  const github = githubReader({
    async listActionsArtifacts() {
      return present("actions-artifacts", [expired])
    },
    async downloadActionsArtifact() {
      throw new Error("expired Actions bytes must not be downloaded")
    },
    async listReleases() {
      return present("releases", [escrow.release])
    },
    async getRelease({ releaseId }) {
      assert.equal(releaseId, escrow.release.id)
      return present("release", escrow.release)
    },
    async listReleaseAssets() {
      return present("release-assets", escrow.assets)
    },
    async downloadReleaseAsset({ assetId }) {
      return binary("release-asset-download", escrow.bytesById.get(Number(assetId)))
    },
  })

  const { observation, diagnostics } = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: gitReader(),
    github,
    npm: npmReader(),
    attestations: attestationVerifier([]),
  })

  assert.deepEqual(diagnostics, [])
  assert.equal(observation.artifacts.status, "attested")
  assert.equal(observation.escrow.status, "present")
  const plan = planRelease({
    candidate: candidate(),
    observation,
    mode: "controller",
  })
  assert.equal(plan.state, "CANDIDATE_ESCROWED")
  assert.equal(plan.nextTransition, "publish-npm-packages")
  assert.deepEqual(plan.conflicts, [])

  const unrecoverable = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: gitReader(),
    github: githubReader({
      async listActionsArtifacts() {
        return present("actions-artifacts", [expired])
      },
    }),
    npm: npmReader(),
  })
  assert.ok(
    unrecoverable.diagnostics.some((entry) => entry.code === "RELEASE_RECORD_HANDOFF_AMBIGUOUS"),
  )
  assert.equal(unrecoverable.observation.artifacts.status, "ambiguous")
  assert.equal(
    planRelease({
      candidate: candidate(),
      observation: unrecoverable.observation,
      mode: "controller",
    }).disposition,
    "blocked",
  )

  const malformed = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: gitReader(),
    github: githubReader({
      async listActionsArtifacts() {
        return present("actions-artifacts", [{ ...expired, workflow_run: { id: 200 } }])
      },
    }),
    npm: npmReader(),
  })
  assert.ok(
    malformed.diagnostics.some((entry) => entry.code === "ACTIONS_ARTIFACT_METADATA_INVALID"),
  )
  assert.equal(malformed.observation.artifacts.status, "ambiguous")
})

test("production observation preserves the prepared-to-attested phase boundary without synthesizing an attestation digest", async () => {
  for (const retainedNames of [
    [],
    [packageEntry(CANONICAL_RELEASE_PACKAGE_ORDER[0]).filename],
    "all",
  ]) {
    const attaching = attachingReleaseFixture(retainedNames)
    const prepared = attaching.prepared
    const github = githubReader({
      async listActionsArtifacts() {
        return present("actions-artifacts", [prepared.payloadMetadata])
      },
      async getActionsRunAttempt() {
        return present("actions-run-attempt", prepareRun())
      },
      async listActionsRunArtifacts() {
        return present("actions-run-artifacts", [prepared.payloadMetadata, prepared.recordMetadata])
      },
      async downloadActionsArtifact({ artifactId }) {
        return binary(
          "actions-artifact-download",
          Number(artifactId) === prepared.payloadMetadata.id
            ? prepared.payloadArchive
            : prepared.recordArchive,
        )
      },
      async listReleases() {
        return present("releases", [attaching.release])
      },
      async getRelease({ releaseId }) {
        assert.equal(releaseId, attaching.release.id)
        return present("release", attaching.release)
      },
      async listReleaseAssets() {
        return present("release-assets", attaching.assets)
      },
      async downloadReleaseAsset({ assetId }) {
        return binary("release-asset-download", attaching.bytesById.get(Number(assetId)))
      },
    })

    const { observation, diagnostics } = await observeProductionCandidate({
      terminalRecordRef: "HEAD",
      candidate: candidate(),
      inventory: inventory(),
      marker: MARKER,
      git: gitReader(),
      github,
      npm: npmReader(),
      attestations: attestationVerifier([]),
    })

    assert.deepEqual(diagnostics, [])
    assert.equal(observation.escrow.status, "absent")
    const plan = planRelease({
      candidate: candidate(),
      observation,
      mode: "controller",
    })
    assert.deepEqual(plan.conflicts, [])
    if (retainedNames === "all") {
      assert.equal(observation.artifacts.status, "attested")
      assert.ok(observation.inventory.packages.every((pkg) => pkg.attestationSha256 !== null))
      assert.equal(plan.state, "ARTIFACTS_ATTESTED")
      assert.equal(plan.nextTransition, "escrow-candidate")
    } else {
      assert.equal(observation.artifacts.status, "prepared")
      assert.ok(observation.inventory.packages.every((pkg) => pkg.attestationSha256 === null))
      assert.equal(plan.state, "ARTIFACTS_PREPARED")
      assert.equal(plan.nextTransition, "attest-artifacts")
    }
  }
})

test("production observation accepts npm presence only through exact tarball and official audit evidence", async () => {
  const escrow = attestedReleaseFixture()
  const verified = []
  let disposed = false
  const github = githubReader({
    async listReleases() {
      return present("releases", [escrow.release])
    },
    async getRelease({ releaseId }) {
      assert.equal(releaseId, escrow.release.id)
      return present("release", escrow.release)
    },
    async listReleaseAssets() {
      return present("release-assets", escrow.assets)
    },
    async downloadReleaseAsset({ assetId }) {
      return binary("release-asset-download", escrow.bytesById.get(Number(assetId)))
    },
  })
  const entries = new Map(escrow.manifest.packages.map((pkg) => [pkg.name, pkg]))
  const npm = npmReader({
    async observePackageVersion({ name, version }) {
      const entry = entries.get(name)
      return {
        status: "PRESENT",
        operation: "package-version",
        httpStatus: 200,
        code: null,
        package: {
          name,
          version,
          tarballUrl: npmTarballUrl(name, version),
          shasum: "1".repeat(40),
          integrity: entry.npmIntegrity,
          distTags: { latest: version },
          latest: version,
        },
      }
    },
    async downloadRegistryTarball({ tarballUrl }) {
      const entry = escrow.manifest.packages.find(
        (pkg) => tarballUrl === npmTarballUrl(pkg.name, pkg.version),
      )
      assert.ok(entry)
      return {
        status: "PRESENT",
        operation: "package-tarball",
        httpStatus: 200,
        code: null,
        tarball: {
          url: tarballUrl,
          size: entry.size,
          sha1: "1".repeat(40),
          sha256: entry.sha256,
          sha512: entry.sha512,
          contentBase64: packageBytes(entry.name).toString("base64"),
        },
      }
    },
  })

  const { observation, diagnostics, recovery } = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: gitReader(),
    github,
    npm,
    attestations: attestationVerifier([]),
    npmAuditFactory: {
      async create() {
        return {
          async verifyPackage({ entry, candidate: identity }) {
            assert.equal(identity.commitSha, COMMIT_SHA)
            verified.push(entry.name)
            return {
              status: "verified",
              signature: {
                status: "valid",
                verifier: "npm-audit-signatures@11.17.0",
              },
              provenance: {
                predicateType: "https://slsa.dev/provenance/v1",
                workflow: ".github/workflows/release.yml",
                commitSha: COMMIT_SHA,
                repository: "https://github.com/cacheplane/b4run",
                ref: `refs/tags/v${VERSION}`,
              },
            }
          },
          async dispose() {
            disposed = true
          },
        }
      },
    },
    includeRecovery: true,
  })

  assert.deepEqual(diagnostics, [])
  assert.deepEqual(verified.sort(), [...CANONICAL_RELEASE_PACKAGE_ORDER].sort())
  assert.equal(disposed, true)
  assert.ok(observation.registry.packages.every((pkg) => pkg.status === "present"))
  assert.ok(observation.registry.packages.every((pkg) => pkg.signature.status === "valid"))
  assert.equal(recovery.npmEvidence.status, "NPM_COMPLETE")
  assert.equal(recovery.npmEvidence.packages.length, CANONICAL_RELEASE_PACKAGE_ORDER.length)
  assert.equal(recovery.npmEvidence.manifestSha256, escrow.marker.manifestSha256)
  const plan = planRelease({
    candidate: candidate(),
    observation,
    mode: "controller",
  })
  assert.equal(plan.state, "NPM_COMPLETE")
  assert.equal(plan.nextTransition, "reconcile-npm-evidence")
  assert.deepEqual(plan.conflicts, [])
})

test("production observation preserves historical B4 receipt order after topology changes", async () => {
  const escrow = npmCompletedReleaseFixture({ packageOrder: HISTORICAL_B4_RELEASE_PACKAGE_ORDER })
  const npmFixture = publishedNpmFixture(escrow.manifest)
  const create = npmFixture.npmAuditFactory.create
  npmFixture.npmAuditFactory.create = async () => ({
    ...(await create()),
    async verifyPackages() {
      assert.fail("draft observations require individual proofs")
    },
  })
  const { observation, diagnostics, recovery } = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: gitReader(),
    github: releaseFixtureReader(escrow),
    npm: npmFixture.npm,
    npmAuditFactory: npmFixture.npmAuditFactory,
    attestations: attestationVerifier([]),
    includeRecovery: true,
  })
  assert.deepEqual(diagnostics, [])
  assert.deepEqual(
    recovery.npmEvidence.packages.map((entry) => entry.name),
    HISTORICAL_B4_RELEASE_PACKAGE_ORDER,
  )
  assert.equal(recovery.npmEvidence.manifestSha256, escrow.marker.manifestSha256)
  const plan = planRelease({ candidate: candidate(), observation, mode: "controller" })
  assert.equal(plan.state, "RELEASE_DRAFT_COMPLETE")
  assert.equal(plan.nextTransition, "run-release-smokes")
  assert.deepEqual(plan.conflicts, [])
})

test("production observation rejects a marker whose npm evidence digest does not match public npm", async () => {
  const escrow = attestedReleaseFixture()
  const marker = {
    ...escrow.marker,
    revision: 3,
    phase: "NPM_COMPLETE",
    npmEvidenceSha256: "f".repeat(64),
  }
  const fixture = {
    ...escrow,
    marker,
    release: {
      ...escrow.release,
      body: canonicalReleaseBody({ marker, manifest: null }),
    },
  }
  const npmFixture = publishedNpmFixture(escrow.manifest)

  const { observation, diagnostics } = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: gitReader(),
    github: releaseFixtureReader(fixture),
    npm: npmFixture.npm,
    npmAuditFactory: npmFixture.npmAuditFactory,
    attestations: attestationVerifier([]),
  })

  assert.equal(observation.release.status, "ambiguous")
  assert.ok(diagnostics.some((entry) => entry.code === "NPM_EVIDENCE_DIGEST_MISMATCH"))
})

test("production observation resumes a markerless partial smoke receipt set from NPM_COMPLETE", async () => {
  const fixture = npmCompletedReleaseFixture({ smokeReceiptCount: 2 })
  const npmFixture = publishedNpmFixture(fixture.manifest)

  const { observation, diagnostics } = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: gitReader(),
    github: releaseFixtureReader(fixture),
    npm: npmFixture.npm,
    npmAuditFactory: npmFixture.npmAuditFactory,
    attestations: attestationVerifier([]),
  })

  assert.deepEqual(diagnostics, [])
  assert.deepEqual(
    observation.smokes.map(({ name, status, workflowRunId, runAttempt }) => ({
      name,
      status,
      workflowRunId,
      runAttempt,
    })),
    REQUIRED_RELEASE_SMOKE_LANES.map((name) => ({
      name,
      status: "pending",
      workflowRunId: null,
      runAttempt: null,
    })),
  )
  const partialNames = new Set(fixture.markerlessSmokeAssets.map((asset) => asset.name))
  assert.ok(
    observation.release.assets
      .filter((asset) => partialNames.has(asset.name))
      .every((asset) => asset.status === "matching"),
  )
  const plan = planRelease({
    candidate: candidate(),
    observation,
    mode: "controller",
  })
  assert.equal(plan.state, "RELEASE_DRAFT_COMPLETE")
  assert.equal(plan.nextTransition, "run-release-smokes")
  assert.deepEqual(plan.conflicts, [])
})

test("production observation verifies the exact durable five-lane receipt set for SMOKES_COMPLETE", async () => {
  const fixture = smokeCompletedReleaseFixture()
  const npmFixture = publishedNpmFixture(fixture.manifest)

  const { observation, diagnostics } = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: gitReader(),
    github: releaseFixtureReader(fixture),
    npm: npmFixture.npm,
    npmAuditFactory: npmFixture.npmAuditFactory,
    attestations: attestationVerifier([]),
  })

  assert.deepEqual(diagnostics, [])
  assert.deepEqual(
    observation.smokes,
    REQUIRED_RELEASE_SMOKE_LANES.map((name) => ({
      name,
      status: "passed",
      version: VERSION,
      commitSha: COMMIT_SHA,
      manifestSha256: fixture.marker.manifestSha256,
      workflowRunId: fixture.marker.smoke.workflowRunId,
      runAttempt: fixture.marker.smoke.runAttempt,
    })),
  )
  const plan = planRelease({
    candidate: candidate(),
    observation,
    mode: "controller",
  })
  assert.equal(plan.state, "SMOKES_COMPLETE")
  assert.equal(plan.nextTransition, "dispatch-release-audit")
  assert.deepEqual(plan.conflicts, [])
})

test("production observation fails closed on marker-selected smoke receipt byte, digest, or identity drift", async () => {
  const cases = [
    [
      "bytes",
      (fixture) => {
        const asset = fixture.assets.find((entry) => entry.id === 3_000)
        const bytes = Buffer.from(fixture.bytesById.get(asset.id))
        bytes[0] ^= 1
        fixture.bytesById.set(asset.id, bytes)
      },
      "SMOKE_RECEIPT_UNREADABLE",
    ],
    [
      "digest",
      (fixture) => {
        const asset = fixture.assets.find((entry) => entry.id === 3_000)
        asset.digest = `sha256:${"f".repeat(64)}`
      },
      "SMOKE_RECEIPT_SET_MISMATCH",
    ],
    [
      "identity",
      (fixture) => {
        const asset = fixture.assets.find((entry) => entry.id === 3_000)
        const bytes = canonicalSmokeResultBytes({
          schemaVersion: 1,
          lane: "metadata",
          version: VERSION,
          commitSha: COMMIT_SHA,
          manifestSha256: fixture.marker.manifestSha256,
          workflowRunId: 401,
          runAttempt: 1,
          startedAt: "2026-08-25T08:00:00.000Z",
          finishedAt: "2026-08-25T08:01:00.000Z",
          checks: [
            {
              name: "published-artifacts",
              conclusion: "success",
              detail: "exact",
            },
          ],
          conclusion: "success",
        })
        const receiptSha256 = digest(bytes)
        const smoke = {
          ...fixture.marker.smoke,
          artifacts: fixture.marker.smoke.artifacts.map((entry, index) =>
            index === 0 ? { ...entry, receiptSha256 } : entry,
          ),
          receiptAssets: fixture.marker.smoke.receiptAssets.map((entry, index) =>
            index === 0 ? { ...entry, receiptSha256 } : entry,
          ),
        }
        fixture.marker = { ...fixture.marker, smoke }
        fixture.release.body = canonicalReleaseBody({
          marker: fixture.marker,
          manifest: null,
        })
        asset.digest = `sha256:${receiptSha256}`
        asset.size = bytes.byteLength
        fixture.bytesById.set(asset.id, bytes)
      },
      "SMOKE_RECEIPT_IDENTITY_MISMATCH",
    ],
  ]
  for (const [label, mutate, expectedCode] of cases) {
    const fixture = smokeCompletedReleaseFixture()
    mutate(fixture)
    const npmFixture = publishedNpmFixture(fixture.manifest)
    const { observation, diagnostics } = await observeProductionCandidate({
      terminalRecordRef: "HEAD",
      candidate: candidate(),
      inventory: inventory(),
      marker: MARKER,
      git: gitReader(),
      github: releaseFixtureReader(fixture),
      npm: npmFixture.npm,
      npmAuditFactory: npmFixture.npmAuditFactory,
      attestations: attestationVerifier([]),
    })
    assert.equal(observation.release.status, "ambiguous", label)
    assert.ok(
      diagnostics.some(({ code }) => code === expectedCode),
      label,
    )
    const plan = planRelease({
      candidate: candidate(),
      observation,
      mode: "controller",
    })
    assert.equal(plan.nextTransition, null, label)
    assert.ok(plan.conflicts.length > 0, label)
  }
})

test("production observation rejects a marker-bound smoke namespace with an extra or missing receipt", async () => {
  for (const variant of ["extra", "missing"]) {
    const fixture = smokeCompletedReleaseFixture()
    if (variant === "missing") {
      fixture.assets = fixture.assets.filter((asset) => asset.id !== 3_000)
    } else {
      const bytes = canonicalSmokeResultBytes({
        schemaVersion: 1,
        lane: "metadata",
        version: VERSION,
        commitSha: COMMIT_SHA,
        manifestSha256: fixture.marker.manifestSha256,
        workflowRunId: 401,
        runAttempt: 1,
        startedAt: "2026-08-25T09:00:00.000Z",
        finishedAt: "2026-08-25T09:01:00.000Z",
        checks: [
          {
            name: "published-artifacts",
            conclusion: "success",
            detail: "exact",
          },
        ],
        conclusion: "success",
      })
      fixture.assets.push({
        id: 3_999,
        name: "smoke-result-metadata-401-1.json",
        digest: `sha256:${digest(bytes)}`,
        size: bytes.byteLength,
      })
      fixture.bytesById.set(3_999, bytes)
    }
    const npmFixture = publishedNpmFixture(fixture.manifest)
    const { observation, diagnostics } = await observeProductionCandidate({
      terminalRecordRef: "HEAD",
      candidate: candidate(),
      inventory: inventory(),
      marker: MARKER,
      git: gitReader(),
      github: releaseFixtureReader(fixture),
      npm: npmFixture.npm,
      npmAuditFactory: npmFixture.npmAuditFactory,
      attestations: attestationVerifier([]),
    })
    assert.equal(observation.release.status, "ambiguous", variant)
    assert.ok(
      diagnostics.some(({ code }) => code === "SMOKE_RECEIPT_SET_MISMATCH"),
      variant,
    )
    const plan = planRelease({
      candidate: candidate(),
      observation,
      mode: "controller",
    })
    assert.equal(plan.nextTransition, null, variant)
    assert.ok(plan.conflicts.length > 0, variant)
  }
})

for (const mainExecutor of [false, true]) {
  test(`production observation binds terminal audit assets to exact run, attempt, jobs, and immutable Release (main=${mainExecutor})`, async () => {
    const audited = auditedReleaseFixture()
    const npmFixture = publishedNpmFixture(audited.manifest)
    let github = githubReader({
      async listReleases() {
        return present("releases", [audited.release])
      },
      async getRelease({ releaseId }) {
        assert.equal(releaseId, audited.release.id)
        return present("release", audited.release)
      },
      async listReleaseAssets() {
        return present("release-assets", audited.assets)
      },
      async downloadReleaseAsset({ assetId }) {
        return binary("release-asset-download", audited.bytesById.get(Number(assetId)))
      },
      async getActionsRunAttempt({ runId, attempt }) {
        if (runId === audited.marker.attestationSet.workflowRunId) {
          return present("actions-run-attempt", {
            ...prepareRun({ id: runId }),
            status: "completed",
            conclusion: "success",
          })
        }
        assert.equal(runId, audited.auditResult.workflowRunId)
        assert.equal(attempt, audited.auditResult.runAttempt)
        return present("actions-run-attempt", audited.run)
      },
      async listActionsRunJobs({ runId }) {
        if (runId === audited.marker.attestationSet.workflowRunId) {
          return present("actions-run-jobs", [
            {
              id: 6_001,
              runAttempt: 1,
              name: "publish-npm",
              status: "completed",
              conclusion: "success",
              startedAt: "2026-08-25T09:00:00.000Z",
              completedAt: "2026-08-25T09:10:00.000Z",
            },
          ])
        }
        assert.equal(runId, audited.auditResult.workflowRunId)
        return present("actions-run-jobs", [
          ...audited.jobs,
          {
            id: 7_003,
            runAttempt: 3,
            name: "verify",
            status: "in_progress",
            conclusion: null,
            startedAt: "2026-08-25T11:00:00.000Z",
            completedAt: null,
          },
        ])
      },
    })

    let git = gitReader()
    if (mainExecutor) {
      const fixture = auditExecutorFixture()
      fixture.authorization.candidate = {
        version: VERSION,
        commitSha: COMMIT_SHA,
        manifestSha256: audited.marker.manifestSha256,
      }
      fixture.files.set(
        `scripts/release/audit-executor-authorizations/v${VERSION}.json`,
        JSON.stringify(fixture.authorization),
      )
      audited.run.workflow_id = fixture.run.workflow_id
      audited.run.head_sha = fixture.run.head_sha
      audited.run.head_branch = "main"
      audited.run.repository = fixture.run.repository
      const originalGit = git
      git = {
        ...git,
        isAncestor: fixture.git.isAncestor,
        showFile: (request) =>
          request.ref === fixture.run.head_sha
            ? fixture.git.showFile(request)
            : originalGit.showFile(request),
      }
      const original = github
      github = {
        ...github,
        getRef: (request) =>
          request.ref === "heads/main" ? fixture.github.getRef(request) : original.getRef(request),
        listWorkflowRuns: (request) =>
          request.commitSha === fixture.run.head_sha
            ? fixture.github.listWorkflowRuns(request)
            : original.listWorkflowRuns(request),
        getActionsRunAttempt: (request) =>
          request.runId === fixture.state.ci.id
            ? fixture.github.getActionsRunAttempt(request)
            : original.getActionsRunAttempt(request),
        listActionsRunJobs: (request) =>
          request.runId === fixture.state.ci.id
            ? fixture.github.listActionsRunJobs(request)
            : original.listActionsRunJobs(request),
        getCommitCheckRuns: (request) =>
          request.commitSha === fixture.run.head_sha
            ? fixture.github.getCommitCheckRuns(request)
            : original.getCommitCheckRuns(request),
        getWorkflow: fixture.github.getWorkflow,
        compareCommits: fixture.github.compareCommits,
      }
    }

    const { observation, diagnostics, recovery } = await observeProductionCandidate({
      terminalRecordRef: "HEAD",
      candidate: candidate(),
      inventory: inventory(),
      marker: MARKER,
      git,
      github,
      npm: npmFixture.npm,
      npmAuditFactory: npmFixture.npmAuditFactory,
      attestations: attestationVerifier([]),
      includeRecovery: true,
    })

    assert.deepEqual(diagnostics, [])
    assert.equal(observation.release.status, "published")
    assert.equal(observation.release.immutable, true)
    assert.ok(observation.release.assets.every((asset) => asset.status === "matching"))
    assert.deepEqual(observation.audit, {
      status: "success",
      version: VERSION,
      commitSha: COMMIT_SHA,
      manifestSha256: audited.marker.manifestSha256,
      workflowRunId: audited.auditResult.workflowRunId,
      runAttempt: audited.auditResult.runAttempt,
      conclusion: "success",
    })
    assert.deepEqual(recovery.auditResult, audited.auditResult)
    assert.deepEqual(recovery.auditDispatch, {
      workflow: ".github/workflows/published-artifact-verify.yml",
      workflowRunId: audited.auditResult.workflowRunId,
      runUrl: `https://api.github.com/repos/cacheplane/b4run/actions/runs/${audited.auditResult.workflowRunId}`,
      htmlUrl: `https://github.com/cacheplane/b4run/actions/runs/${audited.auditResult.workflowRunId}`,
    })
    // Global selection must use this same complete authority proof, rather than
    // treating an audit-looking asset as terminal or reselecting it forever.
    await resolveProductionCandidate({
      terminalRecordRef: "HEAD",
      event: { schedule: "17 * * * *" },
      inventory: inventoryReader(),
      marker: MARKER,
      git,
      github,
      npm: npmFixture.npm,
      npmAuditFactory: npmFixture.npmAuditFactory,
      attestations: attestationVerifier([]),
      discovery: {
        async discoverManagedCandidate() {
          assert.fail("scheduled selection must not discover an exact invocation")
        },
        async discoverScheduledCandidate({ verifyTerminalPublication }) {
          assert.equal(typeof verifyTerminalPublication, "function")
          const input = {
            candidate: candidate(),
            release: audited.release,
            releaseRecord: JSON.parse(
              audited.bytesById
                .get(audited.assets.find((asset) => asset.name === "release-record.json").id)
                .toString("utf8"),
            ),
          }
          assert.equal(await verifyTerminalPublication(input), true)
          const observePackageVersion = npmFixture.npm.observePackageVersion
          npmFixture.npm.observePackageVersion = async (args) => {
            const result = await observePackageVersion(args)
            return {
              ...result,
              package: { ...result.package, latest: "0.8.30", distTags: { latest: "0.8.30" } },
            }
          }
          assert.equal(
            await verifyTerminalPublication(input),
            true,
            "newer latest preserves terminal history",
          )
          const createAudit = npmFixture.npmAuditFactory.create
          npmFixture.npmAuditFactory.create = async (...args) => {
            const verifier = await createAudit(...args)
            return {
              ...verifier,
              async verifyPackage(...inputs) {
                const result = await verifier.verifyPackage(...inputs)
                return {
                  ...result,
                  provenance: { ...result.provenance, commitSha: "f".repeat(40) },
                }
              },
            }
          }
          assert.equal(
            await verifyTerminalPublication(input),
            false,
            "newer latest cannot hide wrong provenance",
          )
          npmFixture.npmAuditFactory.create = createAudit
          audited.release.immutable = false
          assert.equal(
            await verifyTerminalPublication(input),
            false,
            "mutable publication is not terminal",
          )
          audited.release.immutable = true
          audited.release.draft = true
          audited.release.immutable = false
          const draft = await observeProductionCandidate({
            terminalRecordRef: "HEAD",
            candidate: candidate(),
            inventory: inventory(),
            marker: MARKER,
            git,
            github,
            npm: npmFixture.npm,
            npmAuditFactory: npmFixture.npmAuditFactory,
            attestations: attestationVerifier([]),
          })
          assert.ok(draft.diagnostics.some(({ code }) => code === "NPM_EVIDENCE_DIGEST_MISMATCH"))
          audited.release.draft = false
          audited.release.immutable = true
          for (const [first, rest, expected] of [
            [VERSION, "0.8.30", true],
            ["0.8.21", "0.8.30", false],
            [null, null, false],
            ["invalid", "invalid", false],
          ]) {
            npmFixture.npm.observePackageVersion = async (args) => {
              const result = await observePackageVersion(args)
              const latest = args.name === audited.manifest.packages[0].name ? first : rest
              return { ...result, package: { ...result.package, latest, distTags: { latest } } }
            }
            assert.equal(
              await verifyTerminalPublication(input),
              expected,
              `latest ${first}/${rest}`,
            )
          }
          npmFixture.npm.observePackageVersion = observePackageVersion
          assert.equal(
            await verifyTerminalPublication({
              ...input,
              releaseRecord: { ...input.releaseRecord, manifestSha256: "f".repeat(64) },
            }),
            false,
          )
          audited.release.immutable = false
          assert.equal(await verifyTerminalPublication(input), false)
          audited.release.immutable = true
          audited.bytesById.delete(audited.assets[0].id)
          assert.equal(await verifyTerminalPublication(input), false)
          return {
            candidate: null,
            state: "NO_CANDIDATE",
            disposition: "noop",
            tag: null,
            conflicts: [],
          }
        },
      },
    })
  })
}

test("production observation rejects a noncanonical Release body or title outside the marker", async () => {
  const audited = auditedReleaseFixture()
  for (const release of [
    { ...audited.release, body: `${audited.release.body}tampered\n` },
    { ...audited.release, name: `B4 release ${VERSION}` },
    { ...audited.release, prerelease: true },
  ]) {
    const github = githubReader({
      async listReleases() {
        return present("releases", [release])
      },
      async getRelease({ releaseId }) {
        assert.equal(releaseId, release.id)
        return present("release", release)
      },
    })
    const { observation, diagnostics } = await observeProductionCandidate({
      terminalRecordRef: "HEAD",
      candidate: candidate(),
      inventory: inventory(),
      marker: MARKER,
      git: gitReader(),
      github,
      npm: npmReader(),
    })

    assert.equal(observation.release.status, "ambiguous")
    assert.ok(
      diagnostics.some((entry) =>
        ["RELEASE_BODY_NONCANONICAL", "RELEASE_IDENTITY_INVALID"].includes(entry.code),
      ),
    )
  }
})

test("production observation rejects terminal audit run and job snapshots that disagree", async () => {
  const audited = auditedReleaseFixture()
  const jobs = audited.jobs.map((job) =>
    job.runAttempt === audited.auditResult.runAttempt
      ? { ...job, status: "in_progress", conclusion: null, completedAt: null }
      : job,
  )
  const github = githubReader({
    async listReleases() {
      return present("releases", [audited.release])
    },
    async getRelease({ releaseId }) {
      assert.equal(releaseId, audited.release.id)
      return present("release", audited.release)
    },
    async listReleaseAssets() {
      return present("release-assets", audited.assets)
    },
    async downloadReleaseAsset({ assetId }) {
      return binary("release-asset-download", audited.bytesById.get(Number(assetId)))
    },
    async getActionsRunAttempt({ runId }) {
      if (runId === audited.marker.attestationSet.workflowRunId) {
        return envelope("AMBIGUOUS", "actions-run-attempt", 404, "NOT_FOUND")
      }
      return present("actions-run-attempt", audited.run)
    },
    async listActionsRunJobs({ runId }) {
      if (runId === audited.marker.attestationSet.workflowRunId) {
        return envelope("AMBIGUOUS", "actions-run-jobs", 404, "NOT_FOUND")
      }
      return present("actions-run-jobs", jobs)
    },
  })

  const { observation, diagnostics } = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: gitReader(),
    github,
    npm: npmReader(),
    attestations: attestationVerifier([]),
  })

  assert.equal(observation.release.status, "ambiguous")
  assert.ok(
    diagnostics.some((entry) =>
      [
        "RELEASE_AUDIT_JOB_TERMINAL_MISMATCH",
        "RELEASE_AUDIT_VERIFY_JOB_TERMINAL_MISMATCH",
      ].includes(entry.code),
    ),
  )
})

test("production audit validation rejects an over-limit run attempt in a bounded worker", async () => {
  const result = await validateAuditInBoundedWorker({
    value: {
      id: 77,
      run_attempt: 1_000_000_000,
      head_sha: COMMIT_SHA,
      head_branch: `v${VERSION}`,
      path: ".github/workflows/published-artifact-verify.yml",
      status: "completed",
      conclusion: "success",
    },
    jobs: [
      {
        id: 1,
        runAttempt: 1,
        name: "audit",
        status: "completed",
        conclusion: "success",
        startedAt: "2026-08-25T10:00:00.000Z",
        completedAt: "2026-08-25T10:01:00.000Z",
      },
    ],
    candidate: candidate(),
    marker: { audit: { workflowRunId: 77, runAttempt: null } },
  })

  assert.deepEqual(result, {
    status: "rejected",
    code: "RELEASE_AUDIT_RUN_IDENTITY_MISMATCH",
  })
})

test("production audit validation accepts an authorized main executor without weakening verify jobs", async () => {
  const fixture = auditExecutorFixture()
  const executor = await authorizeAuditExecutor(fixture)
  const audited = auditedReleaseFixture()
  const input = {
    candidate: { ...candidate(), ...fixture.candidate },
    marker: audited.marker,
    value: {
      ...audited.run,
      head_sha: fixture.run.head_sha,
      head_branch: "main",
    },
    jobs: audited.jobs,
    executor,
  }
  assert.equal(validateProductionAuditRun(input).status, "completed")
  assert.throws(
    () =>
      validateProductionAuditRun({
        ...input,
        value: { ...input.value, head_sha: "9".repeat(40) },
      }),
    /evidence/iu,
  )
  assert.throws(
    () =>
      validateProductionAuditRun({
        ...input,
        jobs: audited.jobs.map((job) =>
          job.name === "verify" ? { ...job, conclusion: "skipped" } : job,
        ),
      }),
    /evidence/iu,
  )
})

test("production audit validation rejects unbranded executor overrides", () => {
  const audited = auditedReleaseFixture()
  assert.throws(
    () =>
      validateProductionAuditRun({
        value: audited.run,
        jobs: audited.jobs,
        candidate: candidate(),
        marker: audited.marker,
        executor: {
          headSha: audited.run.head_sha,
          headBranch: audited.run.head_branch,
        },
      }),
    /executor/iu,
  )
})

test("production audit validation requires the canonical verify job to succeed", () => {
  const audited = auditedReleaseFixture()
  const jobs = audited.jobs.map((job) =>
    job.runAttempt === audited.auditResult.runAttempt ? { ...job, conclusion: "skipped" } : job,
  )
  jobs.push({
    id: 7_003,
    runAttempt: audited.auditResult.runAttempt,
    name: "noop",
    status: "completed",
    conclusion: "success",
    startedAt: "2026-08-25T10:00:00.000Z",
    completedAt: "2026-08-25T10:01:00.000Z",
  })

  assert.throws(
    () =>
      validateProductionAuditRun({
        value: audited.run,
        jobs,
        candidate: candidate(),
        marker: audited.marker,
      }),
    (error) => error?.code === "RELEASE_AUDIT_VERIFY_JOB_TERMINAL_MISMATCH",
  )
})

test("production audit validation requires workflow dispatch and exact status vocabularies", () => {
  const audited = auditedReleaseFixture()
  for (const value of [
    { ...audited.run, event: "push" },
    Object.fromEntries(Object.entries(audited.run).filter(([key]) => key !== "event")),
    { ...audited.run, status: "mystery", conclusion: null },
    { ...audited.run, conclusion: "mystery" },
  ]) {
    assert.throws(
      () =>
        validateProductionAuditRun({
          value,
          jobs: audited.jobs,
          candidate: candidate(),
          marker: audited.marker,
        }),
      (error) => error?.code === "RELEASE_AUDIT_RUN_IDENTITY_MISMATCH",
    )
  }
})

test("production audit validation accepts a terminal non-success retry attempt", () => {
  const audited = auditedReleaseFixture()
  const value = { ...audited.run, conclusion: "timed_out" }
  const jobs = audited.jobs.map((job) =>
    job.runAttempt === audited.auditResult.runAttempt ? { ...job, conclusion: "cancelled" } : job,
  )

  assert.deepEqual(
    validateProductionAuditRun({
      value,
      jobs,
      candidate: candidate(),
      marker: audited.marker,
    }),
    { status: "completed", conclusion: "timed_out", runAttempt: 2 },
  )
})

test("production observation maps allowlisted non-success audit conclusions to a retryable receipt", async () => {
  const retryable = retryableReleaseFixture()
  const npmFixture = publishedNpmFixture(retryable.manifest)
  const github = releaseFixtureReader(retryable, {
    async getActionsRunAttempt({ runId, attempt }) {
      if (Number(runId) === retryable.marker.attestationSet.workflowRunId) {
        assert.equal(attempt, retryable.marker.attestationSet.runAttempt)
        return present("actions-run-attempt", prepareRun({ id: runId }))
      }
      assert.equal(runId, retryable.auditResult.workflowRunId)
      assert.equal(attempt, retryable.auditResult.runAttempt)
      return present("actions-run-attempt", retryable.run)
    },
    async listActionsRunJobs({ runId }) {
      return present(
        "actions-run-jobs",
        Number(runId) === retryable.marker.attestationSet.workflowRunId
          ? [publisherJob({ startedAt: null })]
          : retryable.jobs,
      )
    },
  })

  const { observation, diagnostics } = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: gitReader(),
    github,
    npm: npmFixture.npm,
    npmAuditFactory: npmFixture.npmAuditFactory,
    attestations: attestationVerifier([]),
  })

  assert.deepEqual(diagnostics, [])
  assert.equal(observation.release.status, "draft")
  assert.deepEqual(observation.audit, {
    status: "failed",
    version: VERSION,
    commitSha: COMMIT_SHA,
    manifestSha256: retryable.marker.manifestSha256,
    workflowRunId: retryable.auditResult.workflowRunId,
    runAttempt: retryable.auditResult.runAttempt,
    conclusion: "failure",
  })
  const plan = planRelease({
    candidate: candidate(),
    observation,
    mode: "controller",
  })
  assert.equal(plan.state, "AUDIT_RETRYABLE")
  assert.equal(plan.nextTransition, "dispatch-release-audit")
  assert.deepEqual(plan.conflicts, [])
})

async function observeDispatchedAttempt(fixture) {
  const npmFixture = publishedNpmFixture(fixture.manifest)
  const github = releaseFixtureReader(fixture, {
    async getActionsRun({ runId }) {
      assert.equal(runId, fixture.marker.audit.workflowRunId)
      return present("actions-run", fixture.run)
    },
    async getActionsRunAttempt({ runId, attempt }) {
      assert.equal(Number(runId), fixture.marker.attestationSet.workflowRunId)
      assert.equal(attempt, fixture.marker.attestationSet.runAttempt)
      return present("actions-run-attempt", prepareRun({ id: runId }))
    },
    async listActionsRunJobs({ runId }) {
      return present(
        "actions-run-jobs",
        Number(runId) === fixture.marker.attestationSet.workflowRunId
          ? [publisherJob({ startedAt: null })]
          : fixture.jobs,
      )
    },
  })
  const { observation, diagnostics } = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: gitReader(),
    github,
    npm: npmFixture.npm,
    npmAuditFactory: npmFixture.npmAuditFactory,
    attestations: attestationVerifier([]),
  })
  const plan = planRelease({
    candidate: candidate(),
    observation,
    mode: "controller",
  })
  return { observation, diagnostics, plan }
}

test("production observation resumes complete-release-audit from a successful attempt attached under AUDIT_DISPATCHED", async () => {
  // v0.13.0: correlate-audit attached the successful attempt and then failed on a
  // transient asset read before verifyAuditSuccess advanced the marker.
  const fixture = dispatchedAttemptFixture()
  const { observation, diagnostics, plan } = await observeDispatchedAttempt(fixture)

  assert.deepEqual(diagnostics, [])
  assert.equal(observation.release.status, "draft")
  assert.equal(observation.release.marker.phase, "AUDIT_DISPATCHED")
  assert.deepEqual(observation.audit, {
    status: "dispatched",
    version: VERSION,
    commitSha: COMMIT_SHA,
    manifestSha256: fixture.marker.manifestSha256,
    workflowRunId: fixture.auditResult.workflowRunId,
    runAttempt: fixture.auditResult.runAttempt,
    conclusion: null,
  })
  assert.equal(plan.state, "AUDIT_DISPATCHED")
  assert.equal(plan.nextTransition, "complete-release-audit")
  assert.deepEqual(plan.conflicts, [])
})

test("production observation resumes complete-release-audit from a premarker canonical receipt identical to its attempt", async () => {
  // verifyAuditSuccess uploads audit-result.json before its marker CAS; a runner
  // lost between the two leaves this state behind.
  const fixture = dispatchedAttemptFixture({ canonical: "identical" })
  const { observation, diagnostics, plan } = await observeDispatchedAttempt(fixture)

  assert.deepEqual(diagnostics, [])
  assert.equal(observation.release.status, "draft")
  assert.equal(observation.release.marker.phase, "AUDIT_DISPATCHED")
  assert.equal(observation.audit.status, "dispatched")
  assert.equal(observation.audit.conclusion, null)
  const canonical = observation.release.assets.find(({ name }) => name === "audit-result.json")
  const attempt = observation.release.assets.find(
    ({ name }) => name === `audit-attempt-${fixture.auditResult.workflowRunId}-2.json`,
  )
  assert.equal(canonical.sha256, attempt.sha256)
  assert.equal(plan.state, "AUDIT_DISPATCHED")
  assert.equal(plan.nextTransition, "complete-release-audit")
  assert.deepEqual(plan.conflicts, [])

  // The planner's own schema and evidence checks stay fail-closed on the same
  // structural rule, independently of the observer's byte proof.
  for (const [label, mutate] of [
    [
      "canonical digest differs from the attempt",
      (assets) =>
        assets.map((asset) =>
          asset.name === "audit-result.json" ? { ...asset, sha256: "c".repeat(64) } : asset,
        ),
    ],
    [
      "canonical without a current-dispatch attempt",
      (assets) => assets.filter(({ name }) => !name.startsWith("audit-attempt-")),
    ],
    [
      "canonical matching only a historical dispatch's attempt",
      (assets) =>
        assets.map((asset) =>
          asset.name.startsWith("audit-attempt-")
            ? { ...asset, name: "audit-attempt-699-1.json" }
            : asset,
        ),
    ],
  ]) {
    const mutated = structuredClone(observation)
    mutated.release.assets = mutate(mutated.release.assets)
    const blocked = planRelease({
      candidate: candidate(),
      observation: mutated,
      mode: "controller",
    })
    assert.equal(blocked.nextTransition, null, label)
    assert.ok(blocked.conflicts.length > 0, label)
  }
})

test("production observation keeps a canonical receipt under AUDIT_RETRYABLE fail-closed", async () => {
  const retryable = retryableReleaseFixture()
  const bytes = retryable.bytesById.get(2_000)
  retryable.bytesById.set(2_001, bytes)
  retryable.assets = [
    ...retryable.assets,
    { id: 2_001, name: "audit-result.json", digest: `sha256:${digest(bytes)}`, size: bytes.length },
  ]
  const npmFixture = publishedNpmFixture(retryable.manifest)
  const github = releaseFixtureReader(retryable, {
    async getActionsRunAttempt({ runId, attempt }) {
      if (Number(runId) === retryable.marker.attestationSet.workflowRunId) {
        return present("actions-run-attempt", prepareRun({ id: runId }))
      }
      assert.equal(attempt, retryable.auditResult.runAttempt)
      return present("actions-run-attempt", retryable.run)
    },
    async listActionsRunJobs({ runId }) {
      return present(
        "actions-run-jobs",
        Number(runId) === retryable.marker.attestationSet.workflowRunId
          ? [publisherJob({ startedAt: null })]
          : retryable.jobs,
      )
    },
  })
  const { observation, diagnostics } = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: gitReader(),
    github,
    npm: npmFixture.npm,
    npmAuditFactory: npmFixture.npmAuditFactory,
    attestations: attestationVerifier([]),
  })
  assert.equal(observation.release.status, "ambiguous")
  assert.ok(diagnostics.some(({ code }) => code === "RELEASE_AUDIT_CANONICAL_PREMATURE"))
})

for (const [label, overrides, code] of [
  [
    "a failure-conclusion attempt",
    {
      auditResult: { conclusion: "failure" },
      run: { conclusion: "timed_out" },
    },
    "RELEASE_AUDIT_DISPATCH_EVIDENCE_PREMATURE",
  ],
  [
    "a successful attempt while the audit run is still in progress",
    { run: { status: "in_progress", conclusion: null } },
    "RELEASE_AUDIT_DISPATCH_EVIDENCE_PREMATURE",
  ],
  [
    "a successful attempt superseded by a later terminal run attempt",
    { run: { run_attempt: 3 }, extraJobs: true },
    "RELEASE_AUDIT_DISPATCH_EVIDENCE_PREMATURE",
  ],
  [
    "a successful attempt whose run concluded unsuccessfully",
    { run: { conclusion: "failure" } },
    "RELEASE_AUDIT_DISPATCH_EVIDENCE_PREMATURE",
  ],
  [
    "a successful attempt for a different manifest digest",
    { auditResult: { manifestSha256: "e".repeat(64) } },
    "RELEASE_AUDIT_RECEIPT_IDENTITY_MISMATCH",
  ],
  [
    "a successful attempt for a different candidate commit",
    { auditResult: { commitSha: "d".repeat(40) } },
    "RELEASE_AUDIT_RECEIPT_IDENTITY_MISMATCH",
  ],
  [
    "a successful attempt whose filename names another run attempt",
    { assetName: "audit-attempt-700-1.json" },
    "RELEASE_AUDIT_ATTEMPT_IDENTITY_MISMATCH",
  ],
  [
    "a successful attempt whose bytes differ from the listed digest",
    { listedDigest: "c".repeat(64) },
    "RELEASE_AUDIT_ASSET_DIGEST_MISMATCH",
  ],
  [
    "a successful attempt with noncanonical bytes",
    { noncanonical: true },
    "RELEASE_AUDIT_ASSET_NONCANONICAL",
  ],
  [
    "a premarker audit-result.json that differs from its attempt",
    { canonical: "different" },
    "RELEASE_AUDIT_CANONICAL_PREMATURE",
  ],
  [
    "duplicate premarker audit-result.json receipts",
    { canonical: "duplicate" },
    "RELEASE_ASSET_IDENTITY_INVALID",
  ],
  [
    "a premarker audit-result.json without its attempt",
    { canonical: "identical", omitAttempt: true },
    "RELEASE_AUDIT_CANONICAL_PREMATURE",
  ],
  [
    "a premarker audit-result.json beside a failure attempt",
    {
      canonical: "identical",
      auditResult: { conclusion: "failure" },
      run: { conclusion: "timed_out" },
    },
    "RELEASE_AUDIT_DISPATCH_EVIDENCE_PREMATURE",
  ],
  [
    "a premarker audit-result.json whose run is still in progress",
    { canonical: "identical", run: { status: "in_progress", conclusion: null } },
    "RELEASE_AUDIT_DISPATCH_EVIDENCE_PREMATURE",
  ],
  [
    "duplicate current-dispatch attempts",
    { duplicateAttempt: true },
    "RELEASE_AUDIT_CURRENT_ATTEMPT_AMBIGUOUS",
  ],
]) {
  test(`production observation stays fail-closed under AUDIT_DISPATCHED for ${label}`, async () => {
    const fixture = dispatchedAttemptFixture(overrides)
    const { observation, diagnostics, plan } = await observeDispatchedAttempt(fixture)

    assert.equal(observation.release.status, "ambiguous")
    assert.ok(
      diagnostics.some((entry) => entry.code === code),
      `${label}: ${JSON.stringify(diagnostics.map((entry) => entry.code))}`,
    )
    assert.equal(plan.nextTransition, null)
  })
}

test("production observation blocks a published Release whose terminal marker is incomplete or mutable", async () => {
  const escrow = attestedReleaseFixture()
  const unsafeRelease = { ...escrow.release, draft: false, immutable: false }
  const github = githubReader({
    async listReleases() {
      return present("releases", [unsafeRelease])
    },
    async getRelease({ releaseId }) {
      assert.equal(releaseId, unsafeRelease.id)
      return present("release", unsafeRelease)
    },
    async listReleaseAssets() {
      return present("release-assets", escrow.assets)
    },
    async downloadReleaseAsset({ assetId }) {
      return binary("release-asset-download", escrow.bytesById.get(Number(assetId)))
    },
  })

  const { observation } = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: gitReader(),
    github,
    npm: npmReader(),
    attestations: attestationVerifier([]),
  })
  const plan = planRelease({
    candidate: candidate(),
    observation,
    mode: "controller",
  })

  assert.equal(plan.disposition, "blocked")
  assert.ok(plan.conflicts.includes("github-release-published-without-audit"))
  assert.ok(plan.conflicts.includes("github-release-not-immutable"))
})

test("production observation recognizes a protected tagged-only abandonment from its canonical durable tombstone", async () => {
  const abandoned = abandonedReleaseFixture()
  const expired = {
    ...preparedArtifactFixture().payloadMetadata,
    expired: true,
  }
  const github = githubReader({
    async listActionsArtifacts() {
      return present("actions-artifacts", [expired])
    },
    async listReleases() {
      return present("releases", [abandoned.release])
    },
    async getRelease({ releaseId }) {
      assert.equal(releaseId, abandoned.release.id)
      return present("release", abandoned.release)
    },
    async listReleaseAssets() {
      return present("release-assets", abandoned.assets)
    },
    async downloadReleaseAsset({ assetId }) {
      assert.equal(assetId, abandoned.assets[0].id)
      return binary("release-asset-download", abandoned.bytes)
    },
  })

  const { observation, diagnostics } = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: gitReader(),
    github,
    npm: npmReader(),
  })

  assert.deepEqual(diagnostics, [])
  assert.equal(observation.release.status, "draft")
  assert.deepEqual(observation.abandonment, {
    requested: true,
    recorded: true,
    predecessor: "CANDIDATE_TAGGED",
  })
  assert.ok(
    observation.inventory.packages.every(
      (pkg) =>
        pkg.tarballSha256 === null && pkg.attestationSha256 === null && pkg.integrity === null,
    ),
  )
  assert.deepEqual(observation.release.assets, [
    { name: "abandonment.json", status: "matching", sha256: abandoned.sha256 },
  ])
  const plan = planRelease({
    candidate: candidate(),
    observation,
    mode: "controller",
  })
  assert.equal(plan.state, "ABANDONED_PREPUBLICATION")
  assert.equal(plan.disposition, "noop")
  assert.deepEqual(plan.conflicts, [])
})

test("production observation retains a prepared predecessor after exact Actions payload expiry", async () => {
  const prepared = preparedArtifactFixture()
  const abandoned = preparedAbandonedReleaseFixture(prepared)
  const expired = { ...prepared.payloadMetadata, expired: true }
  const github = githubReader({
    async listActionsArtifacts() {
      return present("actions-artifacts", [expired])
    },
    async listReleases() {
      return present("releases", [abandoned.release])
    },
    async getRelease({ releaseId }) {
      assert.equal(releaseId, abandoned.release.id)
      return present("release", abandoned.release)
    },
    async listReleaseAssets() {
      return present("release-assets", abandoned.assets)
    },
    async downloadReleaseAsset({ assetId }) {
      assert.equal(assetId, abandoned.assets[0].id)
      return binary("release-asset-download", abandoned.bytes)
    },
  })

  const { observation, diagnostics } = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: gitReader(),
    github,
    npm: npmReader(),
  })

  assert.deepEqual(diagnostics, [])
  assert.equal(observation.artifacts.status, "absent")
  assert.equal(observation.release.marker.manifestSha256, prepared.record.manifestSha256)
  assert.equal(observation.release.marker.releaseRecordSha256, digest(prepared.recordBytes))
  assert.deepEqual(observation.abandonment, {
    requested: true,
    recorded: true,
    predecessor: "ARTIFACTS_PREPARED",
  })
  const plan = planRelease({
    candidate: candidate(),
    observation,
    mode: "controller",
  })
  assert.equal(plan.state, "ABANDONED_PREPUBLICATION")
  assert.equal(plan.disposition, "noop")
  assert.deepEqual(plan.conflicts, [])
})

test("production observation requires complete verified escrow for attested abandonment recovery", async () => {
  for (const retainedNames of [
    [],
    ["release-record.json", "manifest.json"],
    [packageEntry(CANONICAL_RELEASE_PACKAGE_ORDER[0]).filename],
    "all",
  ]) {
    const abandoned = strongAbandonedReleaseFixture(retainedNames)
    const expired = {
      ...preparedArtifactFixture().payloadMetadata,
      expired: true,
    }
    const github = githubReader({
      async listActionsArtifacts() {
        return present("actions-artifacts", [expired])
      },
      async downloadActionsArtifact() {
        throw new Error("expired Actions bytes must not be downloaded")
      },
      async listReleases() {
        return present("releases", [abandoned.release])
      },
      async getRelease({ releaseId }) {
        assert.equal(releaseId, abandoned.release.id)
        return present("release", abandoned.release)
      },
      async listReleaseAssets() {
        return present("release-assets", abandoned.assets)
      },
      async downloadReleaseAsset({ assetId }) {
        return binary("release-asset-download", abandoned.bytesById.get(Number(assetId)))
      },
    })

    const { observation, diagnostics } = await observeProductionCandidate({
      terminalRecordRef: "HEAD",
      candidate: candidate(),
      inventory: inventory(),
      marker: MARKER,
      git: gitReader(),
      github,
      npm: npmReader(),
      attestations: attestationVerifier([]),
    })

    const plan = planRelease({
      candidate: candidate(),
      observation,
      mode: "controller",
    })
    const retainedLabel = retainedNames === "all" ? "all" : retainedNames.join(",")
    if (retainedNames === "all") {
      assert.deepEqual(diagnostics, [])
      assert.deepEqual(observation.abandonment, {
        requested: true,
        recorded: true,
        predecessor: "CANDIDATE_ESCROWED",
      })
      assert.ok(observation.release.assets.every((asset) => asset.status === "matching"))
      assert.equal(observation.artifacts.status, "attested")
      assert.ok(
        observation.inventory.packages.every(
          (pkg) =>
            pkg.tarballSha256 !== null && pkg.attestationSha256 !== null && pkg.integrity !== null,
        ),
      )
      assert.equal(plan.state, "ABANDONED_PREPUBLICATION", retainedLabel)
      assert.equal(plan.disposition, "noop", `${retainedLabel}: ${plan.conflicts.join(",")}`)
      assert.deepEqual(plan.conflicts, [], retainedLabel)
    } else {
      assert.equal(observation.release.status, "ambiguous", retainedLabel)
      assert.ok(
        diagnostics.some((entry) => entry.code === "ABANDONMENT_VERIFIABLE_BASE_INCOMPLETE"),
        retainedLabel,
      )
      assert.equal(plan.disposition, "blocked", retainedLabel)
    }
  }
})

test("discovery timing isolates concurrent scans, aggregates failures and never logs input", async () => {
  const failure = new Error("private-url")
  const lines = []
  const capture = (line) => lines.push(line)
  const tagged = withDiscoveryTimings(async () => {
    await timeDiscovery("tagResolution", async () => "private-tag")
    await timeDiscovery("private-key", async () => null)
    return timeDiscovery("tagResolution", async () => {
      throw failure
    })
  }, capture)
  const empty = withDiscoveryTimings(async () => "private-result", capture)
  assert.equal(await empty, "private-result")
  await assert.rejects(tagged, (error) => error === failure)
  assert.equal(lines.length, 2)
  const summaries = lines.map(parseTimings)
  assert.deepEqual(
    summaries.map(({ phases }) => Object.keys(phases)),
    [[], ["tagResolution"]],
  )
  assert.equal(summaries[1].phases.tagResolution.calls, 2)
  assert.doesNotMatch(lines.join(""), /private/)
  assert.equal(
    await withDiscoveryTimings(
      async () => 42,
      () => {
        throw failure
      },
    ),
    42,
  )
})

function parseTimings(line) {
  assert.match(line, /^release-discovery-timing \{[^\n]+\}$/u)
  const summary = JSON.parse(line.slice("release-discovery-timing ".length))
  assert.deepEqual(Object.keys(summary).sort(), ["phases", "totalMs"])
  assert.ok(Number.isSafeInteger(summary.totalMs) && summary.totalMs >= 0)
  for (const entry of Object.values(summary.phases)) {
    assert.deepEqual(Object.keys(entry).sort(), ["calls", "maxMs", "ms"])
    assert.ok(Object.values(entry).every((n) => Number.isSafeInteger(n) && n >= 0))
    assert.ok(entry.calls > 0 && entry.ms >= entry.maxMs)
  }
  return summary
}

test("timings distinguish global discovery, the push shortcut and a blocked inventory", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "b4-discovery-timing-"))
  try {
    const event = path.join(directory, "event.json")
    for (const scenario of ["scheduled", "shortcut", "blocked"]) {
      const blocked = scenario === "blocked"
      const shortcut = scenario === "shortcut"
      await writeFile(
        event,
        JSON.stringify(
          shortcut ? { ref: "refs/heads/main", after: COMMIT_SHA } : { schedule: "17 7 * * *" },
        ),
      )
      const dependencies = cliCandidateDependencies(directory)
      dependencies.git.listTreeEntries = async () =>
        `100644 blob ${PARENT_SHA}\tscripts/release/observe.mjs\0`
      dependencies.githubReader.listTagRefs = async () => present("tag-refs", [])
      dependencies.githubReader.listReleases = async () => {
        if (blocked) throw new Error("private-token")
        return present("releases", [])
      }
      dependencies.inventory.read = async () => inventory()
      const run = async (suffix) => {
        const report = path.join(directory, `${suffix}.json`)
        const output = path.join(directory, `${suffix}.out`)
        await writeFile(output, "")
        const result = await runReleaseCli(
          ["observe", "--event", event, "--report", report, "--github-output", output],
          dependencies,
        )
        assert.equal(result.before.plan.disposition, blocked ? "blocked" : "noop")
        return [await readFile(report, "utf8"), await readFile(output, "utf8")]
      }
      const lines = []
      const baseline = await run(`baseline-${scenario}`)
      const timed = await withDiscoveryTimings(
        () => run(`timed-${scenario}`),
        (line) => lines.push(line),
      )
      assert.deepEqual(timed, baseline)
      assert.equal(lines.length, 1)
      assert.doesNotMatch(lines[0], /private-token/)
      const { phases } = parseTimings(lines[0])
      assert.equal(phases.resolution.calls, 1)
      assert.equal(phases.globalScan?.calls, shortcut ? undefined : 1)
      assert.equal(phases.listTagsAndReleases?.calls, shortcut ? undefined : 1)
      for (const name of [
        "mainHistory",
        "historyMarker",
        "historyCandidate",
        "recoveryInventory",
      ]) {
        assert.equal(phases[name]?.calls, scenario === "scheduled" ? 1 : undefined, name)
      }
      assert.equal(phases.requiredCi, undefined)
    }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test("observe CLI resolves the immutable candidate and writes canonical outputs accepted by the strict preparation handoff", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "b4-observe-cli-"))
  try {
    const eventPath = path.join(directory, "event.json")
    const reportPath = path.join(directory, "report.json")
    const outputPath = path.join(directory, "github-output")
    await Promise.all([
      writeFile(eventPath, `${JSON.stringify({ ref: "refs/heads/main", after: COMMIT_SHA })}\n`),
      writeFile(outputPath, "existing=value\n"),
    ])
    const refs = []
    const immutableInventory = {
      async read({ ref }) {
        refs.push(ref)
        const version = ref === PARENT_SHA ? "0.8.21" : VERSION
        return {
          status: "valid",
          packages: [...CANONICAL_RELEASE_PACKAGE_ORDER].sort().map((name) => ({ name, version })),
        }
      },
    }
    const git = {
      ...gitReader(),
      async listFirstParentHistory() {
        return [COMMIT_SHA]
      },
      async firstParent() {
        return PARENT_SHA
      },
      async isAncestor() {
        return true
      },
      async listTree() {
        return "scripts/release/controller-schema.json\n"
      },
      async showFile() {
        return `${JSON.stringify(MARKER)}\n`
      },
    }

    const lines = []
    const result = await withDiscoveryTimings(
      () =>
        runReleaseCli(
          ["observe", "--event", eventPath, "--report", reportPath, "--github-output", outputPath],
          {
            cwd: directory,
            git,
            inventory: immutableInventory,
            githubReader: githubReader(),
            npm: npmReader(),
            attestations: attestationVerifier([]),
            controllerMarker: MARKER,
          },
        ),
      (line) => lines.push(line),
    )
    const { phases } = parseTimings(lines[0])
    for (const name of [
      "selectedRecoveryRouting",
      "requiredCi",
      "selectedCandidate",
      "githubSnapshot",
    ]) {
      assert.equal(phases[name]?.calls, 1, name)
    }

    assert.equal(result.candidate.version, VERSION)
    assert.equal(result.before.plan.state, "CANDIDATE_TAGGED")
    assert.equal(result.before.plan.nextTransition, "prepare-artifacts")
    assert.equal(result.transition.status, "dry-run")
    assert.deepEqual(result.diagnostics, [])
    assert.ok(refs.includes(COMMIT_SHA))
    assert.ok(refs.includes(PARENT_SHA))
    const persisted = JSON.parse(await readFile(reportPath, "utf8"))
    assert.deepEqual(persisted, result)
    const handoff = await createPreparationHandoff({
      report: persisted,
      root: directory,
      environment: {
        GITHUB_REPOSITORY: "cacheplane/b4run",
        GITHUB_REF: `refs/tags/v${VERSION}`,
        GITHUB_SHA: COMMIT_SHA,
        GITHUB_WORKFLOW_REF: `cacheplane/b4run/.github/workflows/release.yml@refs/tags/v${VERSION}`,
        GITHUB_RUN_ID: "7001",
        GITHUB_RUN_ATTEMPT: "1",
      },
      async readInventory(input) {
        assert.deepEqual(input, { root: directory, ref: COMMIT_SHA })
        return rawInventory()
      },
    })
    assert.deepEqual(handoff.candidate, result.candidate)
    assert.equal(handoff.ciReceipt.runId, 30)
    assert.deepEqual(Object.keys(persisted).sort(), [
      "after",
      "before",
      "candidate",
      "diagnostics",
      "recovery",
      "schemaVersion",
      "transition",
    ])
    assert.equal(
      await readFile(outputPath, "utf8"),
      [
        "existing=value",
        `candidate_version=${VERSION}`,
        `candidate_sha=${COMMIT_SHA}`,
        "state=CANDIDATE_TAGGED",
        "disposition=would-transition",
        "next_transition=prepare-artifacts",
        "",
      ].join("\n"),
    )
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test("observe CLI selects the first-publication reader only from the explicit boolean and confers no publishing authority", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "b4-observe-bootstrap-"))
  try {
    const eventPath = path.join(directory, "event.json")
    const reportPath = path.join(directory, "report.json")
    const outputPath = path.join(directory, "github-output")
    const wholePackageAbsent = {
      async observePackageVersion() {
        // The default adapter cannot distinguish a missing package from a broken registry.
        return envelope("AMBIGUOUS", "package-version", 404, "HTTP_404")
      },
      async downloadRegistryTarball() {
        throw new Error("an absent package must not download a tarball")
      },
    }
    const firstPublicationCalls = []
    const firstPublicationReader = {
      ...wholePackageAbsent,
      async observeFirstPublicationPackage({ name, version }) {
        firstPublicationCalls.push({ name, version })
        return envelope("ABSENT", "first-publication-package", 404, "E404")
      },
    }
    const secrets = {
      B4_NPM_BOOTSTRAP_AUTHORIZATION: '{"status":"enabled"}',
      B4_NPM_BOOTSTRAP_TOKEN: "npm_must_not_be_read",
    }
    const observe = async (event, npm, environment = {}) => {
      await writeFile(eventPath, `${JSON.stringify(event)}\n`)
      await rm(reportPath, { force: true })
      await writeFile(outputPath, "")
      const result = await runReleaseCli(
        ["observe", "--event", eventPath, "--report", reportPath, "--github-output", outputPath],
        { ...cliCandidateDependencies(directory), npm, environment },
      )
      return { result, report: await readFile(reportPath, "utf8") }
    }

    const defaultDispatch = await observe(
      { inputs: { version: VERSION, commitSha: COMMIT_SHA } },
      wholePackageAbsent,
      secrets,
    )
    assert.equal(defaultDispatch.result.before.plan.disposition, "blocked")
    assert.deepEqual(firstPublicationCalls, [])

    const explicitOff = await observe(
      { inputs: { version: VERSION, commitSha: COMMIT_SHA, npmBootstrap: false } },
      firstPublicationReader,
      secrets,
    )
    assert.equal(explicitOff.result.before.plan.disposition, "blocked")
    assert.deepEqual(firstPublicationCalls, [])

    const selected = await observe(
      { inputs: { version: VERSION, commitSha: COMMIT_SHA, npmBootstrap: true } },
      firstPublicationReader,
      secrets,
    )
    assert.equal(selected.result.before.plan.state, "CANDIDATE_TAGGED")
    assert.equal(selected.result.before.plan.disposition, "would-transition")
    assert.equal(selected.result.before.plan.nextTransition, "prepare-artifacts")
    assert.deepEqual(selected.result.diagnostics, [])
    assert.ok(firstPublicationCalls.length >= CANONICAL_RELEASE_PACKAGE_ORDER.length)
    assert.ok(firstPublicationCalls.every(({ version }) => version === VERSION))
    assert.deepEqual(
      [...new Set(firstPublicationCalls.map(({ name }) => name))].sort(),
      [...CANONICAL_RELEASE_PACKAGE_ORDER].sort(),
    )
    assert.doesNotMatch(selected.report, /bootstrap|B4_NPM|npm_must_not_be_read|authorization/iu)
    assert.doesNotMatch(await readFile(outputPath, "utf8"), /bootstrap|B4_NPM|token/iu)

    await assert.rejects(
      observe(
        { inputs: { version: VERSION, commitSha: COMMIT_SHA, npmBootstrap: true } },
        wholePackageAbsent,
      ),
      /observeFirstPublicationPackage/u,
    )
    await assert.rejects(
      observe(
        { inputs: { version: VERSION, commitSha: COMMIT_SHA, npmBootstrap: "true" } },
        firstPublicationReader,
      ),
      /dispatch inputs are invalid/u,
    )
    await assert.rejects(
      observe({ schedule: "17 7 * * *", npmBootstrap: true }, firstPublicationReader),
      /ambiguous|invalid/u,
    )
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test("observe CLI gives paginated history its own bounded transport budget", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "b4-observe-pagination-"))
  try {
    const eventPath = path.join(directory, "event.json")
    const outputPath = path.join(directory, "github-output")
    await writeFile(outputPath, "")
    await writeFile(
      eventPath,
      JSON.stringify({ inputs: { version: VERSION, commitSha: COMMIT_SHA } }),
    )
    const dependencies = cliCandidateDependencies(directory)
    const reader = dependencies.githubReader
    delete dependencies.githubReader
    dependencies.environment = {
      GITHUB_TOKEN: "test-reader-token",
      GITHUB_REPOSITORY_ID: "1210070282",
    }
    const calls = []
    dependencies.importModule = async (specifier) => {
      const module = await import(specifier)
      if (!specifier.endsWith("/adapters/github.mjs")) return module
      return {
        ...module,
        createGitHubReader: (options) => {
          calls.push(options)
          return reader
        },
      }
    }
    await runReleaseCli(
      [
        "observe",
        "--event",
        eventPath,
        "--report",
        path.join(directory, "report.json"),
        "--github-output",
        outputPath,
      ],
      dependencies,
    )
    assert.equal(calls.length, 1)
    assert.equal(calls[0].paginationTimeoutMs, 60_000)
    assert.equal(
      calls[0].timeoutMs,
      undefined,
      "individual HTTP requests retain the existing default",
    )
    assert.equal(calls[0].repositoryId, "1210070282")
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test("observe CLI resolves checkout HEAD once and pins both candidate calls despite HEAD movement", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "b4-observe-head-"))
  try {
    const eventPath = path.join(directory, "event.json")
    const reportPath = path.join(directory, "report.json")
    const outputPath = path.join(directory, "github-output")
    await writeFile(
      eventPath,
      JSON.stringify({ inputs: { version: VERSION, commitSha: COMMIT_SHA } }),
    )
    await writeFile(outputPath, "")
    const dependencies = cliCandidateDependencies(directory)
    const checkoutSha = "e".repeat(40)
    let head = checkoutSha
    const lookups = [],
      refs = []
    const history = dependencies.git.listFirstParentHistory
    dependencies.git.listFirstParentHistory = async (args) => {
      if (args.ref !== "HEAD") return history(args)
      lookups.push(args)
      return [head]
    }
    dependencies.importModule = async (specifier) => {
      const module = await import(specifier)
      if (!specifier.endsWith("/observe.mjs")) return module
      return {
        ...module,
        resolveProductionCandidate: async (args) => {
          refs.push(args.terminalRecordRef)
          head = "f".repeat(40)
          return module.resolveProductionCandidate(args)
        },
        observeProductionCandidate: async (args) => {
          refs.push(args.terminalRecordRef)
          return module.observeProductionCandidate(args)
        },
      }
    }
    const result = await runReleaseCli(
      ["observe", "--event", eventPath, "--report", reportPath, "--github-output", outputPath],
      dependencies,
    )
    assert.ok(result.candidate, JSON.stringify(result))
    assert.equal(result.candidate.commitSha, COMMIT_SHA)
    assert.notEqual(checkoutSha, COMMIT_SHA)
    assert.deepEqual(lookups, [{ ref: "HEAD", maxCount: 1 }])
    assert.deepEqual(refs, [checkoutSha, checkoutSha])
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

for (const head of [
  null,
  [],
  [COMMIT_SHA, PARENT_SHA],
  ["HEAD"],
  ["a".repeat(39)],
  ["A".repeat(40)],
  [null],
])
  test(`observe CLI rejects non-singleton immutable checkout HEAD ${JSON.stringify(head)}`, async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "b4-observe-invalid-head-"))
    try {
      const eventPath = path.join(directory, "event.json")
      const reportPath = path.join(directory, "report.json")
      const outputPath = path.join(directory, "github-output")
      await writeFile(
        eventPath,
        JSON.stringify({ inputs: { version: VERSION, commitSha: COMMIT_SHA } }),
      )
      await writeFile(outputPath, "")
      const dependencies = cliCandidateDependencies(directory)
      dependencies.git.listFirstParentHistory = async () => head
      let candidateCalls = 0
      dependencies.importModule = async (specifier) => {
        const module = await import(specifier)
        if (!specifier.endsWith("/observe.mjs")) return module
        return {
          ...module,
          resolveProductionCandidate: async (...args) => {
            candidateCalls++
            return module.resolveProductionCandidate(...args)
          },
          observeProductionCandidate: async (...args) => {
            candidateCalls++
            return module.observeProductionCandidate(...args)
          },
        }
      }
      await assert.rejects(
        runReleaseCli(
          ["observe", "--event", eventPath, "--report", reportPath, "--github-output", outputPath],
          dependencies,
        ),
        /checkout HEAD/,
      )
      assert.equal(candidateCalls, 0)
      assert.equal(await readFile(outputPath, "utf8"), "")
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

test("observe CLI identifies its exact current tag attempt before downstream jobs materialize", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "b4-observe-current-run-"))
  try {
    const eventPath = path.join(directory, "event.json")
    const reportPath = path.join(directory, "report.json")
    const outputPath = path.join(directory, "github-output")
    await Promise.all([
      writeFile(
        eventPath,
        `${JSON.stringify({ inputs: { version: VERSION, commitSha: COMMIT_SHA } })}\n`,
      ),
      writeFile(outputPath, ""),
    ])
    const dependencies = cliCandidateDependencies(directory)
    const base = githubReader()
    dependencies.githubReader = {
      ...base,
      async listWorkflowRuns(input) {
        if (input.workflow === "ci.yml") return base.listWorkflowRuns(input)
        return present("workflow-runs", [
          {
            id: 40,
            name: "Release",
            path: ".github/workflows/release.yml",
            head_sha: COMMIT_SHA,
            head_branch: `v${VERSION}`,
            status: "in_progress",
            conclusion: null,
            run_attempt: 1,
          },
        ])
      },
      async listActionsRunJobs(input) {
        if (Number(input.runId) === 40) {
          return present("actions-run-jobs", [
            {
              id: 401,
              runAttempt: 1,
              name: "detect",
              status: "in_progress",
              conclusion: null,
              startedAt: "2026-08-31T15:44:39.000Z",
              completedAt: null,
            },
          ])
        }
        return base.listActionsRunJobs(input)
      },
    }
    dependencies.environment = {
      GITHUB_REF: `refs/tags/v${VERSION}`,
      GITHUB_SHA: COMMIT_SHA,
      GITHUB_RUN_ID: "40",
      GITHUB_RUN_ATTEMPT: "1",
    }

    const result = await runReleaseCli(
      ["observe", "--event", eventPath, "--report", reportPath, "--github-output", outputPath],
      dependencies,
    )

    assert.deepEqual(result.diagnostics, [])
    assert.equal(result.before.plan.state, "CANDIDATE_TAGGED")
    assert.equal(result.before.plan.nextTransition, "prepare-artifacts")

    for (const environment of [
      {
        GITHUB_REF: `refs/tags/v${VERSION}`,
        GITHUB_SHA: COMMIT_SHA,
        GITHUB_RUN_ATTEMPT: "1",
      },
      {
        GITHUB_REF: `refs/tags/v${VERSION}`,
        GITHUB_SHA: COMMIT_SHA,
        GITHUB_RUN_ID: "not-a-run-id",
        GITHUB_RUN_ATTEMPT: "1",
      },
    ]) {
      dependencies.environment = environment
      await rm(reportPath, { force: true })
      const blocked = await runReleaseCli(
        ["observe", "--event", eventPath, "--report", reportPath, "--github-output", outputPath],
        dependencies,
      )
      assert.ok(blocked.diagnostics.some((entry) => entry.code === "PUBLISHER_JOB_HISTORY_INVALID"))
      assert.equal(blocked.before.plan.disposition, "blocked")
    }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test("observe CLI waits within a fixed budget for the exact main CI before authorizing tagging", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "b4-observe-cli-ci-wait-"))
  try {
    const eventPath = path.join(directory, "event.json")
    const reportPath = path.join(directory, "report.json")
    const outputPath = path.join(directory, "github-output")
    await Promise.all([
      writeFile(eventPath, `${JSON.stringify({ ref: "refs/heads/main", after: COMMIT_SHA })}\n`),
      writeFile(outputPath, ""),
    ])
    const dependencies = cliCandidateDependencies(directory)
    let checkReads = 0
    let workflowReads = 0
    const base = githubReader()
    dependencies.githubReader = {
      ...base,
      async getCommitCheckRuns() {
        checkReads += 1
        const terminal = checkReads > 1
        return present("commit-check-runs", [
          {
            id: 10,
            name: "validate",
            head_sha: COMMIT_SHA,
            status: terminal ? "completed" : "in_progress",
            conclusion: terminal ? "success" : null,
            check_suite: { id: 20 },
          },
        ])
      },
      async listWorkflowRuns({ workflow }) {
        if (workflow !== "ci.yml") return present("workflow-runs", [])
        workflowReads += 1
        const terminal = workflowReads > 1
        return present("workflow-runs", [
          {
            ...ciRuns()[0],
            status: terminal ? "completed" : "in_progress",
            conclusion: terminal ? "success" : null,
          },
        ])
      },
    }
    const delays = []
    dependencies.wait = async (milliseconds) => delays.push(milliseconds)

    const result = await runReleaseCli(
      ["observe", "--event", eventPath, "--report", reportPath, "--github-output", outputPath],
      dependencies,
    )

    assert.equal(result.before.plan.nextTransition, "prepare-artifacts")
    assert.deepEqual(delays, [30_000])
    assert.ok(checkReads >= 3, "CI is polled to success and then independently re-observed")
    assert.ok(workflowReads >= 3, "the exact workflow/check-suite correlation is re-observed")
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

for (const [label, error, expectedDetail] of [
  [
    "a plain Error",
    new Error("scheduled candidate lookup failed"),
    "scheduled candidate lookup failed",
  ],
  [
    "credentials, signed URLs, controls, and oversized messages",
    new Error(
      `lookup\r\nfailed\u0000 with ghp_abcdefghijklmnopqrstuvwxyz0123456789 at https://example.test/artifact?signature=secretvalue ${"x".repeat(600)}`,
    ),
    `${"lookup failed with [redacted] at https://example.test/artifact ".padEnd(511, "x")}…`,
  ],
  [
    "a throwing message getter",
    {
      get message() {
        throw new Error("message getter exploded")
      },
    },
    "(no message)",
  ],
  [
    "a throwing cause getter",
    {
      message: "outer failure",
      get cause() {
        throw new Error("cause getter exploded")
      },
    },
    "(no message)",
  ],
]) {
  test(`observe CLI preserves safe discovery detail for ${label} while blocking mutations`, async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "b4-observe-discovery-detail-"))
    try {
      const eventPath = path.join(directory, "event.json")
      const reportPath = path.join(directory, "report.json")
      const outputPath = path.join(directory, "github-output")
      await Promise.all([
        writeFile(eventPath, JSON.stringify({ schedule: "17 7 * * *" })),
        writeFile(outputPath, "existing=value\n"),
      ])
      const dependencies = cliCandidateDependencies(directory)
      let resolutionCalls = 0
      dependencies.importModule = async (specifier) => {
        const module = await import(specifier)
        if (!specifier.endsWith("/observe.mjs")) return module
        return {
          ...module,
          async resolveProductionCandidate() {
            resolutionCalls++
            throw error
          },
        }
      }
      const result = await runReleaseCli(
        ["observe", "--event", eventPath, "--report", reportPath, "--github-output", outputPath],
        dependencies,
      )

      assert.equal(resolutionCalls, 1)
      assert.equal(result.schemaVersion, 1)
      assert.equal(result.candidate, null)
      assert.deepEqual(result.before.observation, {
        status: "ambiguous",
        code: "CANDIDATE_DISCOVERY_AMBIGUOUS",
      })
      assert.equal(result.before.plan.disposition, "blocked")
      assert.ok(result.before.plan.conflicts.includes("candidate-discovery-ambiguous"))
      assert.equal(result.before.plan.nextTransition, null)
      assert.deepEqual(result.before.plan.proposedMutations, [])
      assert.deepEqual(result.transition, {
        name: null,
        status: "blocked",
        result: null,
        error: null,
      })
      assert.equal(result.after, null)
      assert.deepEqual(result.diagnostics, [
        {
          source: "controller",
          operation: "candidate-discovery",
          status: "AMBIGUOUS",
          httpStatus: null,
          code: "CANDIDATE_DISCOVERY_AMBIGUOUS",
          classification: "conflict",
          detail: expectedDetail,
        },
      ])
      assert.deepEqual(JSON.parse(await readFile(reportPath, "utf8")), result)
      assert.equal(
        await readFile(outputPath, "utf8"),
        [
          "existing=value",
          "candidate_version=",
          "candidate_sha=",
          "state=NO_CANDIDATE",
          "disposition=blocked",
          "next_transition=",
          "",
        ].join("\n"),
      )
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })
}

test("observe CLI reports an authorization failure as blocked ambiguity, never as absence", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "b4-observe-cli-auth-"))
  try {
    const eventPath = path.join(directory, "event.json")
    const reportPath = path.join(directory, "report.json")
    const outputPath = path.join(directory, "github-output")
    await Promise.all([
      writeFile(eventPath, `${JSON.stringify({ ref: "refs/heads/main", after: COMMIT_SHA })}\n`),
      writeFile(outputPath, ""),
    ])
    const dependencies = cliCandidateDependencies(directory)
    dependencies.githubReader = githubReader({
      async listTagRefs() {
        return envelope("AMBIGUOUS", "tag-refs", 403, "HTTP_403")
      },
    })
    const result = await runReleaseCli(
      ["observe", "--event", eventPath, "--report", reportPath, "--github-output", outputPath],
      dependencies,
    )

    assert.equal(result.before.plan.disposition, "blocked")
    assert.ok(result.before.plan.conflicts.includes("candidate-discovery-ambiguous"))
    assert.equal(result.transition.status, "blocked")
    assert.ok(
      result.diagnostics.some(
        (entry) => entry.code === "HTTP_403" && entry.classification === "conflict",
      ),
    )
    assert.match(await readFile(outputPath, "utf8"), /disposition=blocked/u)
    assert.deepEqual(JSON.parse(await readFile(reportPath, "utf8")), result)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test("observe CLI preserves throttling as a transient discovery diagnostic", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "b4-observe-cli-throttle-"))
  try {
    const eventPath = path.join(directory, "event.json")
    const reportPath = path.join(directory, "report.json")
    const outputPath = path.join(directory, "github-output")
    await Promise.all([
      writeFile(eventPath, `${JSON.stringify({ ref: "refs/heads/main", after: COMMIT_SHA })}\n`),
      writeFile(outputPath, ""),
    ])
    const dependencies = cliCandidateDependencies(directory)
    dependencies.githubReader = githubReader({
      async listTagRefs() {
        return envelope("AMBIGUOUS", "tag-refs", 429, "HTTP_429")
      },
    })
    const result = await runReleaseCli(
      ["observe", "--event", eventPath, "--report", reportPath, "--github-output", outputPath],
      dependencies,
    )

    assert.equal(result.before.plan.disposition, "blocked")
    assert.ok(result.before.plan.conflicts.includes("candidate-discovery-ambiguous"))
    assert.equal(result.transition.status, "blocked")
    assert.ok(
      result.diagnostics.some(
        (entry) => entry.code === "HTTP_429" && entry.classification === "transient-error",
      ),
    )
    assert.deepEqual(JSON.parse(await readFile(reportPath, "utf8")), result)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test("observe CLI rejects every overlapping event, report, and GitHub output path", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "b4-observe-cli-paths-"))
  try {
    const eventPath = path.join(directory, "event.json")
    const reportPath = path.join(directory, "report.json")
    const outputPath = path.join(directory, "github-output")
    const eventBytes = `${JSON.stringify({ ref: "refs/heads/main", after: COMMIT_SHA })}\n`
    await writeFile(eventPath, eventBytes)

    for (const [event, report, output] of [
      [eventPath, reportPath, reportPath],
      [eventPath, eventPath, outputPath],
      [eventPath, reportPath, eventPath],
    ]) {
      await assert.rejects(
        runReleaseCli(
          ["observe", "--event", event, "--report", report, "--github-output", output],
          { cwd: directory },
        ),
        /pairwise distinct/u,
      )
    }
    assert.equal(await readFile(eventPath, "utf8"), eventBytes)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test("observe CLI rejects case-folded and symlink-parent output aliases", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "b4-observe-cli-aliases-"))
  try {
    const eventPath = path.join(directory, "event.json")
    await writeFile(eventPath, `${JSON.stringify({ ref: "refs/heads/main", after: COMMIT_SHA })}\n`)
    await assert.rejects(
      runReleaseCli(
        [
          "observe",
          "--event",
          eventPath,
          "--report",
          path.join(directory, "Report.json"),
          "--github-output",
          path.join(directory, "report.json"),
        ],
        { cwd: directory },
      ),
      /pairwise distinct/u,
    )

    const realParent = path.join(directory, "real")
    const aliasParent = path.join(directory, "alias")
    await mkdir(realParent)
    await symlink(realParent, aliasParent, process.platform === "win32" ? "junction" : "dir")
    await assert.rejects(
      runReleaseCli(
        [
          "observe",
          "--event",
          eventPath,
          "--report",
          path.join(realParent, "report.json"),
          "--github-output",
          path.join(aliasParent, "report.json"),
        ],
        { cwd: directory },
      ),
      /pairwise distinct/u,
    )
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

function candidate() {
  return {
    version: VERSION,
    commitSha: COMMIT_SHA,
    ciWorkflow: "CI",
    ciCheck: "validate",
    publisherWorkflow: ".github/workflows/release.yml",
  }
}

function selection() {
  return {
    candidate: candidate(),
    state: "CANDIDATE_VALIDATED",
    disposition: "selected",
    tag: null,
    conflicts: [],
  }
}

function noCandidateSelection() {
  return {
    candidate: null,
    state: "NO_CANDIDATE",
    disposition: "noop",
    tag: null,
    conflicts: [],
  }
}

function inventory() {
  return {
    status: "valid",
    packages: [...CANONICAL_RELEASE_PACKAGE_ORDER]
      .sort()
      .map((name) => ({ name, version: VERSION })),
  }
}

function rawInventory() {
  return {
    fixedGroups: [[...CANONICAL_RELEASE_PACKAGE_ORDER]],
    workspacePackages: CANONICAL_RELEASE_PACKAGE_ORDER.map((name) => ({
      name,
      version: VERSION,
      path: `packages/${name.replaceAll("/", "-")}/package.json`,
    })),
  }
}

function inventoryReader() {
  return {
    async read() {
      return inventory()
    },
  }
}

function gitReader(overrides = {}) {
  return {
    async resolveTag() {
      return COMMIT_SHA
    },
    async listTree() {
      return ""
    },
    async showFile() {
      throw new Error("showFile must not be called when no terminal record exists")
    },
    ...overrides,
  }
}

function githubReader(overrides = {}) {
  const {
    getActionsRunAttempt: getActionsRunAttemptOverride,
    listActionsRunJobs: listActionsRunJobsOverride,
    ...remainingOverrides
  } = overrides
  return {
    async getCommitCheckRuns() {
      return present("commit-check-runs", [
        {
          id: 10,
          name: "validate",
          head_sha: COMMIT_SHA,
          status: "completed",
          conclusion: "success",
          check_suite: { id: 20 },
        },
      ])
    },
    async listWorkflowRuns({ workflow }) {
      return present("workflow-runs", workflow === "ci.yml" ? ciRuns() : [])
    },
    async getRef() {
      return present("ref", {
        ref: `refs/tags/v${VERSION}`,
        object: { type: "tag", sha: TAG_SHA },
      })
    },
    async listTagRefs() {
      return present("tag-refs", [
        { ref: `refs/tags/v${VERSION}`, object: { type: "tag", sha: TAG_SHA } },
      ])
    },
    async getGitTag() {
      return present("git-tag", {
        tag: `v${VERSION}`,
        object: { type: "commit", sha: COMMIT_SHA },
      })
    },
    async listReleases() {
      return present("releases", [])
    },
    async getReleaseByTag() {
      throw new Error("an absent Release must be established by exact enumeration")
    },
    async getRelease() {
      throw new Error("an absent Release must be established by exact enumeration")
    },
    async listReleaseAssets() {
      throw new Error("an absent Release has no assets")
    },
    async downloadReleaseAsset() {
      throw new Error("an absent Release has no downloadable assets")
    },
    async listActionsArtifacts() {
      return present("actions-artifacts", [])
    },
    async listActionsRunArtifacts() {
      throw new Error("no Actions run artifacts should be listed without a payload")
    },
    async downloadActionsArtifact() {
      throw new Error("no Actions artifact should be downloaded without a payload")
    },
    async getActionsRun() {
      throw new Error("no terminal audit run should be read without an audit marker")
    },
    async getActionsRunAttempt(input) {
      if (Number(input.runId) === 400 && input.attempt === 1) {
        return present("actions-run-attempt", {
          id: 400,
          run_attempt: 1,
          path: ".github/workflows/release.yml",
          head_sha: COMMIT_SHA,
          head_branch: `v${VERSION}`,
        })
      }
      if (Number(input.runId) === 30 && input.attempt === 1) {
        return present("actions-run-attempt", ciRuns()[0])
      }
      if (getActionsRunAttemptOverride !== undefined) {
        return await getActionsRunAttemptOverride(input)
      }
      if (Number(input.runId) === 200 && input.attempt === 1) {
        return present("actions-run-attempt", prepareRun())
      }
      throw new Error("no exact Actions run attempt should be read without persisted identity")
    },
    async listActionsRunJobs(input) {
      if (Number(input.runId) === 30) {
        return present("actions-run-jobs", [
          {
            id: 301,
            runAttempt: 1,
            name: "validate",
            status: "completed",
            conclusion: "success",
            startedAt: "2026-08-24T00:00:00.000Z",
            completedAt: "2026-08-24T00:01:00.000Z",
          },
        ])
      }
      if (listActionsRunJobsOverride !== undefined) {
        return await listActionsRunJobsOverride(input)
      }
      if (Number(input.runId) === 200) {
        return present("actions-run-jobs", [publisherJob({ startedAt: null })])
      }
      throw new Error("no terminal audit jobs should be read without an audit marker")
    },
    async getAttestations() {
      return present("attestations", [])
    },
    async downloadAttestationBundle() {
      throw new Error("no attestation bundle should be downloaded without attestation metadata")
    },
    ...remainingOverrides,
  }
}

function releaseFixtureReader(fixture, overrides = {}) {
  return githubReader({
    async listActionsArtifacts() {
      return present("actions-artifacts", [])
    },
    async listReleases() {
      return present("releases", [fixture.release])
    },
    async getRelease({ releaseId }) {
      assert.equal(releaseId, fixture.release.id)
      return present("release", fixture.release)
    },
    async listReleaseAssets() {
      return present("release-assets", fixture.assets)
    },
    async downloadReleaseAsset({ assetId }) {
      const bytes = fixture.bytesById.get(Number(assetId))
      assert.ok(bytes)
      return binary("release-asset-download", bytes)
    },
    ...overrides,
  })
}

function ciRuns() {
  return [
    {
      id: 30,
      name: "CI",
      path: ".github/workflows/ci.yml",
      head_sha: COMMIT_SHA,
      head_branch: "main",
      event: "push",
      status: "completed",
      conclusion: "success",
      run_attempt: 1,
      check_suite_id: 20,
    },
  ]
}

function publisherJob({ startedAt }) {
  return {
    id: 401,
    runAttempt: 1,
    name: "publish-npm",
    status: startedAt === null ? "queued" : "in_progress",
    conclusion: null,
    startedAt,
    completedAt: null,
  }
}

async function validateAuditInBoundedWorker(input) {
  const observeModule = new URL("../observe.mjs", import.meta.url).href
  const worker = new Worker(
    `
      const { parentPort } = require("node:worker_threads")
      import(${JSON.stringify(observeModule)}).then(({ validateProductionAuditRun }) => {
        try {
          validateProductionAuditRun(${JSON.stringify(input)})
          parentPort.postMessage({ status: "accepted", code: null })
        } catch (error) {
          parentPort.postMessage({
            status: "rejected",
            code: typeof error?.code === "string" ? error.code : "UNKNOWN",
          })
        }
      }).catch((error) => {
        parentPort.postMessage({ status: "import-error", code: error?.code ?? "UNKNOWN" })
      })
    `,
    {
      eval: true,
      resourceLimits: {
        maxOldGenerationSizeMb: 32,
        maxYoungGenerationSizeMb: 8,
      },
    },
  )
  return await new Promise((resolve, reject) => {
    let settled = false
    const finish = (callback) => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      void worker.terminate()
      callback()
    }
    const timeout = setTimeout(() => {
      finish(() => reject(new Error("audit validation worker exceeded its time bound")))
    }, 3_000)
    worker.once("message", (message) => finish(() => resolve(message)))
    worker.once("error", (error) => finish(() => reject(error)))
    worker.once("exit", (code) => {
      if (code !== 0) {
        finish(() => reject(new Error(`audit validation worker exited with code ${code}`)))
      }
    })
  })
}

function prepareRun({ id = 200 } = {}) {
  return {
    id,
    run_attempt: 1,
    head_sha: COMMIT_SHA,
    head_branch: `v${VERSION}`,
    path: ".github/workflows/release.yml",
    event: "workflow_dispatch",
    status: "in_progress",
    conclusion: null,
  }
}

function npmReader(overrides = {}) {
  return {
    async observePackageVersion() {
      return envelope("ABSENT", "package-version", 404, "E404")
    },
    async downloadRegistryTarball() {
      throw new Error("an absent package must not download a tarball")
    },
    ...overrides,
  }
}

function publishedNpmFixture(manifest) {
  const entries = new Map(manifest.packages.map((pkg) => [pkg.name, pkg]))
  return {
    npm: npmReader({
      async observePackageVersion({ name, version }) {
        const entry = entries.get(name)
        return {
          status: "PRESENT",
          operation: "package-version",
          httpStatus: 200,
          code: null,
          package: {
            name,
            version,
            tarballUrl: npmTarballUrl(name, version),
            shasum: "1".repeat(40),
            integrity: entry.npmIntegrity,
            distTags: { latest: version },
            latest: version,
          },
        }
      },
      async downloadRegistryTarball({ tarballUrl }) {
        const entry = manifest.packages.find(
          (pkg) => tarballUrl === npmTarballUrl(pkg.name, pkg.version),
        )
        assert.ok(entry)
        return {
          status: "PRESENT",
          operation: "package-tarball",
          httpStatus: 200,
          code: null,
          tarball: {
            url: tarballUrl,
            size: entry.size,
            sha1: "1".repeat(40),
            sha256: entry.sha256,
            sha512: entry.sha512,
            contentBase64: packageBytes(entry.name).toString("base64"),
          },
        }
      },
    }),
    npmAuditFactory: {
      async create() {
        return {
          async verifyPackage() {
            return {
              status: "verified",
              signature: {
                status: "valid",
                verifier: "npm-audit-signatures@11.17.0",
              },
              provenance: {
                predicateType: "https://slsa.dev/provenance/v1",
                workflow: ".github/workflows/release.yml",
                commitSha: COMMIT_SHA,
                repository: "https://github.com/cacheplane/b4run",
                ref: `refs/tags/v${VERSION}`,
              },
            }
          },
          async dispose() {},
        }
      },
    },
  }
}

function completeNpmEvidenceFixture(manifest) {
  return {
    schemaVersion: 1,
    version: VERSION,
    commitSha: COMMIT_SHA,
    manifestSha256: digest(canonicalManifestBytes(manifest)),
    complete: true,
    status: "NPM_COMPLETE",
    packages: manifest.packageOrder.map((name) => {
      const entry = manifest.packages.find((pkg) => pkg.name === name)
      return {
        name,
        version: VERSION,
        status: "present",
        size: entry.size,
        tarballSha256: entry.sha256,
        tarballSha512: entry.sha512,
        integrity: entry.npmIntegrity,
        latest: { status: "present", version: VERSION },
        signature: {
          status: "valid",
          verifier: "npm-audit-signatures@11.17.0",
        },
        provenance: {
          predicateType: "https://slsa.dev/provenance/v1",
          workflow: ".github/workflows/release.yml",
          commitSha: COMMIT_SHA,
          repository: "https://github.com/cacheplane/b4run",
          ref: `refs/tags/v${VERSION}`,
        },
      }
    }),
  }
}

function present(operation, value) {
  return { status: "PRESENT", operation, httpStatus: 200, code: null, value }
}

function envelope(status, operation, httpStatus, code) {
  return { status, operation, httpStatus, code }
}

function binary(operation, bytes) {
  return {
    status: "PRESENT",
    operation,
    httpStatus: 200,
    code: null,
    contentBase64: Buffer.from(bytes).toString("base64"),
  }
}

function preparedArtifactFixture({
  artifactId = 100,
  packageOrder = CANONICAL_RELEASE_PACKAGE_ORDER,
  prepareRunId = 200,
  recordId = 101,
  ci = { workflow: "CI", runId: 30, runAttempt: 1 },
} = {}) {
  const manifest = {
    schemaVersion: 1,
    version: VERSION,
    commitSha: COMMIT_SHA,
    ci,
    artifact: {
      name: `release-v${VERSION}-${COMMIT_SHA.slice(0, 12)}`,
      prepareRunId,
      prepareRunAttempt: 1,
    },
    packageOrder: [...packageOrder],
    packages: packageOrder.map((name) => packageEntry(name)),
  }
  const manifestBytes = canonicalManifestBytes(manifest)
  const payloadArchive = storedZip([
    { name: "manifest.json", bytes: manifestBytes },
    ...manifest.packages.map((pkg) => ({
      name: pkg.filename,
      bytes: packageBytes(pkg.name),
    })),
  ])
  const payloadDigest = `sha256:${digest(payloadArchive)}`
  const record = JSON.parse(
    canonicalReleaseRecordBytes({
      schemaVersion: 1,
      version: VERSION,
      commitSha: COMMIT_SHA,
      tag: `v${VERSION}`,
      manifestSha256: digest(manifestBytes),
      actionsArtifact: {
        id: String(artifactId),
        name: manifest.artifact.name,
        serviceDigest: payloadDigest,
        prepareRunId: String(prepareRunId),
        prepareRunAttempt: 1,
      },
    }),
  )
  const recordBytes = canonicalReleaseRecordBytes(record)
  const recordArchive = storedZip([{ name: "release-record.json", bytes: recordBytes }])
  return {
    manifest,
    manifestBytes,
    record,
    recordBytes,
    recordSha256: digest(recordBytes),
    payloadArchive,
    recordArchive,
    payloadMetadata: {
      id: artifactId,
      name: manifest.artifact.name,
      digest: payloadDigest,
      expired: false,
      workflow_run: { id: prepareRunId, head_sha: COMMIT_SHA },
    },
    recordMetadata: {
      id: recordId,
      name: `release-record-v${VERSION}-${COMMIT_SHA.slice(0, 12)}`,
      digest: `sha256:${digest(recordArchive)}`,
      expired: false,
      workflow_run: { id: prepareRunId, head_sha: COMMIT_SHA },
    },
  }
}

function productionAttestationBundle(
  prepared,
  { workflowRunId = prepared.manifest.artifact.prepareRunId, runAttempt = 1 } = {},
) {
  const ref = `refs/tags/v${VERSION}`
  const repository = "https://github.com/cacheplane/b4run"
  const statement = {
    _type: "https://in-toto.io/Statement/v1",
    subject: [
      {
        name: "manifest.json",
        digest: { sha256: prepared.record.manifestSha256 },
      },
      ...prepared.manifest.packages.map((pkg) => ({
        name: pkg.filename,
        digest: { sha256: pkg.sha256 },
      })),
    ],
    predicateType: "https://slsa.dev/provenance/v1",
    predicate: {
      buildDefinition: {
        buildType: "https://slsa-framework.github.io/github-actions-buildtypes/workflow/v1",
        externalParameters: {
          workflow: { ref, repository, path: ".github/workflows/release.yml" },
        },
        internalParameters: { github: { event_name: "workflow_dispatch" } },
        resolvedDependencies: [
          {
            uri: `git+${repository}@${ref}`,
            digest: { gitCommit: COMMIT_SHA },
          },
        ],
      },
      runDetails: {
        builder: { id: "https://github.com/actions/runner/github-hosted" },
        metadata: {
          invocationId: `https://github.com/cacheplane/b4run/actions/runs/${workflowRunId}/attempts/${runAttempt}`,
        },
      },
    },
  }
  return Buffer.from(
    `${JSON.stringify({
      mediaType: "application/vnd.dev.sigstore.bundle.v0.3+json",
      verificationMaterial: {
        certificate: { rawBytes: "fixture" },
        tlogEntries: [{}],
        timestampVerificationData: { rfc3161Timestamps: [] },
      },
      dsseEnvelope: {
        payload: Buffer.from(JSON.stringify(statement), "utf8").toString("base64"),
        payloadType: "application/vnd.in-toto+json",
        signatures: [{ sig: "verified-by-gh", keyid: "" }],
      },
    })}\n`,
    "utf8",
  )
}

function attestationVerifier(calls, status = "VERIFIED") {
  return {
    async verify(input) {
      calls.push(input)
      return { status, subjects: status === "VERIFIED" ? input.subjects : [] }
    },
  }
}

function attestedReleaseFixture({ ci, packageOrder } = {}) {
  const prepared = preparedArtifactFixture({
    ...(packageOrder === undefined ? {} : { packageOrder }),
    ...(ci === undefined ? {} : { ci }),
  })
  const bundleBytes = new Map()
  const bundle = productionAttestationBundle(prepared)
  const subjects = [
    {
      subjectName: "manifest.json",
      subjectSha256: prepared.record.manifestSha256,
      bundleName: "manifest.json.intoto.jsonl",
    },
    ...prepared.manifest.packages.map((pkg) => ({
      subjectName: pkg.filename,
      subjectSha256: pkg.sha256,
      bundleName: `${pkg.filename}.intoto.jsonl`,
    })),
  ].map((subject) => {
    bundleBytes.set(subject.bundleName, bundle)
    return { ...subject, bundleSha256: digest(bundle) }
  })
  const baseEntries = [
    { name: "release-record.json", sha256: digest(prepared.recordBytes) },
    { name: "manifest.json", sha256: digest(prepared.manifestBytes) },
    ...subjects.slice(1).map((subject) => ({
      name: subject.subjectName,
      sha256: subject.subjectSha256,
    })),
    ...subjects.map((subject) => ({
      name: subject.bundleName,
      sha256: subject.bundleSha256,
    })),
  ]
  const marker = {
    schemaVersion: 1,
    epoch: "fixed-group-v1",
    revision: 2,
    phase: "ESCROWED",
    version: VERSION,
    commitSha: COMMIT_SHA,
    tag: `v${VERSION}`,
    manifestSha256: prepared.record.manifestSha256,
    releaseRecordSha256: digest(prepared.recordBytes),
    baseAssetSetSha256: digest(Buffer.from(`${JSON.stringify(baseEntries)}\n`, "utf8")),
    attestationSet: {
      repository: "cacheplane/b4run",
      workflow: ".github/workflows/release.yml",
      sourceRef: `refs/tags/v${VERSION}`,
      commitSha: COMMIT_SHA,
      workflowRunId: 200,
      runAttempt: 1,
      subjects,
    },
    npmEvidenceSha256: null,
    smoke: null,
    audit: null,
    abandonmentSha256: null,
  }
  const body = canonicalReleaseBody({ marker, manifest: prepared.manifest })
  const bytesByName = new Map([
    ["release-record.json", prepared.recordBytes],
    ["manifest.json", prepared.manifestBytes],
    ...prepared.manifest.packages.map((pkg) => [pkg.filename, packageBytes(pkg.name)]),
    ...bundleBytes,
  ])
  const bytesById = new Map()
  const assets = baseEntries.map((entry, index) => {
    const id = 1_000 + index
    bytesById.set(id, bytesByName.get(entry.name))
    return {
      id,
      name: entry.name,
      digest: `sha256:${entry.sha256}`,
      size: bytesByName.get(entry.name).length,
    }
  })
  return {
    manifest: prepared.manifest,
    marker,
    assets,
    bytesById,
    release: {
      id: 900,
      name: `B4 v${VERSION}`,
      tag_name: `v${VERSION}`,
      target_commitish: "main",
      draft: true,
      immutable: false,
      prerelease: false,
      body,
    },
  }
}

function attachingReleaseFixture(retainedNames = ["release-record.json", "manifest.json"]) {
  const escrow = attestedReleaseFixture()
  const prepared = preparedArtifactFixture()
  const marker = {
    ...escrow.marker,
    revision: 1,
    phase: "ATTACHING",
    baseAssetSetSha256: null,
    attestationSet: null,
  }
  const retained =
    retainedNames === "all"
      ? escrow.assets
      : escrow.assets.filter((asset) => new Set(retainedNames).has(asset.name))
  assert.equal(retained.length, retainedNames === "all" ? 45 : retainedNames.length)
  return {
    ...escrow,
    prepared,
    marker,
    assets: retained,
    release: {
      ...escrow.release,
      body: canonicalReleaseBody({ marker, manifest: escrow.manifest }),
    },
  }
}

function npmCompletedReleaseFixture({ smokeReceiptCount = 0, packageOrder } = {}) {
  const escrow = attestedReleaseFixture({ packageOrder })
  const npmEvidence = completeNpmEvidenceFixture(escrow.manifest)
  const npmEvidenceSha256 = digest(
    canonicalNpmEvidenceBytes(npmEvidence, {
      candidate: candidate(),
      manifest: escrow.manifest,
      manifestSha256: escrow.marker.manifestSha256,
    }),
  )
  const smoke = durableSmokeFixture(escrow.marker.manifestSha256)
  const markerlessSmokeAssets = smoke.assets.slice(0, smokeReceiptCount)
  const marker = {
    ...escrow.marker,
    revision: 3,
    phase: "NPM_COMPLETE",
    npmEvidenceSha256,
  }
  const bytesById = new Map(escrow.bytesById)
  for (const asset of markerlessSmokeAssets) {
    bytesById.set(asset.id, smoke.bytesById.get(asset.id))
  }
  return {
    ...escrow,
    marker,
    markerlessSmokeAssets,
    assets: [...escrow.assets, ...markerlessSmokeAssets],
    bytesById,
    release: {
      ...escrow.release,
      body: canonicalReleaseBody({ marker, manifest: null }),
    },
  }
}

function smokeCompletedReleaseFixture() {
  const escrow = attestedReleaseFixture()
  const npmEvidence = completeNpmEvidenceFixture(escrow.manifest)
  const npmEvidenceSha256 = digest(
    canonicalNpmEvidenceBytes(npmEvidence, {
      candidate: candidate(),
      manifest: escrow.manifest,
      manifestSha256: escrow.marker.manifestSha256,
    }),
  )
  const smoke = durableSmokeFixture(escrow.marker.manifestSha256)
  const marker = {
    ...escrow.marker,
    revision: 4,
    phase: "SMOKES_COMPLETE",
    npmEvidenceSha256,
    smoke: smoke.descriptor,
  }
  const bytesById = new Map(escrow.bytesById)
  for (const asset of smoke.assets) bytesById.set(asset.id, smoke.bytesById.get(asset.id))
  return {
    ...escrow,
    marker,
    assets: [...escrow.assets, ...smoke.assets],
    bytesById,
    release: {
      ...escrow.release,
      body: canonicalReleaseBody({ marker, manifest: null }),
    },
  }
}

function durableSmokeFixture(manifestSha256) {
  const workflowRunId = 400
  const runAttempt = 1
  const receiptBytes = REQUIRED_RELEASE_SMOKE_LANES.map((lane) =>
    canonicalSmokeResultBytes({
      schemaVersion: 1,
      lane,
      version: VERSION,
      commitSha: COMMIT_SHA,
      manifestSha256,
      workflowRunId,
      runAttempt,
      startedAt: "2026-08-25T08:00:00.000Z",
      finishedAt: "2026-08-25T08:01:00.000Z",
      checks: [{ name: "published-artifacts", conclusion: "success", detail: "exact" }],
      conclusion: "success",
    }),
  )
  const receipts = REQUIRED_RELEASE_SMOKE_LANES.map((lane, index) => ({
    lane,
    workflowRunId,
    runAttempt,
    releaseAssetId: 3_000 + index,
    releaseAssetName: `smoke-result-${lane}-${workflowRunId}-${runAttempt}.json`,
    receiptSha256: digest(receiptBytes[index]),
  }))
  const descriptor = {
    workflow: ".github/workflows/release.yml",
    workflowRunId,
    runAttempt,
    requiredLanes: [...REQUIRED_RELEASE_SMOKE_LANES],
    artifacts: receipts.map((receipt, index) => ({
      lane: receipt.lane,
      actionsArtifactId: String(4_000 + index),
      actionsArtifactName: `smoke-result-${receipt.lane}-${workflowRunId}-${runAttempt}`,
      actionsArtifactUrl: `https://github.com/cacheplane/b4run/actions/runs/${workflowRunId}/artifacts/${4_000 + index}`,
      actionsArtifactServiceDigest: `sha256:${"8".repeat(64)}`,
      releaseAssetId: receipt.releaseAssetId,
      releaseAssetName: receipt.releaseAssetName,
      receiptSha256: receipt.receiptSha256,
    })),
    receiptAssets: receipts,
    aggregateSha256: digest(
      canonicalAggregateSmokeResultBytes(
        aggregateSmokeResults(receiptBytes, {
          version: VERSION,
          commitSha: COMMIT_SHA,
          manifestSha256,
          workflowRunId,
          runAttempt,
        }),
      ),
    ),
  }
  const bytesById = new Map()
  const assets = receipts.map((receipt, index) => {
    const bytes = receiptBytes[index]
    bytesById.set(receipt.releaseAssetId, bytes)
    return {
      id: receipt.releaseAssetId,
      name: receipt.releaseAssetName,
      digest: `sha256:${receipt.receiptSha256}`,
      size: bytes.byteLength,
    }
  })
  return { descriptor, assets, bytesById }
}

function auditedReleaseFixture() {
  const escrow = smokeCompletedReleaseFixture()
  const npmEvidence = completeNpmEvidenceFixture(escrow.manifest)
  const npmEvidenceSha256 = digest(
    canonicalNpmEvidenceBytes(npmEvidence, {
      candidate: candidate(),
      manifest: escrow.manifest,
      manifestSha256: escrow.marker.manifestSha256,
    }),
  )
  const auditResult = {
    schemaVersion: 1,
    version: VERSION,
    commitSha: COMMIT_SHA,
    manifestSha256: escrow.marker.manifestSha256,
    workflowRunId: 700,
    runAttempt: 2,
    startedAt: "2026-08-25T10:00:00.000Z",
    finishedAt: "2026-08-25T10:01:00.000Z",
    conclusion: "success",
    checks: [{ name: "published-artifacts", conclusion: "success", detail: "exact" }],
  }
  const auditBytes = canonicalAuditResultBytes(auditResult)
  const auditSha256 = digest(auditBytes)
  const marker = {
    ...escrow.marker,
    revision: 7,
    phase: "AUDIT_VERIFIED",
    npmEvidenceSha256,
    audit: {
      workflow: ".github/workflows/published-artifact-verify.yml",
      workflowRunId: auditResult.workflowRunId,
      runUrl: `https://api.github.com/repos/cacheplane/b4run/actions/runs/${auditResult.workflowRunId}`,
      htmlUrl: `https://github.com/cacheplane/b4run/actions/runs/${auditResult.workflowRunId}`,
      runAttempt: auditResult.runAttempt,
      attemptAssetName: `audit-attempt-${auditResult.workflowRunId}-${auditResult.runAttempt}.json`,
      attemptSha256: auditSha256,
      canonicalSha256: auditSha256,
      conclusion: "success",
    },
  }
  const bytesById = new Map(escrow.bytesById)
  const terminal = [marker.audit.attemptAssetName, "audit-result.json"].map((name, index) => {
    const id = 2_000 + index
    bytesById.set(id, auditBytes)
    return {
      id,
      name,
      digest: `sha256:${auditSha256}`,
      size: auditBytes.length,
    }
  })
  return {
    ...escrow,
    marker,
    auditResult,
    assets: [...escrow.assets, ...terminal],
    bytesById,
    release: {
      ...escrow.release,
      draft: false,
      immutable: true,
      body: canonicalReleaseBody({ marker, manifest: null }),
    },
    run: {
      id: auditResult.workflowRunId,
      run_attempt: auditResult.runAttempt,
      head_sha: COMMIT_SHA,
      head_branch: `v${VERSION}`,
      event: "workflow_dispatch",
      path: ".github/workflows/published-artifact-verify.yml",
      status: "completed",
      conclusion: "success",
    },
    jobs: [
      {
        id: 7_001,
        runAttempt: 1,
        name: "verify",
        status: "completed",
        conclusion: "failure",
        startedAt: "2026-08-25T09:00:00.000Z",
        completedAt: "2026-08-25T09:01:00.000Z",
      },
      {
        id: 7_002,
        runAttempt: 2,
        name: "verify",
        status: "completed",
        conclusion: "success",
        startedAt: "2026-08-25T10:00:00.000Z",
        completedAt: "2026-08-25T10:01:00.000Z",
      },
    ],
  }
}

function retryableReleaseFixture() {
  const audited = auditedReleaseFixture()
  const auditResult = {
    ...audited.auditResult,
    conclusion: "failure",
    checks: [
      {
        name: "published-artifacts",
        conclusion: "failure",
        detail: "timed out",
      },
    ],
  }
  const auditBytes = canonicalAuditResultBytes(auditResult)
  const auditSha256 = digest(auditBytes)
  const marker = {
    ...audited.marker,
    revision: 6,
    phase: "AUDIT_RETRYABLE",
    audit: {
      ...audited.marker.audit,
      attemptSha256: auditSha256,
      canonicalSha256: null,
      conclusion: "failure",
    },
  }
  const bytesById = new Map(audited.bytesById)
  bytesById.set(2_000, auditBytes)
  return {
    ...audited,
    marker,
    auditResult,
    assets: [
      ...audited.assets.filter(
        (asset) =>
          asset.name !== audited.marker.audit.attemptAssetName &&
          asset.name !== "audit-result.json",
      ),
      {
        id: 2_000,
        name: marker.audit.attemptAssetName,
        digest: `sha256:${auditSha256}`,
        size: auditBytes.length,
      },
    ],
    bytesById,
    release: {
      ...audited.release,
      draft: true,
      immutable: false,
      body: canonicalReleaseBody({ marker, manifest: null }),
    },
    run: { ...audited.run, conclusion: "timed_out" },
    jobs: audited.jobs.map((job) =>
      job.runAttempt === auditResult.runAttempt ? { ...job, conclusion: "cancelled" } : job,
    ),
  }
}

function dispatchedAttemptFixture({
  auditResult: resultOverrides = {},
  run: runOverrides = {},
  extraJobs = false,
  assetName = null,
  listedDigest = null,
  noncanonical = false,
  canonical = null,
  omitAttempt = false,
  duplicateAttempt = false,
} = {}) {
  const audited = auditedReleaseFixture()
  const auditResult = { ...audited.auditResult, ...resultOverrides }
  if (auditResult.conclusion === "failure") {
    auditResult.checks = [{ name: "published-artifacts", conclusion: "failure", detail: "failed" }]
  }
  const canonicalBytes = canonicalAuditResultBytes(auditResult)
  const auditBytes = noncanonical
    ? Buffer.from(`${JSON.stringify(auditResult, null, 2)}\n`)
    : canonicalBytes
  const marker = {
    ...audited.marker,
    revision: 6,
    phase: "AUDIT_DISPATCHED",
    audit: {
      ...audited.marker.audit,
      runAttempt: null,
      attemptAssetName: null,
      attemptSha256: null,
      canonicalSha256: null,
      conclusion: null,
    },
  }
  const bytesById = new Map(audited.bytesById)
  const baseAssets = audited.assets.filter(
    (asset) =>
      asset.name !== audited.marker.audit.attemptAssetName && asset.name !== "audit-result.json",
  )
  const terminal = [
    [
      2_000,
      assetName ?? `audit-attempt-${auditResult.workflowRunId}-${auditResult.runAttempt}.json`,
      auditBytes,
    ],
  ]
  if (omitAttempt) terminal.pop()
  if (canonical === "identical" || canonical === "duplicate") {
    terminal.push([2_001, "audit-result.json", canonicalBytes])
  }
  if (canonical === "duplicate") terminal.push([2_003, "audit-result.json", canonicalBytes])
  if (canonical === "different") {
    terminal.push([
      2_001,
      "audit-result.json",
      canonicalAuditResultBytes({ ...auditResult, finishedAt: "2026-08-25T10:02:00.000Z" }),
    ])
  }
  if (duplicateAttempt) {
    const earlier = { ...auditResult, runAttempt: 1, conclusion: "failure" }
    earlier.checks = [{ name: "published-artifacts", conclusion: "failure", detail: "failed" }]
    terminal.push([
      2_002,
      `audit-attempt-${earlier.workflowRunId}-1.json`,
      canonicalAuditResultBytes(earlier),
    ])
  }
  const assets = [
    ...baseAssets,
    ...terminal.map(([id, name, bytes], index) => {
      bytesById.set(id, bytes)
      return {
        id,
        name,
        digest: `sha256:${index === 0 && listedDigest !== null ? listedDigest : digest(bytes)}`,
        size: bytes.length,
      }
    }),
  ]
  const run = { ...audited.run, ...runOverrides }
  let jobs = audited.jobs
  if (auditResult.conclusion === "failure" || run.conclusion === "failure") {
    jobs = jobs.map((job) =>
      job.runAttempt === auditResult.runAttempt ? { ...job, conclusion: "failure" } : job,
    )
  }
  if (run.status === "in_progress") {
    jobs = jobs.map((job) =>
      job.runAttempt === auditResult.runAttempt
        ? { ...job, status: "in_progress", conclusion: null, completedAt: null }
        : job,
    )
  }
  if (extraJobs) {
    jobs = [
      ...jobs.map((job) =>
        job.runAttempt === auditResult.runAttempt ? { ...job, conclusion: "failure" } : job,
      ),
      {
        id: 7_003,
        runAttempt: 3,
        name: "verify",
        status: "completed",
        conclusion: "success",
        startedAt: "2026-08-25T11:00:00.000Z",
        completedAt: "2026-08-25T11:01:00.000Z",
      },
    ]
  }
  return {
    ...audited,
    marker,
    auditResult,
    assets,
    bytesById,
    release: {
      ...audited.release,
      draft: true,
      immutable: false,
      body: canonicalReleaseBody({ marker, manifest: null }),
    },
    run,
    jobs,
  }
}

function abandonedReleaseFixture() {
  const packageNames = [...CANONICAL_RELEASE_PACKAGE_ORDER].sort()
  const packages = packageNames.map((name) => ({
    name,
    version: VERSION,
    status: "ABSENT",
    httpStatus: 404,
    code: "E404",
  }))
  const tombstone = {
    schemaVersion: 1,
    version: VERSION,
    commitSha: COMMIT_SHA,
    tag: `v${VERSION}`,
    predecessor: {
      state: "CANDIDATE_TAGGED",
      releaseStatus: "absent",
      releaseId: null,
      bodySha256: null,
      marker: null,
      artifact: {
        manifestSha256: null,
        releaseRecordSha256: null,
        baseAssetSetSha256: null,
        attestationSet: null,
      },
    },
    reason: "approved prepublication abandonment",
    actor: "release-owner",
    actorId: 87,
    recordedAt: "2026-08-25T10:04:00.000Z",
    approval: {
      environment: "release-abandonment",
      environmentId: 88,
      reviewerId: 89,
      reviewer: "release-reviewer",
      state: "approved",
      observedAt: "2026-08-25T10:00:00.000Z",
      workflowRunId: 101,
      runAttempt: 1,
    },
    actionsHistory: {
      workflowRunId: 101,
      runAttempt: 1,
      observedAt: "2026-08-25T10:03:30.000Z",
      publishJobStarted: false,
      registryMutationStarted: false,
    },
    observations: [
      {
        workflowRunId: 101,
        runAttempt: 1,
        observedAt: "2026-08-25T10:01:00.000Z",
        packages,
      },
      {
        workflowRunId: 101,
        runAttempt: 1,
        observedAt: "2026-08-25T10:03:00.000Z",
        packages,
      },
    ],
  }
  const bytes = canonicalAbandonmentBytes(tombstone)
  const sha256 = digest(bytes)
  const marker = abandonmentReleaseMarker({
    candidate: candidate(),
    artifact: {
      manifestSha256: null,
      releaseRecordSha256: null,
      baseAssetSetSha256: null,
      attestationSet: null,
    },
    abandonmentSha256: sha256,
  })
  return {
    marker,
    tombstone,
    bytes,
    sha256,
    assets: [
      {
        id: 3_000,
        name: "abandonment.json",
        digest: `sha256:${sha256}`,
        size: bytes.length,
      },
    ],
    release: {
      id: 901,
      name: `B4 v${VERSION} (abandoned before publication)`,
      tag_name: `v${VERSION}`,
      target_commitish: "main",
      draft: true,
      immutable: false,
      prerelease: false,
      body: canonicalAbandonmentReleaseBody({ marker, tombstone }),
    },
  }
}

function preparedAbandonedReleaseFixture(prepared) {
  const tagged = abandonedReleaseFixture()
  const artifact = {
    manifestSha256: prepared.record.manifestSha256,
    releaseRecordSha256: digest(prepared.recordBytes),
    baseAssetSetSha256: null,
    attestationSet: null,
  }
  const tombstone = {
    ...tagged.tombstone,
    predecessor: {
      state: "ARTIFACTS_PREPARED",
      releaseStatus: "absent",
      releaseId: null,
      bodySha256: null,
      marker: null,
      artifact,
    },
  }
  const bytes = canonicalAbandonmentBytes(tombstone)
  const sha256 = digest(bytes)
  const marker = abandonmentReleaseMarker({
    candidate: candidate(),
    artifact,
    abandonmentSha256: sha256,
  })
  return {
    marker,
    tombstone,
    bytes,
    sha256,
    assets: [
      {
        id: 3_002,
        name: "abandonment.json",
        digest: `sha256:${sha256}`,
        size: bytes.length,
      },
    ],
    release: {
      id: 902,
      name: `B4 v${VERSION} (abandoned before publication)`,
      tag_name: `v${VERSION}`,
      target_commitish: "main",
      draft: true,
      immutable: false,
      prerelease: false,
      body: canonicalAbandonmentReleaseBody({ marker, tombstone }),
    },
  }
}

function strongAbandonedReleaseFixture(retainedNames) {
  const escrow = attestedReleaseFixture()
  const tagged = abandonedReleaseFixture()
  const predecessor = {
    state: "CANDIDATE_ESCROWED",
    releaseStatus: "draft",
    releaseId: escrow.release.id,
    bodySha256: digest(Buffer.from(escrow.release.body, "utf8")),
    marker: escrow.marker,
    artifact: {
      manifestSha256: escrow.marker.manifestSha256,
      releaseRecordSha256: escrow.marker.releaseRecordSha256,
      baseAssetSetSha256: escrow.marker.baseAssetSetSha256,
      attestationSet: escrow.marker.attestationSet,
    },
  }
  const tombstone = { ...tagged.tombstone, predecessor }
  const tombstoneBytes = canonicalAbandonmentBytes(tombstone)
  const tombstoneSha256 = digest(tombstoneBytes)
  const marker = abandonmentReleaseMarker({
    candidate: candidate(),
    artifact: {
      manifestSha256: escrow.marker.manifestSha256,
      releaseRecordSha256: escrow.marker.releaseRecordSha256,
      baseAssetSetSha256: escrow.marker.baseAssetSetSha256,
      attestationSet: escrow.marker.attestationSet,
    },
    abandonmentSha256: tombstoneSha256,
    previousMarker: escrow.marker,
  })
  const retained =
    retainedNames === "all"
      ? escrow.assets
      : escrow.assets.filter((asset) => retainedNames.includes(asset.name))
  assert.equal(retained.length, retainedNames === "all" ? 45 : retainedNames.length)
  const tombstoneAsset = {
    id: 3_001,
    name: "abandonment.json",
    digest: `sha256:${tombstoneSha256}`,
    size: tombstoneBytes.length,
  }
  return {
    marker,
    assets: [...retained, tombstoneAsset],
    bytesById: new Map([...escrow.bytesById, [tombstoneAsset.id, tombstoneBytes]]),
    release: {
      id: escrow.release.id,
      name: `B4 v${VERSION} (abandoned before publication)`,
      tag_name: `v${VERSION}`,
      target_commitish: "main",
      draft: true,
      immutable: false,
      prerelease: false,
      body: canonicalAbandonmentReleaseBody({
        marker,
        tombstone,
        previousMarker: escrow.marker,
      }),
    },
  }
}

function cliCandidateDependencies(cwd) {
  const immutableInventory = {
    async read({ ref }) {
      const version = ref === PARENT_SHA ? "0.8.21" : VERSION
      return {
        status: "valid",
        packages: [...CANONICAL_RELEASE_PACKAGE_ORDER].sort().map((name) => ({ name, version })),
      }
    },
  }
  return {
    cwd,
    git: {
      ...gitReader(),
      async listFirstParentHistory() {
        return [COMMIT_SHA]
      },
      async firstParent() {
        return PARENT_SHA
      },
      async isAncestor() {
        return true
      },
      async listTree() {
        return "scripts/release/controller-schema.json\n"
      },
      async showFile() {
        return `${JSON.stringify(MARKER)}\n`
      },
    },
    inventory: immutableInventory,
    githubReader: githubReader(),
    npm: npmReader(),
    attestations: attestationVerifier([]),
    controllerMarker: MARKER,
  }
}

function packageEntry(name) {
  const bytes = packageBytes(name)
  const sha512 = createHash("sha512").update(bytes).digest("hex")
  const stem = name.startsWith("@") ? name.slice(1).replaceAll("/", "-") : name
  return {
    name,
    version: VERSION,
    filename: `${stem}-${VERSION}.tgz`,
    size: bytes.length,
    sha256: digest(bytes),
    sha512,
    npmIntegrity: `sha512-${Buffer.from(sha512, "hex").toString("base64")}`,
    access: "public",
  }
}

function packageBytes(name) {
  return Buffer.from(`packed:${name}`, "utf8")
}

function npmTarballUrl(name, version) {
  const unscopedName = name.includes("/") ? name.slice(name.lastIndexOf("/") + 1) : name
  return `https://registry.npmjs.org/${name}/-/${unscopedName}-${version}.tgz`
}

function digest(bytes) {
  return createHash("sha256").update(bytes).digest("hex")
}

function storedZip(files) {
  const locals = []
  const centrals = []
  let offset = 0
  for (const file of files) {
    const name = Buffer.from(file.name)
    const bytes = Buffer.from(file.bytes)
    const local = Buffer.alloc(30 + name.length + bytes.length)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0, 6)
    local.writeUInt16LE(0, 8)
    local.writeUInt32LE(bytes.length, 18)
    local.writeUInt32LE(bytes.length, 22)
    local.writeUInt16LE(name.length, 26)
    name.copy(local, 30)
    bytes.copy(local, 30 + name.length)
    locals.push(local)

    const central = Buffer.alloc(46 + name.length)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0, 8)
    central.writeUInt16LE(0, 10)
    central.writeUInt32LE(bytes.length, 20)
    central.writeUInt32LE(bytes.length, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt32LE(offset, 42)
    name.copy(central, 46)
    centrals.push(central)
    offset += local.length
  }
  const centralOffset = offset
  const centralSize = centrals.reduce((total, entry) => total + entry.length, 0)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(centralSize, 12)
  end.writeUInt32LE(centralOffset, 16)
  return Buffer.concat([...locals, ...centrals, end])
}

function recordFor(overrides = {}) {
  const value = terminalRecordFixture()
  const retag = (set) => ({ ...set, commitSha: COMMIT_SHA })
  return {
    ...value,
    commitSha: COMMIT_SHA,
    tag: { ...value.tag, commitSha: COMMIT_SHA },
    predecessor: {
      ...value.predecessor,
      marker: {
        ...value.predecessor.marker,
        commitSha: COMMIT_SHA,
        attestationSet: retag(value.predecessor.marker.attestationSet),
      },
      artifact: {
        ...value.predecessor.artifact,
        attestationSet: retag(value.predecessor.artifact.attestationSet),
      },
    },
    ...overrides,
  }
}

function escrowTerminalRecord(escrow, overrides = {}) {
  const base = recordFor()
  const marker = escrow.marker
  return {
    ...base,
    predecessor: {
      state: "CANDIDATE_ESCROWED",
      releaseId: escrow.release.id,
      releaseStatus: "draft",
      bodySha256: digest(Buffer.from(escrow.release.body, "utf8")),
      marker,
      artifact: {
        manifestSha256: marker.manifestSha256,
        releaseRecordSha256: marker.releaseRecordSha256,
        baseAssetSetSha256: marker.baseAssetSetSha256,
        attestationSet: marker.attestationSet,
      },
    },
    evidence: {
      ...base.evidence,
      escrowAssets: escrow.assets.map((asset) => ({
        id: asset.id,
        name: asset.name,
        sha256: asset.digest.slice("sha256:".length),
      })),
    },
    ...overrides,
  }
}

function recordedGit(bytes) {
  return gitReader({
    async listTree({ ref }) {
      assert.equal(ref, "HEAD")
      return "package.json\nscripts/release/terminal-records/v0.8.22.json\n"
    },
    async showFile({ ref, path: filePath }) {
      assert.equal(ref, "HEAD")
      assert.equal(filePath, "scripts/release/terminal-records/v0.8.22.json")
      return bytes.toString("utf8")
    },
  })
}

function stampedTerminalDraft(escrow, value) {
  const bytes = canonicalTerminalRecordBytes(value)
  const sha256 = digest(bytes)
  const marker = abandonmentReleaseMarker({
    candidate: candidate(),
    artifact: value.predecessor.artifact,
    abandonmentSha256: sha256,
    previousMarker: value.predecessor.marker,
  })
  const tombstoneAsset = {
    id: 3_100,
    name: "abandonment.json",
    digest: `sha256:${sha256}`,
    size: bytes.length,
  }
  return {
    bytes,
    sha256,
    marker,
    assets: [...escrow.assets, tombstoneAsset],
    bytesById: new Map([...escrow.bytesById, [tombstoneAsset.id, bytes]]),
    release: {
      ...escrow.release,
      name: `B4 v${VERSION} (abandoned before publication)`,
      body: canonicalAbandonmentReleaseBody({
        marker,
        tombstone: value,
        previousMarker: value.predecessor.marker,
      }),
    },
  }
}

function releaseReader(fixture) {
  return {
    async listReleases() {
      return present("releases", [fixture.release])
    },
    async getRelease({ releaseId }) {
      assert.equal(releaseId, fixture.release.id)
      return present("release", fixture.release)
    },
    async listReleaseAssets({ releaseId }) {
      assert.equal(releaseId, fixture.release.id)
      return present("release-assets", fixture.assets)
    },
    async downloadReleaseAsset({ assetId }) {
      const bytes = fixture.bytesById.get(Number(assetId))
      assert.ok(bytes)
      return binary("release-asset-download", bytes)
    },
  }
}

test("a committed terminal record makes the candidate terminal even when no draft is visible", async () => {
  const bytes = canonicalTerminalRecordBytes(recordFor())
  const { observation, diagnostics } = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: recordedGit(bytes),
    github: githubReader(),
    npm: npmReader(),
  })
  assert.deepEqual(diagnostics, [])
  assert.equal(observation.release.status, "absent")
  assert.deepEqual(observation.abandonment, {
    requested: true,
    recorded: true,
    predecessor: "CANDIDATE_ESCROWED",
  })
  const plan = planRelease({ candidate: candidate(), observation, mode: "controller" })
  assert.equal(plan.state, "ABANDONED_PREPUBLICATION")
  assert.equal(plan.disposition, "noop")
  assert.deepEqual(plan.conflicts, [])
})

test("a terminal record with a published package blocks with TERMINAL_RECORD_PUBLISHED_VERSION", async () => {
  const bytes = canonicalTerminalRecordBytes(recordFor())
  const npm = npmReader({
    async observePackageVersion({ name, version }) {
      if (name !== "@b4run/core") return envelope("ABSENT", "package-version", 404, "E404")
      return {
        status: "PRESENT",
        operation: "package-version",
        httpStatus: 200,
        code: null,
        package: {
          name,
          version,
          tarballUrl: npmTarballUrl(name, version),
          shasum: "1".repeat(40),
          integrity: packageEntry(name).npmIntegrity,
          distTags: { latest: version },
          latest: version,
        },
      }
    },
  })
  const { observation, diagnostics } = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: recordedGit(bytes),
    github: githubReader(),
    npm,
  })
  assert.ok(diagnostics.some((entry) => entry.code === "TERMINAL_RECORD_PUBLISHED_VERSION"))
  const plan = planRelease({ candidate: candidate(), observation, mode: "controller" })
  assert.equal(plan.disposition, "blocked")
})

test("a terminal record with a visible unstamped escrow draft blocks with TERMINAL_RECORD_MISMATCH", async () => {
  const escrow = attestedReleaseFixture()
  const value = escrowTerminalRecord(escrow)
  const bytes = canonicalTerminalRecordBytes(value)
  const github = githubReader(releaseReader(escrow))
  const { diagnostics, observation } = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: recordedGit(bytes),
    github,
    npm: npmReader(),
    attestations: attestationVerifier([]),
  })
  assert.ok(diagnostics.some((entry) => entry.code === "TERMINAL_RECORD_MISMATCH"))
  assert.equal(observation.abandonment.recorded, false)
  assert.equal(observation.release.status, "ambiguous")
  assert.equal(
    planRelease({ candidate: candidate(), observation, mode: "controller" }).disposition,
    "blocked",
  )
})

// Regression guard against a FALSE mismatch: this passes without the terminal-record code too,
// because mapProductionAbandonmentRelease already records the abandonment from the draft alone.
// The positive branch of terminalRecordMatchesRelease is therefore not independently observable
// here; its job is to not fire, which is exactly what this test pins.
test("a terminal record with a visible stamped draft that matches is terminal with no diagnostics", async () => {
  const escrow = attestedReleaseFixture()
  const value = escrowTerminalRecord(escrow)
  const stamped = stampedTerminalDraft(escrow, value)
  const github = githubReader(releaseReader(stamped))
  const { diagnostics, observation } = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: recordedGit(stamped.bytes),
    github,
    npm: npmReader(),
    attestations: attestationVerifier([]),
  })
  assert.deepEqual(diagnostics, [])
  assert.equal(observation.release.status, "draft")
  assert.equal(observation.release.marker.phase, "ABANDONED_PREPUBLICATION")
  assert.deepEqual(observation.abandonment, {
    requested: true,
    recorded: true,
    predecessor: "CANDIDATE_ESCROWED",
  })
  const plan = planRelease({ candidate: candidate(), observation, mode: "controller" })
  assert.equal(plan.state, "ABANDONED_PREPUBLICATION")
  assert.deepEqual(plan.conflicts, [])
})

test("a visible stamped draft whose tombstone digest differs from the committed record blocks with TERMINAL_RECORD_MISMATCH", async () => {
  const escrow = attestedReleaseFixture()
  const committed = escrowTerminalRecord(escrow)
  const other = escrowTerminalRecord(escrow, {
    reason: "a different reason for the very same abandoned candidate",
  })
  const stamped = stampedTerminalDraft(escrow, other)
  assert.notEqual(digest(canonicalTerminalRecordBytes(committed)), stamped.sha256)
  const github = githubReader(releaseReader(stamped))
  const { diagnostics, observation } = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: recordedGit(canonicalTerminalRecordBytes(committed)),
    github,
    npm: npmReader(),
    attestations: attestationVerifier([]),
  })
  assert.ok(diagnostics.some((entry) => entry.code === "TERMINAL_RECORD_MISMATCH"))
  assert.equal(observation.abandonment.recorded, false)
  assert.equal(observation.release.status, "ambiguous")
  assert.equal(
    planRelease({ candidate: candidate(), observation, mode: "controller" }).disposition,
    "blocked",
  )
})

test("a malformed terminal record blocks the observation with TERMINAL_RECORD_INVALID", async () => {
  const git = gitReader({
    async listTree() {
      return "scripts/release/terminal-records/v0.8.22.json\n"
    },
    async showFile() {
      return "{}\n"
    },
  })
  const { diagnostics, observation } = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git,
    github: githubReader(),
    npm: npmReader(),
  })
  assert.ok(diagnostics.some((entry) => entry.code === "TERMINAL_RECORD_INVALID"))
  assert.equal(
    planRelease({ candidate: candidate(), observation, mode: "controller" }).disposition,
    "blocked",
  )
})

test("a terminal record for another candidate is never used and blocks with TERMINAL_RECORD_FOREIGN", async () => {
  // The unmodified fixture record names commit 2a80dee..., not this test's candidate.
  const bytes = canonicalTerminalRecordBytes(terminalRecordFixture())
  const { observation, diagnostics } = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git: recordedGit(bytes),
    github: githubReader(),
    npm: npmReader(),
  })
  assert.notEqual(diagnostics.length, 0)
  assert.ok(diagnostics.some((entry) => entry.code === "TERMINAL_RECORD_FOREIGN"))
  assert.ok(!diagnostics.some((entry) => entry.code === "TERMINAL_RECORD_MISMATCH"))
  assert.equal(observation.abandonment.recorded, false)
  assert.equal(observation.release.status, "ambiguous")
  assert.equal(
    planRelease({ candidate: candidate(), observation, mode: "controller" }).disposition,
    "blocked",
  )
})

test("an unreadable terminal record tree is reported as TERMINAL_RECORD_UNREADABLE, not invalid", async () => {
  const git = gitReader({
    async listTree() {
      throw new Error("git process exited with code 128")
    },
  })
  const { observation, diagnostics } = await observeProductionCandidate({
    terminalRecordRef: "HEAD",
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    git,
    github: githubReader(),
    npm: npmReader(),
  })
  assert.ok(diagnostics.some((entry) => entry.code === "TERMINAL_RECORD_UNREADABLE"))
  assert.ok(!diagnostics.some((entry) => entry.code === "TERMINAL_RECORD_INVALID"))
  assert.equal(observation.release.status, "ambiguous")
  assert.equal(
    planRelease({ candidate: candidate(), observation, mode: "controller" }).disposition,
    "blocked",
  )
})

test("the production observer and resolver both require an explicit terminal record ref", async () => {
  await assert.rejects(
    observeProductionCandidate({
      candidate: candidate(),
      inventory: inventory(),
      marker: MARKER,
      git: gitReader(),
      github: githubReader(),
      npm: npmReader(),
    }),
    /Terminal record ref is invalid/u,
  )
  await assert.rejects(
    resolveProductionCandidate({
      terminalRecordRef: "",
      event: { ref: "refs/heads/main", after: COMMIT_SHA },
      inventory: inventoryReader(),
      git: {},
      github: {},
      marker: MARKER,
    }),
    /Terminal record ref is invalid/u,
  )
})

for (const [status, conclusion] of [
  ["queued", null],
  ["pending", null],
  ["requested", null],
  // Cancelled before it started: 21 of the 27 cancelled release.yml runs
  // (e.g. 31356940801) report exactly zero jobs on attempt 1.
  ["completed", "cancelled"],
]) {
  test(`unstarted first publisher attempt accepts complete empty jobs: ${status}/${conclusion}`, async () => {
    const run = {
      id: 400,
      run_attempt: 1,
      head_sha: COMMIT_SHA,
      path: candidate().publisherWorkflow,
      head_branch: `v${VERSION}`,
      status,
      conclusion,
    }
    const calls = []
    const github = githubReader({
      async listWorkflowRuns({ workflow }) {
        return present("workflow-runs", workflow === "ci.yml" ? ciRuns() : [run])
      },
      async getActionsRun() {
        calls.push("run")
        return present("actions-run", run)
      },
      async listActionsRunJobsComplete() {
        calls.push("jobs")
        return present("actions-run-jobs-complete", [])
      },
    })
    const { observation, diagnostics } = await observeProductionCandidate({
      terminalRecordRef: "HEAD",
      candidate: candidate(),
      inventory: inventory(),
      marker: MARKER,
      git: gitReader(),
      github,
      npm: npmReader(),
    })
    assert.deepEqual(diagnostics, [])
    assert.equal(observation.registry.publishJobStarted, false)
    assert.deepEqual(calls, ["run", "jobs", "run"])
  })
}
test("ordinary no-candidate push skips remote arbitration after immutable maintenance tree proof", async () => {
  let globalCalls = 0
  const tree = (sha) =>
    `100644 blob ${sha}\tapps/web/app/page.tsx\0` +
    `100644 blob ${PARENT_SHA}\tscripts/release/observe.mjs\0`
  const result = await resolveProductionCandidate({
    event: { ref: "refs/heads/main", after: COMMIT_SHA },
    inventory: { read: async () => inventory() },
    git: {
      firstParent: async () => PARENT_SHA,
      listTreeEntries: async ({ ref }) => tree(ref),
    },
    github: {},
    terminalRecordRef: COMMIT_SHA,
    discovery: {
      discoverManagedCandidate: async () => noCandidateSelection(),
      discoverScheduledCandidate: async () => {
        globalCalls++
        return noCandidateSelection()
      },
    },
  })
  assert.deepEqual(result, noCandidateSelection())
  assert.equal(globalCalls, 0)
})

for (const [label, change] of [
  [
    "cancelled while the listing shows it pending",
    { status: "completed", conclusion: "cancelled" },
  ],
  ["started", { status: "in_progress" }],
  ["retried", { run_attempt: 2 }],
  ["completed", { status: "completed", conclusion: "success" }],
  ["wrong id", { id: 401 }],
  ["wrong SHA", { head_sha: PARENT_SHA }],
  ["wrong workflow", { path: ".github/workflows/other.yml" }],
  ["wrong tag", { head_branch: "main" }],
]) {
  test(`empty publisher jobs reject fresh run ${label} before or after jobs`, async () => {
    for (const driftAt of [1, 2]) {
      const run = {
        id: 400,
        run_attempt: 1,
        head_sha: COMMIT_SHA,
        path: candidate().publisherWorkflow,
        head_branch: `v${VERSION}`,
        status: "pending",
        conclusion: null,
      }
      let reads = 0
      const github = githubReader({
        async listWorkflowRuns({ workflow }) {
          return present("workflow-runs", workflow === "ci.yml" ? ciRuns() : [run])
        },
        async getActionsRun() {
          return present("actions-run", ++reads === driftAt ? { ...run, ...change } : run)
        },
        async listActionsRunJobsComplete() {
          return present("actions-run-jobs-complete", [])
        },
      })
      const { diagnostics } = await observeProductionCandidate({
        terminalRecordRef: "HEAD",
        candidate: candidate(),
        inventory: inventory(),
        marker: MARKER,
        git: gitReader(),
        github,
        npm: npmReader(),
      })
      assert.ok(diagnostics.some((entry) => entry.code === "PUBLISHER_JOB_HISTORY_INVALID"))
    }
  })
}
for (const [label, change] of [
  ["a zero-job startup failure", { status: "completed", conclusion: "startup_failure" }],
  ["a cancelled rerun attempt", { status: "completed", conclusion: "cancelled", run_attempt: 2 }],
  ["a waiting run", { status: "waiting", conclusion: null }],
]) {
  test(`empty publisher jobs stay fail-closed for ${label}`, async () => {
    const run = {
      id: 400,
      run_attempt: 1,
      head_sha: COMMIT_SHA,
      path: candidate().publisherWorkflow,
      head_branch: `v${VERSION}`,
      ...change,
    }
    const github = githubReader({
      async listWorkflowRuns({ workflow }) {
        return present("workflow-runs", workflow === "ci.yml" ? ciRuns() : [run])
      },
      async getActionsRun() {
        return present("actions-run", run)
      },
      async listActionsRunJobsComplete() {
        return present("actions-run-jobs-complete", [])
      },
      async listActionsRunJobs() {
        return envelope("ERROR", "actions-run-jobs", 200, "ATTEMPT_COVERAGE_INCOMPLETE")
      },
    })
    const { diagnostics } = await observeProductionCandidate({
      terminalRecordRef: "HEAD",
      candidate: candidate(),
      inventory: inventory(),
      marker: MARKER,
      git: gitReader(),
      github,
      npm: npmReader(),
    })
    assert.ok(diagnostics.some((entry) => entry.code === "PUBLISHER_JOB_HISTORY_INVALID"))
  })
}
for (const mode of ["unavailable", "nonempty", "started", "retried", "completed"]) {
  test(`empty publisher exception preserves ${mode} history checks`, async () => {
    const run = {
      id: 400,
      run_attempt: mode === "retried" ? 2 : 1,
      head_sha: COMMIT_SHA,
      path: candidate().publisherWorkflow,
      head_branch: `v${VERSION}`,
      status: mode === "completed" ? "completed" : mode === "started" ? "in_progress" : "pending",
      conclusion: mode === "completed" ? "success" : null,
    }
    const github = githubReader({
      async listWorkflowRuns({ workflow }) {
        return present("workflow-runs", workflow === "ci.yml" ? ciRuns() : [run])
      },
      async getActionsRun() {
        return present("actions-run", run)
      },
      async listActionsRunJobsComplete() {
        return mode === "unavailable"
          ? envelope("ERROR", "actions-run-jobs-complete", 503, "SERVER_ERROR")
          : present("actions-run-jobs-complete", [publisherJob({ startedAt: null })])
      },
      async listActionsRunJobs() {
        return present(
          "actions-run-jobs",
          mode === "nonempty" ? [publisherJob({ startedAt: null })] : [],
        )
      },
    })
    const { diagnostics } = await observeProductionCandidate({
      terminalRecordRef: "HEAD",
      candidate: candidate(),
      inventory: inventory(),
      marker: MARKER,
      git: gitReader(),
      github,
      npm: npmReader(),
    })
    assert.equal(
      diagnostics.some((entry) => entry.code === "PUBLISHER_JOB_HISTORY_INVALID"),
      mode !== "nonempty",
    )
  })
}
test("only ordinary edits to audited non-release files can skip release maintenance", async () => {
  const entry = (path, sha, mode = "100644") => `${mode} blob ${sha}\t${path}\0`
  const root = entry("package.json", PARENT_SHA)
  assert.deepEqual(NON_RELEASE_CONTENT_PATHS, [
    "scripts/test.mjs",
    "scripts/test.test.mjs",
    "scripts/test-protocol-postgres.mjs",
    "scripts/posthog/contract.ts",
    "scripts/posthog/contract.test.ts",
    "scripts/posthog/insights/copy-code-by-surface.json",
    "scripts/posthog/insights/install-command-copied-by-surface.json",
  ])
  for (const path of NON_RELEASE_CONTENT_PATHS) {
    const old = entry(path, PARENT_SHA)
    const edit = entry(path, COMMIT_SHA)
    for (const [before, after, expected] of [
      [old, edit, 0],
      ["", edit, 1],
      [old, "", 1],
      [old, entry(`${path}.renamed`, COMMIT_SHA), 1],
      [old, entry(path, COMMIT_SHA, "100755"), 1],
      [old, entry(path, COMMIT_SHA, "120000"), 1],
      [entry(path, PARENT_SHA, "100755"), entry(path, COMMIT_SHA, "100755"), 1],
      [entry(path, PARENT_SHA, "120000"), entry(path, COMMIT_SHA, "120000"), 1],
      [old, edit + entry("scripts/release/observe.mjs", COMMIT_SHA), 1],
      [old, edit + entry("scripts/test-helper.mjs", COMMIT_SHA), 1],
      [
        old + entry("scripts/posthog/package.json", PARENT_SHA),
        edit + entry("scripts/posthog/package.json", COMMIT_SHA),
        1,
      ],
    ]) {
      let calls = 0
      await resolveProductionCandidate({
        event: { ref: "refs/heads/main", after: COMMIT_SHA },
        terminalRecordRef: COMMIT_SHA,
        inventory: { read: async () => inventory() },
        git: {
          firstParent: async () => PARENT_SHA,
          listTreeEntries: async ({ ref }) => root + (ref === COMMIT_SHA ? after : before),
        },
        discovery: {
          discoverManagedCandidate: async () => noCandidateSelection(),
          discoverScheduledCandidate: async () => {
            calls++
            return noCandidateSelection()
          },
        },
      })
      assert.equal(calls, expected, JSON.stringify({ before, after }))
    }
  }
})

for (const maintenancePath of [
  "scripts/test-protocol-postgres.test.mjs",
  "scripts/posthog/insights/other.json",
  "scripts/posthog/sync.ts",
  "scripts/release/observe.mjs",
  "scripts/release/terminal-records/x.json",
  "scripts/release/recovery-adoptions/x.json",
  "scripts/release/recovery/policy.json",
  ".github/workflows/release.yml",
  ".github/actions/install/action.yml",
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  ".npmrc",
  ".changeset/config.json",
  "packages/core/package.json",
  "patches/fix.patch",
]) {
  test(`maintenance tree changes preserve global arbitration: ${maintenancePath}`, async () => {
    for (const kind of ["modified", "added", "deleted", "mode"]) {
      let calls = 0
      const entry = (sha, mode = "100644") => `${mode} blob ${sha}\t${maintenancePath}\0`
      const unchanged = `100644 blob ${PARENT_SHA}\tapps/web/app/page.tsx\0`
      await resolveProductionCandidate({
        event: { ref: "refs/heads/main", after: COMMIT_SHA },
        terminalRecordRef: COMMIT_SHA,
        inventory: { read: async () => inventory() },
        git: {
          firstParent: async () => PARENT_SHA,
          listTreeEntries: async ({ ref }) =>
            unchanged +
            (ref === COMMIT_SHA
              ? kind === "deleted"
                ? ""
                : entry(COMMIT_SHA, kind === "mode" ? "100755" : "100644")
              : kind === "added"
                ? ""
                : entry(kind === "mode" ? COMMIT_SHA : PARENT_SHA)),
        },
        discovery: {
          discoverManagedCandidate: async () => noCandidateSelection(),
          discoverScheduledCandidate: async () => {
            calls++
            return noCandidateSelection()
          },
        },
      })
      assert.equal(calls, 1)
    }
  })
}
for (const tree of [
  null,
  "",
  "truncated",
  `100644 blob ${COMMIT_SHA}\t../scripts/release/observe.mjs\0`,
  `100644 blob ${COMMIT_SHA}\tx\0`.repeat(2),
]) {
  test(`unavailable or malformed maintenance proof preserves discovery ${JSON.stringify(tree)}`, async () => {
    let calls = 0
    await resolveProductionCandidate({
      event: { ref: "refs/heads/main", after: COMMIT_SHA },
      terminalRecordRef: COMMIT_SHA,
      inventory: { read: async () => inventory() },
      git: {
        firstParent: async () => PARENT_SHA,
        listTreeEntries: async () => tree,
      },
      discovery: {
        discoverManagedCandidate: async () => noCandidateSelection(),
        discoverScheduledCandidate: async () => {
          calls++
          return noCandidateSelection()
        },
      },
    })
    assert.equal(calls, 1)
  })
}

test("ordinary source, regular changeset notes and root prose keep the no-candidate shortcut", async () => {
  let calls = 0
  const paths = [
    "packages/core/src/example.ts",
    ".changeset/model-message-framing.md",
    "README.md",
    "CONTRIBUTING.md",
  ]
  const tree = (sha) => paths.map((path) => `100644 blob ${sha}\t${path}\0`).join("")
  await resolveProductionCandidate({
    event: { ref: "refs/heads/main", after: COMMIT_SHA },
    terminalRecordRef: COMMIT_SHA,
    inventory: { read: async () => inventory() },
    git: {
      firstParent: async () => PARENT_SHA,
      listTreeEntries: async ({ ref }) => tree(ref),
    },
    discovery: {
      discoverManagedCandidate: async () => noCandidateSelection(),
      discoverScheduledCandidate: async () => {
        calls++
        return noCandidateSelection()
      },
    },
  })
  assert.equal(calls, 0)
})

function resolveInventoryReuse(reader, discoverScheduledCandidate, extra = {}) {
  return resolveProductionCandidate({
    terminalRecordRef: "HEAD",
    event: { schedule: "17 * * * *" },
    inventory: reader,
    git: {},
    github: {},
    marker: MARKER,
    discovery: {
      async discoverManagedCandidate() {
        return noCandidateSelection()
      },
      discoverScheduledCandidate,
    },
    ...extra,
  })
}

test("inventory reuse shares concurrent and sequential reads across exact and global discovery", async () => {
  const calls = []
  const reader = {
    async read({ ref }) {
      assert.equal(this, reader)
      calls.push(ref)
      return inventory()
    },
  }
  const discovery = {
    async discoverManagedCandidate({ inventory: scoped }) {
      const [first, concurrent] = await Promise.all([
        scoped.read({ ref: COMMIT_SHA }),
        scoped.read({ ref: COMMIT_SHA }),
      ])
      assert.equal(first, concurrent)
      assert.equal(await scoped.read({ ref: COMMIT_SHA }), first)
      await scoped.read({ ref: PARENT_SHA })
      return noCandidateSelection()
    },
    async discoverScheduledCandidate({ inventory: scoped }) {
      await scoped.read({ ref: COMMIT_SHA })
      await scoped.read({ ref: PARENT_SHA })
      return noCandidateSelection()
    },
  }
  const args = { event: { ref: "refs/heads/main", after: COMMIT_SHA }, discovery }
  await resolveInventoryReuse(reader, discovery.discoverScheduledCandidate, args)
  assert.deepEqual(calls, [COMMIT_SHA, PARENT_SHA])
  await reader.read({ ref: COMMIT_SHA })
  await reader.read({ ref: COMMIT_SHA })
  await resolveInventoryReuse(reader, discovery.discoverScheduledCandidate, args)
  assert.deepEqual(calls, [COMMIT_SHA, PARENT_SHA, COMMIT_SHA, COMMIT_SHA, COMMIT_SHA, PARENT_SHA])
})

test("inventory reuse bypasses mutable, malformed, and uppercase refs with the original receiver", async () => {
  const calls = []
  const reader = {
    read(input) {
      assert.equal(this, reader)
      calls.push(input)
      if (input.ref !== "main" && input.ref !== "refs/heads/main") {
        throw new TypeError("original validation")
      }
      return inventory()
    },
  }
  await resolveInventoryReuse(reader, async ({ inventory: scoped }) => {
    for (const ref of ["main", "refs/heads/main", COMMIT_SHA.toUpperCase(), "abc", "", null]) {
      const input = { ref }
      for (let count = 0; count < 2; count++) {
        if (ref === "main" || ref === "refs/heads/main") await scoped.read(input)
        else await assert.rejects(async () => scoped.read(input), /original validation/u)
        assert.equal(calls.at(-1), input)
      }
    }
    assert.equal(calls.length, 12)
    return noCandidateSelection()
  })
})

test("inventory reuse retries rejected, synchronously thrown, and non-valid results", async () => {
  for (const failure of ["reject", "throw", "invalid", "unknown", "missing", "null"]) {
    let calls = 0
    const reader = {
      read() {
        calls++
        if (calls === 1) {
          if (failure === "reject") return Promise.reject(new Error("retry me"))
          if (failure === "throw") throw new Error("retry me")
          if (failure === "null") return null
          if (failure === "missing") return {}
          return { status: failure }
        }
        return inventory()
      },
    }
    await resolveInventoryReuse(reader, async ({ inventory: scoped }) => {
      if (failure === "reject" || failure === "throw") {
        await assert.rejects(async () => scoped.read({ ref: COMMIT_SHA }), /retry me/u)
      } else {
        await scoped.read({ ref: COMMIT_SHA })
      }
      const valid = await scoped.read({ ref: COMMIT_SHA })
      assert.equal(valid.status, "valid")
      assert.equal(await scoped.read({ ref: COMMIT_SHA }), valid)
      assert.equal(calls, 2, failure)
      return noCandidateSelection()
    })
  }
})

test("inventory reuse returns deeply immutable copies without freezing source objects", async () => {
  const source = inventory()
  await resolveInventoryReuse({ read: () => source }, async ({ inventory: scoped }) => {
    const copy = await scoped.read({ ref: COMMIT_SHA })
    assert.notEqual(copy, source)
    assert.deepEqual(copy, source)
    assert.ok(Object.isFrozen(copy))
    assert.ok(Object.isFrozen(copy.packages))
    assert.ok(Object.isFrozen(copy.packages[0]))
    assert.throws(() => {
      copy.packages[0].version = "9.9.9"
    }, TypeError)
    source.packages[0].version = "1.2.3"
    assert.equal((await scoped.read({ ref: COMMIT_SHA })).packages[0].version, VERSION)
    return noCandidateSelection()
  })
  assert.equal(Object.isFrozen(source), false)
  assert.equal(Object.isFrozen(source.packages[0]), false)
})

test("inventory reuse bounds entries including in-flight reads and bypasses overflow", async () => {
  const calls = []
  let unblock
  const gate = new Promise((resolve) => {
    unblock = resolve
  })
  const reader = {
    async read({ ref }) {
      calls.push(ref)
      await gate
      return { status: "valid", packages: [] }
    },
  }
  await resolveInventoryReuse(reader, async ({ inventory: scoped }) => {
    const refs = Array.from({ length: 2049 }, (_, index) => index.toString(16).padStart(40, "0"))
    const pending = refs.slice(0, 2048).map((ref) => scoped.read({ ref }))
    pending.push(scoped.read({ ref: refs[0] }))
    pending.push(scoped.read({ ref: refs[2048] }), scoped.read({ ref: refs[2048] }))
    unblock()
    await Promise.all(pending)
    await scoped.read({ ref: refs[0] })
    await scoped.read({ ref: refs[2048] })
    assert.equal(calls.length, 2051)
    assert.equal(calls.filter((ref) => ref === refs[0]).length, 1)
    assert.equal(calls.filter((ref) => ref === refs[2048]).length, 3)
    return noCandidateSelection()
  })
})

test("inventory reuse includes terminal callbacks while external evidence remains fresh", async () => {
  let reads = 0
  let externalReads = 0
  const reader = {
    read: () => {
      reads++
      return inventory()
    },
  }
  const git = gitReader({
    async listTree() {
      externalReads++
      return ""
    },
  })
  await resolveInventoryReuse(
    reader,
    async ({ inventory: scoped, verifyTerminalPublication, verifyTerminalAbandonment }) => {
      await scoped.read({ ref: COMMIT_SHA })
      const input = { candidate: candidate(), release: {}, releaseRecord: {} }
      // Incomplete external authority must still fail closed on each verification.
      for (let index = 0; index < 2; index++) {
        const beforePublication = externalReads
        assert.equal(await verifyTerminalPublication(input), false)
        assert.ok(externalReads > beforePublication)
        const beforeAbandonment = externalReads
        assert.equal(await verifyTerminalAbandonment(input), false)
        assert.ok(externalReads > beforeAbandonment)
      }
      assert.equal(reads, 1)
      return noCandidateSelection()
    },
    { git, github: githubReader(), npm: npmReader(), attestations: attestationVerifier([]) },
  )
})

function taggedObservationFixture(overrides = {}) {
  const remap = (value) =>
    JSON.parse(
      JSON.stringify(value)
        .replaceAll(COMMIT_SHA, TAGGED_COMMIT)
        .replaceAll(TAG_SHA, TAGGED_OBJECT)
        .replaceAll(VERSION, TAGGED_VERSION),
    )
  const github = Object.fromEntries(
    Object.entries(githubReader()).map(([name, method]) => [
      name,
      async (...args) => remap(await method(...args)),
    ]),
  )
  return {
    terminalRecordRef: "HEAD",
    candidate: { ...candidate(), version: TAGGED_VERSION, commitSha: TAGGED_COMMIT },
    inventory: remap(inventory()),
    marker: MARKER,
    git: {
      ...gitReader(),
      resolveTag: async () => TAGGED_COMMIT,
      listTree: async () => "scripts/release/terminal-records/v0.15.3.json\n",
      showFile: async () => canonicalTerminalRecordBytes(tagged0153Record()).toString("utf8"),
    },
    github: { ...github, ...overrides },
    npm: npmReader(),
  }
}

test("production observation treats the exact git-only record as terminal with no Release", async () => {
  const f = taggedObservationFixture()

  const { observation, diagnostics } = await observeProductionCandidate(f)
  const plan = planRelease({ candidate: f.candidate, observation, mode: "controller" })

  assert.deepEqual(diagnostics, [])
  assert.equal(plan.state, "ABANDONED_PREPUBLICATION")
  assert.equal(plan.disposition, "noop")
})

test("production observation rejects a changed annotated tag object for the git-only record", async () => {
  const f = taggedObservationFixture({
    listTagRefs: async () =>
      present("tag-refs", [
        { ref: "refs/tags/v0.15.3", object: { type: "tag", sha: "9".repeat(40) } },
      ]),
  })

  const { observation, diagnostics } = await observeProductionCandidate(f)
  const plan = planRelease({ candidate: f.candidate, observation, mode: "controller" })

  assert.equal(plan.disposition, "blocked")
  assert.ok(diagnostics.some((entry) => entry.code === "TERMINAL_RECORD_TAG_MISMATCH"))
})

test("production observation blocks any visible Release for a git-only record", async () => {
  const f = taggedObservationFixture({
    listReleases: async () =>
      present("releases", [
        { id: 100, tag_name: "v0.15.3", name: "unmanaged title", draft: true, immutable: false },
      ]),
  })

  const { observation, diagnostics } = await observeProductionCandidate(f)
  const plan = planRelease({ candidate: f.candidate, observation, mode: "controller" })

  assert.equal(plan.disposition, "blocked")
  assert.ok(diagnostics.some((entry) => entry.code === "TERMINAL_RECORD_RELEASE_MISMATCH"))
})

test("the exact 0.15.3 candidate is held before actionable resolution for push, schedule and dispatch", async () => {
  const events = [
    { ref: "refs/heads/main", after: TAGGED_COMMIT },
    { schedule: "17 7 * * *" },
    { inputs: { version: TAGGED_VERSION, commitSha: TAGGED_COMMIT } },
  ]
  for (const event of events) {
    const f = taggedObservationFixture()
    const selected = {
      candidate: f.candidate,
      state: "CANDIDATE_TAGGED",
      disposition: "selected",
      tag: "v0.15.3",
      conflicts: [],
    }
    const discovery = {
      discoverManagedCandidate: async () => selected,
      discoverScheduledCandidate: async () => selected,
    }

    const result = await resolveProductionCandidate({
      ...f,
      event,
      inventory: { read: async () => f.inventory },
      git: { ...f.git, listTree: async () => "" },
      discovery,
    })

    assert.equal(result.disposition, "blocked")
    assert.equal(result.state, "CANDIDATE_TAGGED")
    assert.deepEqual(result.conflicts, ["tagged-0153-recovery-pending"])
  }
})

test("direct observation cannot prepare the held incident without its committed git-only record", async () => {
  const f = taggedObservationFixture()

  const { observation, diagnostics } = await observeProductionCandidate({
    ...f,
    git: { ...f.git, listTree: async () => "" },
  })
  const plan = planRelease({ candidate: f.candidate, observation, mode: "controller" })

  assert.equal(plan.disposition, "blocked")
  assert.ok(diagnostics.some((entry) => entry.code === "TAGGED_0153_RECOVERY_PENDING"))
})

// Finish the first read last to expose early starts and completion-order output.
function trackReadGroups(read) {
  const groups = []
  let active = 0
  return {
    groups,
    async run(input) {
      if (active === 0) groups.push(0)
      const first = active === 0
      groups[groups.length - 1]++
      active++
      try {
        await new Promise((resolve) => setImmediate(resolve))
        if (first) await new Promise((resolve) => setImmediate(resolve))
        return await read(input)
      } finally {
        active--
      }
    },
  }
}

test("smoke receipt reads pair only for verified immutable publications and drain before failure", async () => {
  for (const mode of ["published", "corrupt", "rejected", "drift", "draft", "direct", "unbound"]) {
    const fixture =
      mode === "draft"
        ? smokeCompletedReleaseFixture()
        : mode === "unbound"
          ? npmCompletedReleaseFixture({ smokeReceiptCount: 5 })
          : auditedReleaseFixture()
    if (mode === "unbound") Object.assign(fixture.release, { draft: false, immutable: true })
    if (mode === "drift")
      fixture.assets.find((a) => a.id === 3_004).digest = `sha256:${"f".repeat(64)}`
    const base = releaseFixtureReader(fixture)
    const completed = []
    const reads = trackReadGroups(async (input) => {
      const id = Number(input.assetId)
      completed.push(id)
      const bytes = fixture.bytesById.get(id)
      assert.equal(input.maximumBytes, bytes.length)
      if (id === 3_001 && mode === "rejected") throw new Error("receipt unavailable")
      if (id === 3_000 && mode === "corrupt")
        return binary("release-asset-download", Buffer.alloc(bytes.length))
      return base.downloadReleaseAsset(input)
    })
    const github = {
      ...base,
      downloadReleaseAsset: (input) =>
        Number(input.assetId) >= 3_000 ? reads.run(input) : base.downloadReleaseAsset(input),
      getActionsRunAttempt(input) {
        if (Number(input.runId) === 400) assert.equal(completed.length, 5)
        return input.runId === fixture.run?.id
          ? present("actions-run-attempt", fixture.run)
          : base.getActionsRunAttempt(input)
      },
      listActionsRunJobs: (input) =>
        input.runId === fixture.run?.id
          ? present("actions-run-jobs", fixture.jobs)
          : base.listActionsRunJobs(input),
    }
    if (mode === "direct") {
      const result = await observeDurableSmokeReceipts({
        marker: fixture.marker,
        candidate: candidate(),
        github,
        rawAssets: fixture.assets,
      })
      assert.equal(result.smokes.length, 5)
      assert.deepEqual(reads.groups, [1, 1, 1, 1, 1])
      continue
    }
    const { observation, diagnostics } = await observeProductionCandidate({
      terminalRecordRef: "HEAD",
      candidate: candidate(),
      inventory: inventory(),
      marker: MARKER,
      git: gitReader(),
      github,
      ...publishedNpmFixture(fixture.manifest),
      attestations: attestationVerifier([]),
    })
    if (mode === "corrupt" || mode === "rejected" || mode === "drift") {
      assert.deepEqual(completed, mode === "drift" ? [] : [3_001, 3_000], mode)
      assert.equal(observation.release.status, "ambiguous")
      const code = mode === "drift" ? "SMOKE_RECEIPT_SET_MISMATCH" : "SMOKE_RECEIPT_UNREADABLE"
      assert.ok(
        diagnostics.some((d) => d.code === code),
        mode,
      )
    } else {
      assert.deepEqual(diagnostics, [], mode)
      assert.deepEqual(reads.groups, mode === "published" ? [2, 2, 1] : [1, 1, 1, 1, 1], mode)
      if (mode === "published") {
        assert.deepEqual(completed, [3_001, 3_000, 3_003, 3_002, 3_004])
        assert.deepEqual(
          observation.smokes.map((s) => s.name),
          REQUIRED_RELEASE_SMOKE_LANES,
        )
      }
    }
  }
})

test("immutable publication requires one fresh, exact audit batch and every tarball", async () => {
  const fixture = auditedReleaseFixture()
  const { npm, npmAuditFactory } = publishedNpmFixture(fixture.manifest)
  const github = releaseFixtureReader(fixture, {
    async getActionsRunAttempt({ runId }) {
      return present(
        "actions-run-attempt",
        runId === fixture.run.id
          ? fixture.run
          : {
              ...prepareRun({ id: runId }),
              status: "completed",
              conclusion: "success",
            },
      )
    },
    async listActionsRunJobs({ runId }) {
      return present("actions-run-jobs", runId === fixture.run.id ? fixture.jobs : [publisherJob()])
    },
  })
  const options = {
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    terminalRecordRef: "HEAD",
    git: gitReader(),
    github,
    npm,
    npmAuditFactory,
    attestations: attestationVerifier([]),
    includeRecovery: true,
  }
  const original = await observeProductionCandidate(options)
  assert.equal(original.observation.release.status, "published")
  assert.deepEqual(original.diagnostics, [])
  const verifier = await npmAuditFactory.create()
  const proof = await verifier.verifyPackage()
  let batches = 0
  let singles = 0
  let disposed = 0
  let tarballs = 0
  const versions = trackReadGroups(npm.observePackageVersion)
  const downloads = trackReadGroups(npm.downloadRegistryTarball)
  npm.observePackageVersion = versions.run
  const download = downloads.run
  npm.downloadRegistryTarball = async (input) => {
    tarballs++
    const entry = fixture.manifest.packages.find(
      (pkg) => npmTarballUrl(pkg.name, pkg.version) === input.tarballUrl,
    )
    assert.equal(input.maximumBytes, entry.size)
    return download(input)
  }
  let transform = (rows) => rows
  npmAuditFactory.create = async () => ({
    async verifyPackages({ entries, candidate: identity }) {
      batches++
      assert.deepEqual(identity, candidate())
      assert.deepEqual(entries, fixture.manifest.packages)
      return transform(entries.map(({ name, version }) => ({ name, version, ...proof })))
    },
    async verifyPackage() {
      singles++
      return proof
    },
    async dispose() {
      disposed++
    },
  })
  for (let i = 1; i <= 2; i++) {
    versions.groups.length = 0
    downloads.groups.length = 0
    const lines = []
    const measured = await withDiscoveryTimings(
      () => observeProductionCandidate(options),
      (line) => lines.push(line),
    )
    assert.deepEqual(measured, original)
    const { phases } = parseTimings(lines[0])
    for (const name of [
      "releaseEvidence",
      "attestation",
      "npmMetadata",
      "npmBatchAudit",
      "npmPackages",
      "publisherHistory",
    ]) {
      assert.equal(phases[name]?.calls, 1, name)
    }
    assert.ok(phases.assetReads.calls > 1)
    assert.equal(batches, i)
    assert.equal(tarballs, i * fixture.manifest.packages.length)
    assert.deepEqual(versions.groups, [...Array(10).fill(2), 1])
    assert.deepEqual(downloads.groups, [...Array(5).fill(4), 1])
  }
  for (const corrupt of [
    (rows) => rows.slice(1),
    (rows) => [...rows, rows[0]],
    (rows) => [rows[1], ...rows.slice(1)],
    (rows) => [{ ...rows[0], version: "0.0.1" }, ...rows.slice(1)],
    (rows) => [
      {
        ...rows[0],
        provenance: { ...proof.provenance, commitSha: PARENT_SHA },
      },
      ...rows.slice(1),
    ],
    () => {
      throw new Error("unclassified failure")
    },
  ]) {
    transform = corrupt
    const before = batches
    const previousTarballs = tarballs
    const observed = await observeProductionCandidate(options)
    assert.equal(batches, before + 1)
    assert.equal(tarballs, previousTarballs)
    assert.equal(observed.recovery.npmEvidence, null)
    assert.ok(observed.diagnostics.some(({ operation }) => operation === "audit-signatures"))
    assert.equal(
      planRelease({
        candidate: candidate(),
        observation: observed.observation,
        mode: "controller",
      }).disposition,
      "blocked",
    )
  }
  transform = (rows) => rows
  npm.downloadRegistryTarball = async (input) => {
    const result = await download(input)
    result.tarball.contentBase64 = Buffer.from("different bytes").toString("base64")
    return result
  }
  const tampered = await observeProductionCandidate(options)
  assert.equal(tampered.recovery.npmEvidence, null)
  assert.ok(tampered.diagnostics.some(({ code }) => code === "NPM_BYTES_MISMATCH"))
  assert.equal(singles, 0)
  assert.equal(disposed, batches)

  const beforePartial = batches
  const first = original.observation.registry.packages[0].name
  npm.observePackageVersion = async (input) =>
    input.name === first
      ? envelope("AMBIGUOUS", "package-version", null, "TIMEOUT")
      : versions.run(input)
  downloads.groups.length = 0
  npm.downloadRegistryTarball = download
  const partial = await observeProductionCandidate(options)
  assert.equal(batches, beforePartial)
  assert.equal(singles, 20)
  assert.deepEqual(downloads.groups, Array(20).fill(1))
  assert.equal(partial.recovery.npmEvidence, null)
  assert.ok(partial.diagnostics.some((d) => d.code === "TIMEOUT"))
  assert.equal(
    planRelease({ candidate: candidate(), observation: partial.observation, mode: "controller" })
      .disposition,
    "blocked",
  )
})

test("draft registry reads stay serial and keep individual npm audits", async () => {
  const fixture = npmCompletedReleaseFixture()
  const { npm, npmAuditFactory } = publishedNpmFixture(fixture.manifest)
  const versions = trackReadGroups(npm.observePackageVersion)
  const downloads = trackReadGroups(npm.downloadRegistryTarball)
  const verifier = await npmAuditFactory.create()
  const singles = trackReadGroups(verifier.verifyPackage)
  let batches = 0
  await observeProductionCandidate({
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    terminalRecordRef: "HEAD",
    git: gitReader(),
    github: releaseFixtureReader(fixture),
    npm: { observePackageVersion: versions.run, downloadRegistryTarball: downloads.run },
    npmAuditFactory: {
      async create() {
        return { ...verifier, verifyPackage: singles.run, verifyPackages: () => batches++ }
      },
    },
    attestations: attestationVerifier([]),
  })
  assert.equal(batches, 0)
  for (const reads of [versions, downloads, singles])
    assert.deepEqual(reads.groups, Array(21).fill(1))
})

test("ordinary production observation never consumes incident-only proofs or invents signature authority", async () => {
  const fixture = auditedReleaseFixture()
  const packages = publishedNpmFixture(fixture.manifest)
  let incidentCalls = 0
  const observed = await observeProductionCandidate({
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    terminalRecordRef: "HEAD",
    git: gitReader(),
    github: releaseFixtureReader(fixture, {
      async getActionsRun() {
        return present("actions-run", fixture.run)
      },
      async listActionsRunJobs() {
        return present("actions-run-jobs", fixture.jobs)
      },
    }),
    npm: packages.npm,
    npmAuditFactory: {
      async create() {
        return {
          async verifyPackage() {
            return { kind: "historical-provenance", keyedPublish: { status: "unavailable" } }
          },
          async verifyIncidentPackage() {
            incidentCalls++
            assert.fail("nonincident must stay ordinary")
          },
          async dispose() {},
        }
      },
    },
    attestations: attestationVerifier([]),
    includeRecovery: true,
  })

  assert.equal(incidentCalls, 0)
  assert.equal(observed.recovery.npmEvidence, null)
  assert.equal(observed.historicalPublication, null)
  assert.equal(Object.hasOwn(observed.observation, "historicalCompletion"), false)
  assert.equal(
    planRelease({ candidate: candidate(), observation: observed.observation, mode: "controller" })
      .disposition,
    "blocked",
  )
})

test("shared registry byte validator binds actual bytes to every sealed size and digest", async () => {
  const { exactRegistryTarball } = await import("../observe.mjs")
  const entry = packageEntry("@b4run/sdk")
  const pkg = { tarballUrl: npmTarballUrl(entry.name, entry.version), shasum: "1".repeat(40) }
  const tarball = {
    url: pkg.tarballUrl,
    size: entry.size,
    sha1: pkg.shasum,
    sha256: entry.sha256,
    sha512: entry.sha512,
    contentBase64: packageBytes(entry.name).toString("base64"),
  }

  assert.equal(exactRegistryTarball(tarball, pkg, entry), true)
  for (const key of ["size", "sha256", "sha512", "contentBase64"])
    assert.equal(
      exactRegistryTarball(
        { ...tarball, [key]: key === "size" ? entry.size + 1 : "wrong" },
        pkg,
        entry,
      ),
      false,
    )
})

test("ordinary observer retains the exact audit result shape when recovery reporting is not requested", async () => {
  const result = await observeProductionCandidate({
    candidate: candidate(),
    inventory: inventory(),
    marker: MARKER,
    terminalRecordRef: "HEAD",
    git: gitReader(),
    github: githubReader(),
    npm: npmReader(),
  })

  assert.deepEqual(Object.keys(result).sort(), ["diagnostics", "observation"])
})

test("immutable base assets use public bytes with exact size and digest checks, drafts stay authenticated", async () => {
  for (const variant of [
    "published",
    "large",
    "at-limit",
    "over-limit",
    "tampered",
    "fourth-tampered",
    "truncated",
    "unavailable",
    "draft",
    "drift",
  ]) {
    const fixture = variant === "draft" ? attestedReleaseFixture() : auditedReleaseFixture()
    // A large third tarball prevents widening both groups that could include
    // it. Its short response must still fail the exact byte check.
    if (variant === "large")
      fixture.assets.filter((a) => a.name.endsWith(".tgz"))[2].size = 4 * 1024 * 1024
    if (variant === "at-limit" || variant === "over-limit") {
      const [first, ...others] = fixture.assets.filter((a) => a.name.endsWith(".tgz")).slice(0, 4)
      first.size = 4 * 1024 * 1024 - others.reduce((sum, asset) => sum + asset.size, 0)
      if (variant === "over-limit") first.size++
    }
    if (variant === "drift") {
      fixture.assets.findLast((asset) =>
        asset.name.endsWith(".intoto.jsonl"),
      ).digest = `sha256:${"0".repeat(64)}`
    }
    const publicNames = new Set()
    const waves = []
    const authenticated = []
    let active = 0
    const github = releaseFixtureReader(fixture, {
      async downloadReleaseAsset({ assetId }) {
        authenticated.push(fixture.assets.find((asset) => asset.id === Number(assetId)).name)
        return binary("release-asset-download", fixture.bytesById.get(Number(assetId)))
      },
      async downloadPublicReleaseAsset({ tag, name, maximumBytes }) {
        assert.equal(tag, `v${VERSION}`)
        const asset = fixture.assets.find((a) => a.name === name)
        assert.equal(maximumBytes, asset.size)
        publicNames.add(name)
        const first = active === 0
        if (first) waves.push(0)
        active++
        waves[waves.length - 1]++
        await new Promise((resolve) => setImmediate(resolve))
        // Drain the full group even when a faster member returns corrupt data.
        if (first) await new Promise((resolve) => setImmediate(resolve))
        active--
        const bytes = Buffer.from(fixture.bytesById.get(asset.id))
        if (variant === "tampered" && name.endsWith(".tgz")) bytes[0] ^= 1
        if (variant === "fourth-tampered" && name === fixture.manifest.packages[3].filename)
          bytes[0] ^= 1
        if (variant === "truncated" && name === "manifest.json")
          return binary("release-asset-download", bytes.subarray(1))
        if (variant === "unavailable" && name === "release-record.json")
          return envelope("ERROR", "release-asset-download", 503, "SERVER_ERROR")
        return binary("release-asset-download", bytes)
      },
    })
    const { diagnostics, observation } = await observeProductionCandidate({
      terminalRecordRef: "HEAD",
      candidate: candidate(),
      inventory: inventory(),
      marker: MARKER,
      git: gitReader(),
      github,
      npm: npmReader(),
      attestations: attestationVerifier([]),
    })
    assert.equal(active, 0)
    if (variant === "published") {
      assert.equal(publicNames.size, 45, JSON.stringify(diagnostics))
      assert.deepEqual(waves, [2, ...Array(10).fill(4), 3])
    } else if (variant === "draft") {
      assert.equal(publicNames.size, 0)
      assert.ok(authenticated.some((name) => name.endsWith(".tgz")))
    } else if (variant === "drift") {
      assert.equal(publicNames.size, 0)
      assert.equal(observation.release.status, "ambiguous")
      assert.ok(diagnostics.some((d) => d.code === "RELEASE_VERIFIABLE_BASE_INCOMPLETE"))
    } else {
      const expected = {
        "at-limit": [2, 4],
        "over-limit": [2, 2],
        large: [2, 2, 2],
        tampered: [2, 4],
        "fourth-tampered": [2, 4],
        truncated: [2],
        unavailable: [2],
      }
      assert.deepEqual(waves, expected[variant], variant)
      assert.deepEqual(authenticated.sort(), ["manifest.json", "release-record.json"])
      assert.equal(observation.release.status, "ambiguous")
      assert.ok(
        diagnostics.some((d) => d.code === "RELEASE_VERIFIABLE_BASE_DIGEST_MISMATCH"),
        JSON.stringify(diagnostics),
      )
    }
  }
})
