import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import test from "node:test"
import { setImmediate as nextTurn } from "node:timers/promises"
import { canonicalAbandonmentBytes, canonicalAbandonmentReleaseBody } from "../abandonment.mjs"
import { createGitReader } from "../adapters/git.mjs"
import {
  arbitrateCandidate,
  decideInvocation,
  discoverManagedCandidate,
  discoverScheduledCandidate,
  waitForRequiredCi,
} from "../candidate.mjs"
import { CANONICAL_RELEASE_PACKAGE_ORDER } from "../manifest.mjs"
import { abandonmentReleaseMarker, canonicalReleaseBody, parseReleaseMarker } from "../metadata.mjs"
import { resolveProductionCandidate } from "../observe.mjs"
import { canonicalReleaseRecordBytes } from "../release-record.mjs"
import { canonicalTerminalRecordBytes } from "../terminal-record-store.mjs"
import { canonicalAuditResultBytes } from "../terminal-records.mjs"
import failed0159 from "./fixtures/failed-0159.json" with { type: "json" }
import { observationForMarker } from "./support/marker-observation.mjs"
import {
  TAGGED_COMMIT,
  TAGGED_OBJECT,
  TAGGED_VERSION,
  tagged0153Record,
} from "./support/tagged-0153-record-fixture.mjs"
import {
  COMMIT_SHA as RECORD_SHA,
  VERSION as RECORD_VERSION,
  predecessorMarker as terminalPredecessorMarker,
  record as terminalRecordFixture,
} from "./support/terminal-record-fixture.mjs"

const MARKER_PATH = "scripts/release/controller-schema.json"
const ACTIVE_MARKER = Object.freeze({
  schemaVersion: 1,
  publishingOwner: "release-controller",
  epoch: "fixed-group-v1",
  npmTrustedPublisherEnvironment: null,
  abandonmentEnvironment: "release-abandonment",
})
const BASE_SHA = "1".repeat(40)
const CUTOVER_SHA = "2".repeat(40)
const SHA_21 = "3".repeat(40)
const SHA_22 = "4".repeat(40)
const SHA_23 = "5".repeat(40)
const SHA_24 = "6".repeat(40)
const OTHER_SHA = "a".repeat(40)
const PACKAGE_NAMES = [...CANONICAL_RELEASE_PACKAGE_ORDER].sort(compareText)
const RECORD_REF = "HEAD"

test("the ownership-switch marker without a fixed-group version delta is NO_CANDIDATE", async () => {
  const repository = repositoryFixture([
    commit(BASE_SHA, "0.8.20"),
    commit(CUTOVER_SHA, "0.8.20", { parent: BASE_SHA, marker: true }),
  ])

  const result = await discoverManagedCandidate({
    ref: CUTOVER_SHA,
    inventory: repository.inventory,
    git: repository.git,
    marker: ACTIVE_MARKER,
  })

  assert.equal(result.state, "NO_CANDIDATE")
  assert.equal(result.candidate, null)
  assert.equal(result.disposition, "noop")
})

test("an active first-parent commit changing all 21 versions is a candidate despite new changesets", async () => {
  const repository = repositoryFixture([
    commit(CUTOVER_SHA, "0.8.20", { marker: true }),
    commit(SHA_21, "0.8.21", {
      parent: CUTOVER_SHA,
      marker: true,
      tree: [".changeset/a-new-change.md", ".changeset/another-change.md"],
    }),
  ])

  const result = await discoverManagedCandidate({
    ref: "origin/main",
    inventory: repository.inventory,
    git: repository.git,
    marker: ACTIVE_MARKER,
  })

  assert.deepEqual(result, selectedCandidate("0.8.21", SHA_21, "CANDIDATE_VALIDATED"))
  assert.deepEqual(
    repository.calls.filter(([operation]) => operation === "showFile"),
    [["showFile", SHA_21, MARKER_PATH]],
  )
  assert.ok(
    repository.calls.every(
      ([operation, , path]) => operation !== "showFile" || !path.startsWith(".changeset/"),
    ),
  )
})

test("a legacy version commit without the active marker is audit-only", async () => {
  const repository = repositoryFixture([
    commit(BASE_SHA, "0.8.20"),
    commit(SHA_21, "0.8.21", { parent: BASE_SHA }),
  ])

  const result = await discoverManagedCandidate({
    ref: SHA_21,
    inventory: repository.inventory,
    git: repository.git,
    marker: ACTIVE_MARKER,
  })

  assert.equal(result.state, "SUPERSEDED_NOOP")
  assert.equal(result.disposition, "audit-only")
  assert.deepEqual(result.candidate, candidateIdentity("0.8.21", SHA_21))
  assert.deepEqual(result.conflicts, [])
})

test("candidate discovery rejects an active version commit that is not provably on main", async () => {
  for (const ancestry of [false, null]) {
    const repository = repositoryFixture(
      [
        commit(BASE_SHA, "0.8.20", { marker: true }),
        commit(SHA_21, "0.8.21", { parent: BASE_SHA, marker: true }),
      ],
      { ancestry },
    )

    await assert.rejects(
      discoverManagedCandidate({
        ref: SHA_21,
        inventory: repository.inventory,
        git: repository.git,
        marker: ACTIVE_MARKER,
      }),
      /reachable from main/u,
    )
  }

  const repository = repositoryFixture(
    [
      commit(BASE_SHA, "0.8.20", { marker: true }),
      commit(SHA_21, "0.8.21", { parent: BASE_SHA, marker: true }),
    ],
    { ancestryError: new Error("ancestry unavailable") },
  )
  await assert.rejects(
    discoverManagedCandidate({
      ref: SHA_21,
      inventory: repository.inventory,
      git: repository.git,
      marker: ACTIVE_MARKER,
    }),
    /ancestry unavailable/u,
  )
})

test("scheduled standalone recovery rejects an off-main candidate tag", async () => {
  const repository = repositoryFixture(
    [
      commit(BASE_SHA, "0.8.20", { marker: true }),
      commit(SHA_21, "0.8.21", { parent: BASE_SHA, marker: true }),
    ],
    { ancestry: false },
  )

  await assert.rejects(
    discoverScheduledCandidate({
      terminalRecordRef: RECORD_REF,
      inventory: repository.inventory,
      git: repository.git,
      github: githubFixture({ tags: [tagRef("0.8.21", SHA_21)] }),
      marker: ACTIVE_MARKER,
    }),
    /reachable from main/u,
  )
})

test("scheduled arbitration rejects a lightweight managed tag before terminal selection", async () => {
  const repository = repositoryFixture([
    commit(BASE_SHA, "0.8.20", { marker: true }),
    commit(SHA_21, "0.8.21", { parent: BASE_SHA, marker: true }),
  ])
  const lightweight = {
    ref: "refs/tags/v0.8.21",
    object: { type: "commit", sha: SHA_21 },
    peeledCommitSha: SHA_21,
  }

  await assert.rejects(
    discoverScheduledCandidate({
      terminalRecordRef: RECORD_REF,
      inventory: repository.inventory,
      git: repository.git,
      github: githubFixture({ tags: [lightweight] }),
      marker: ACTIVE_MARKER,
    }),
    /annotated/u,
  )
})

function pairedTagFixture() {
  const { git, inventory } = repositoryFixture([
    commit(BASE_SHA, "0.8.20", { marker: true }),
    commit(SHA_21, "0.8.21", { parent: BASE_SHA, marker: true }),
    commit(SHA_22, "0.8.22", { parent: SHA_21, marker: true }),
    commit(SHA_23, "0.8.23", { parent: SHA_22, marker: true }),
  ])
  const tags = [
    tagRef("0.8.21", SHA_21),
    { ref: "refs/tags/unmanaged", object: { type: "commit", sha: OTHER_SHA } },
    tagRef("0.8.22", SHA_22),
    tagRef("0.8.23", SHA_23),
  ]
  const github = githubFixture({ tags })
  const discover = () =>
    discoverScheduledCandidate({
      terminalRecordRef: RECORD_REF,
      inventory,
      git,
      github,
      marker: ACTIVE_MARKER,
      releaseFloorVersion: "0.8.23",
    })
  return { git, github, tags, discover }
}

test("managed tag checks overlap in settled pairs including tags below the release floor", async () => {
  const { git, github, discover } = pairedTagFixture()
  const events = []
  const { getRef, getGitTag } = github
  const { resolveTag } = git
  github.getRef = async (input) => {
    events.push(input.ref)
    if (input.ref === "tags/v0.8.21") await nextTurn()
    return getRef(input)
  }
  github.getGitTag = async (input) => {
    events.push(input.tagSha)
    return getGitTag(input)
  }
  git.resolveTag = async (input) => {
    events.push(input.tag)
    return resolveTag(input)
  }
  assert.deepEqual(await discover(), selectedCandidate("0.8.23", SHA_23, "CANDIDATE_TAGGED"))
  assert.deepEqual(events, [
    "tags/v0.8.21",
    "tags/v0.8.22",
    tagObjectSha("0.8.22"),
    "v0.8.22",
    tagObjectSha("0.8.21"),
    "v0.8.21",
    "tags/v0.8.23",
    tagObjectSha("0.8.23"),
    "v0.8.23",
  ])
})

test("tag failures settle both chains, report in inventory order and stop before the next pair", async () => {
  for (const firstFailsEarly of [true, false]) {
    const { git, github, discover } = pairedTagFixture()
    const { getRef } = github
    const changed = firstFailsEarly ? "tags/v0.8.21" : "tags/v0.8.22"
    github.getRef = async (input) => {
      const result = await getRef(input)
      if (input.ref === changed) result.value.ref = "refs/tags/changed"
      return result
    }
    const completed = []
    git.resolveTag = async ({ tag }) => {
      await nextTurn()
      completed.push(tag)
      return OTHER_SHA
    }
    await assert.rejects(
      discover(),
      firstFailsEarly
        ? /v0\.8\.21 changed during arbitration/u
        : /v0\.8\.21 conflicts with local tag identity/u,
    )
    assert.deepEqual(completed, [firstFailsEarly ? "v0.8.22" : "v0.8.21"])
    assert.deepEqual(
      github.calls.filter(([op]) => op === "getRef"),
      [
        ["getRef", "tags/v0.8.21"],
        ["getRef", "tags/v0.8.22"],
      ],
    )
  }
})

test("a malformed second peel below the release floor blocks the next pair", async () => {
  const { github, tags, discover } = pairedTagFixture()
  tags[2].peeledCommitSha = null
  await assert.rejects(discover(), /v0\.8\.22 does not peel to one exact commit/u)
  assert.ok(!github.calls.some(([op, ref]) => op === "getRef" && ref === "tags/v0.8.23"))
})

test("duplicate managed tags fail within and across pairs without a second ref read", async () => {
  for (const index of [2, 3]) {
    const { github, tags, discover } = pairedTagFixture()
    tags[index] = tags[0]
    await assert.rejects(discover(), /v0\.8\.21 is duplicated/u)
    assert.equal(
      github.calls.filter(([op, ref]) => op === "getRef" && ref === "tags/v0.8.21").length,
      1,
    )
  }
})

test("scheduled discovery enumerates managed Releases and standalone tags before choosing the oldest incomplete tag", async () => {
  const repository = repositoryFixture([
    commit(BASE_SHA, "0.8.20"),
    commit(CUTOVER_SHA, "0.8.20", { parent: BASE_SHA, marker: true }),
    commit(SHA_21, "0.8.21", { parent: CUTOVER_SHA, marker: true }),
    commit(SHA_22, "0.8.22", { parent: SHA_21, marker: true }),
    commit(SHA_23, "0.8.23", { parent: SHA_22, marker: true }),
    commit(SHA_24, "0.8.24", { parent: SHA_23, marker: true }),
  ])
  const github = githubFixture({
    tags: [
      tagRef("0.8.24", SHA_24),
      tagRef("0.8.23", SHA_23),
      tagRef("0.8.22", SHA_22),
      tagRef("0.8.21", SHA_21),
    ],
    releases: [
      managedRelease(24, "0.8.24", SHA_24, {
        auditComplete: true,
        published: true,
      }),
      unmanagedRelease(99),
      managedRelease(23, "0.8.23", SHA_23, { abandoned: true }),
      managedRelease(22, "0.8.22", SHA_22),
    ],
  })

  const result = await discoverScheduledCandidate({
    terminalRecordRef: RECORD_REF,
    inventory: repository.inventory,
    git: repository.git,
    github,
    marker: ACTIVE_MARKER,
  })

  assert.deepEqual(result, selectedCandidate("0.8.21", SHA_21, "CANDIDATE_TAGGED"))
  assert.deepEqual(
    github.calls.filter(([operation]) => operation === "listReleases"),
    [["listReleases"]],
  )
  assert.deepEqual(
    github.calls
      .filter(([operation]) => operation === "downloadReleaseAsset")
      .map(([, assetId]) => assetId)
      .sort((left, right) => left - right),
    [221, 233, 241, 242],
  )
  // Display labels cannot hide durable recovery ownership on otherwise unmanaged Releases.
  assert.equal(
    github.calls.filter(([operation, id]) => operation === "listReleaseAssets" && id === 99).length,
    1,
  )
})

test("a standalone active candidate tag is recovered as CANDIDATE_TAGGED", async () => {
  const repository = repositoryFixture([
    commit(BASE_SHA, "0.8.20", { marker: true }),
    commit(SHA_21, "0.8.21", { parent: BASE_SHA, marker: true }),
  ])
  const github = githubFixture({ tags: [tagRef("0.8.21", SHA_21)] })

  const result = await discoverScheduledCandidate({
    terminalRecordRef: RECORD_REF,
    inventory: repository.inventory,
    git: repository.git,
    github,
    marker: ACTIVE_MARKER,
  })

  assert.deepEqual(result, selectedCandidate("0.8.21", SHA_21, "CANDIDATE_TAGGED"))
})

test("a markerless legacy v* Release is audit-only and does not block active discovery", async () => {
  const repository = repositoryFixture([
    commit(BASE_SHA, "0.8.20"),
    commit(SHA_21, "0.8.21", { parent: BASE_SHA }),
    commit(CUTOVER_SHA, "0.8.21", { parent: SHA_21, marker: true }),
    commit(SHA_22, "0.8.22", { parent: CUTOVER_SHA, marker: true }),
  ])
  const legacy = managedRelease(21, "0.8.21", SHA_21, { published: true })
  legacy.assets = []

  const result = await discoverScheduledCandidate({
    terminalRecordRef: RECORD_REF,
    inventory: repository.inventory,
    git: repository.git,
    github: githubFixture({
      tags: [tagRef("0.8.21", SHA_21)],
      releases: [legacy],
    }),
    marker: ACTIVE_MARKER,
  })

  assert.deepEqual(result, selectedCandidate("0.8.22", SHA_22, "CANDIDATE_VALIDATED"))
})

test("a draft Release record identifies a tagged candidate without overstating escrow progress", async () => {
  const repository = repositoryFixture([
    commit(BASE_SHA, "0.8.20"),
    commit(SHA_21, "0.8.21", { parent: BASE_SHA, marker: true }),
  ])
  const github = githubFixture({
    tags: [tagRef("0.8.21", SHA_21)],
    releases: [managedRelease(21, "0.8.21", SHA_21)],
  })

  const result = await discoverScheduledCandidate({
    terminalRecordRef: RECORD_REF,
    inventory: repository.inventory,
    git: repository.git,
    github,
    marker: ACTIVE_MARKER,
  })

  assert.deepEqual(result, selectedCandidate("0.8.21", SHA_21, "CANDIDATE_TAGGED"))
})

test("a managed v* Release without exactly one release record fails closed", async () => {
  for (const assets of [[], [releaseRecordAsset(211), releaseRecordAsset(212)]]) {
    const repository = repositoryFixture([
      commit(BASE_SHA, "0.8.20", { marker: true }),
      commit(SHA_21, "0.8.21", { parent: BASE_SHA, marker: true }),
    ])
    const release = managedRelease(21, "0.8.21", SHA_21)
    release.assets = assets
    const github = githubFixture({
      tags: [tagRef("0.8.21", SHA_21)],
      releases: [release],
    })

    await assert.rejects(
      discoverScheduledCandidate({
        terminalRecordRef: RECORD_REF,
        inventory: repository.inventory,
        git: repository.git,
        github,
        marker: ACTIVE_MARKER,
      }),
      /exactly one release-record\.json/u,
    )
  }
})

test("scheduled discovery rejects a release-record identity that conflicts with its tag", async () => {
  const repository = repositoryFixture([
    commit(BASE_SHA, "0.8.20", { marker: true }),
    commit(SHA_21, "0.8.21", { parent: BASE_SHA, marker: true }),
  ])
  const release = managedRelease(21, "0.8.21", SHA_21)
  release.record.commitSha = OTHER_SHA
  const github = githubFixture({
    tags: [tagRef("0.8.21", SHA_21)],
    releases: [release],
  })

  await assert.rejects(
    discoverScheduledCandidate({
      terminalRecordRef: RECORD_REF,
      inventory: repository.inventory,
      git: repository.git,
      github,
      marker: ACTIVE_MARKER,
    }),
    /release record identity/u,
  )
})

test("scheduled discovery rejects terminal audit evidence for another manifest", async () => {
  const repository = repositoryFixture([
    commit(BASE_SHA, "0.8.20"),
    commit(SHA_21, "0.8.21", { parent: BASE_SHA, marker: true }),
  ])
  const release = managedRelease(21, "0.8.21", SHA_21, {
    auditComplete: true,
    published: true,
  })
  release.auditResult.manifestSha256 = "d".repeat(64)
  const github = githubFixture({
    tags: [tagRef("0.8.21", SHA_21)],
    releases: [release],
  })

  await assert.rejects(
    discoverScheduledCandidate({
      terminalRecordRef: RECORD_REF,
      inventory: repository.inventory,
      git: repository.git,
      github,
      marker: ACTIVE_MARKER,
    }),
    /audit result identity/u,
  )
})

test("scheduled discovery never excludes an audit-looking Release without durable smoke authority", async () => {
  const repository = repositoryFixture([
    commit(BASE_SHA, "0.8.20"),
    commit(CUTOVER_SHA, "0.8.20", { parent: BASE_SHA, marker: true }),
    commit(SHA_21, "0.8.21", { parent: CUTOVER_SHA, marker: true }),
    commit(SHA_22, "0.8.22", { parent: SHA_21, marker: true }),
  ])
  const older = managedRelease(21, "0.8.21", SHA_21, {
    auditComplete: true,
    published: true,
  })

  const result = await discoverScheduledCandidate({
    terminalRecordRef: RECORD_REF,
    inventory: repository.inventory,
    git: repository.git,
    github: githubFixture({
      tags: [tagRef("0.8.21", SHA_21)],
      releases: [older],
    }),
    marker: ACTIVE_MARKER,
  })

  assert.deepEqual(result, selectedCandidate("0.8.21", SHA_21, "CANDIDATE_TAGGED"))
})

test("scheduled discovery advances only after independent published terminal verification", async () => {
  for (const outcome of [true, false, "throw"]) {
    const repository = repositoryFixture([
      commit(BASE_SHA, "0.8.27"),
      commit(SHA_21, "0.8.28", { parent: BASE_SHA, marker: true }),
      commit(SHA_22, "0.8.30", { parent: SHA_21, marker: true }),
    ])
    const older = managedRelease(21, "0.8.28", SHA_21, {
      auditComplete: true,
      published: true,
    })
    let verified = 0
    const result = await discoverScheduledCandidate({
      terminalRecordRef: RECORD_REF,
      inventory: repository.inventory,
      git: repository.git,
      github: githubFixture({ tags: [tagRef("0.8.28", SHA_21)], releases: [older] }),
      marker: ACTIVE_MARKER,
      async verifyTerminalPublication({ candidate, release }) {
        verified += 1
        assert.equal(candidate.commitSha, SHA_21)
        assert.equal(release.id, older.id)
        if (outcome === "throw") throw new Error("authority unavailable")
        return outcome
      },
    })
    assert.equal(verified, 1)
    assert.deepEqual(
      result,
      outcome === true
        ? selectedCandidate("0.8.30", SHA_22, "CANDIDATE_VALIDATED")
        : selectedCandidate("0.8.28", SHA_21, "CANDIDATE_TAGGED"),
    )
  }
})

test("scheduled discovery never promotes an audited draft through terminal verification", async () => {
  const repository = repositoryFixture([
    commit(BASE_SHA, "0.8.20"),
    commit(SHA_21, "0.8.21", { parent: BASE_SHA, marker: true }),
    commit(SHA_22, "0.8.22", { parent: SHA_21, marker: true }),
  ])
  const older = auditVerifiedDraftRelease(21, "0.8.21", SHA_21)
  const result = await discoverScheduledCandidate({
    terminalRecordRef: RECORD_REF,
    inventory: repository.inventory,
    git: repository.git,
    github: githubFixture({ tags: [tagRef("0.8.21", SHA_21)], releases: [older] }),
    marker: ACTIVE_MARKER,
    async verifyTerminalPublication() {
      assert.fail("drafts must retain publication priority")
    },
  })
  assert.deepEqual(result, selectedCandidate("0.8.21", SHA_21, "CANDIDATE_TAGGED"))
})

test("scheduled discovery admits an exact AUDIT_VERIFIED draft for production observation", async () => {
  const repository = repositoryFixture([
    commit(BASE_SHA, "0.8.20"),
    commit(SHA_21, "0.8.21", { parent: BASE_SHA, marker: true }),
  ])
  const release = auditVerifiedDraftRelease(21, "0.8.21", SHA_21)
  release.tag_name = "untagged-opaque"
  const github = githubFixture({
    tags: [tagRef("0.8.21", SHA_21)],
    releases: [release],
  })

  const result = await discoverScheduledCandidate({
    terminalRecordRef: RECORD_REF,
    inventory: repository.inventory,
    git: repository.git,
    github,
    marker: ACTIVE_MARKER,
  })

  assert.deepEqual(result, selectedCandidate("0.8.21", SHA_21, "CANDIDATE_TAGGED"))
  assert.deepEqual(
    github.calls.filter(([operation]) => operation === "listReleaseAssets"),
    [["listReleaseAssets", release.id]],
  )
})

test("scheduled discovery blocks an unclassifiable controller envelope on an opaque draft", async () => {
  const repository = repositoryFixture([
    commit(BASE_SHA, "0.8.20"),
    commit(SHA_21, "0.8.21", { parent: BASE_SHA, marker: true }),
  ])
  const release = auditVerifiedDraftRelease(21, "0.8.21", SHA_21)
  release.tag_name = "untagged-opaque"
  const github = githubFixture({
    tags: [tagRef("0.8.21", SHA_21)],
    releases: [
      {
        id: 99,
        tag_name: "untagged-unrelated",
        draft: true,
        immutable: false,
        body: `${release.body}${release.body}`,
        assets: [],
      },
      release,
    ],
  })

  await assert.rejects(
    discoverScheduledCandidate({
      terminalRecordRef: RECORD_REF,
      inventory: repository.inventory,
      git: repository.git,
      github,
      marker: ACTIVE_MARKER,
    }),
    /Unsupported recovery\/legacy marker blocks routing/,
  )
  assert.deepEqual(
    github.calls.filter(([operation]) => operation === "listReleaseAssets"),
    [
      ["listReleaseAssets", 99],
      ["listReleaseAssets", 21],
    ],
  )
})

test("scheduled discovery fails closed on duplicate marker-backed candidate drafts", async () => {
  const repository = repositoryFixture([
    commit(BASE_SHA, "0.8.20"),
    commit(SHA_21, "0.8.21", { parent: BASE_SHA, marker: true }),
  ])
  const release = auditVerifiedDraftRelease(21, "0.8.21", SHA_21)
  release.tag_name = "untagged-opaque"
  const duplicate = auditVerifiedDraftRelease(22, "0.8.21", SHA_21)
  duplicate.tag_name = "untagged-conflict"

  await assert.rejects(
    discoverScheduledCandidate({
      terminalRecordRef: RECORD_REF,
      inventory: repository.inventory,
      git: repository.git,
      github: githubFixture({
        tags: [tagRef("0.8.21", SHA_21)],
        releases: [release, duplicate],
      }),
      marker: ACTIVE_MARKER,
    }),
    /duplicated|duplicate|ambiguous/iu,
  )
})

test("scheduled discovery admits a premarker canonical receipt identical to its AUDIT_DISPATCHED attempt", async () => {
  const repository = repositoryFixture([
    commit(BASE_SHA, "0.8.20"),
    commit(SHA_21, "0.8.21", { parent: BASE_SHA, marker: true }),
  ])
  const release = premarkerCanonicalDraftRelease(21, "0.8.21", SHA_21)
  const github = githubFixture({
    tags: [tagRef("0.8.21", SHA_21)],
    releases: [release],
  })

  const result = await discoverScheduledCandidate({
    terminalRecordRef: RECORD_REF,
    inventory: repository.inventory,
    git: repository.git,
    github,
    marker: ACTIVE_MARKER,
  })

  assert.deepEqual(result, selectedCandidate("0.8.21", SHA_21, "CANDIDATE_TAGGED"))
})

test("scheduled discovery rejects a premarker canonical receipt without its exact attempt", async () => {
  for (const [name, options, pattern] of [
    ["missing attempt", { attempt: "missing" }, /precedes its exact attempt/u],
    ["different attempt bytes", { attempt: "different" }, /differs from its attempt/u],
    ["duplicate attempt", { attempt: "duplicate" }, /precedes its exact attempt/u],
    ["another dispatch", { workflowRunId: 999 }, /does not match its AUDIT_DISPATCHED draft/u],
  ]) {
    const repository = repositoryFixture([
      commit(BASE_SHA, "0.8.20"),
      commit(SHA_21, "0.8.21", { parent: BASE_SHA, marker: true }),
    ])
    await assert.rejects(
      discoverScheduledCandidate({
        terminalRecordRef: RECORD_REF,
        inventory: repository.inventory,
        git: repository.git,
        github: githubFixture({
          tags: [tagRef("0.8.21", SHA_21)],
          releases: [premarkerCanonicalDraftRelease(21, "0.8.21", SHA_21, options)],
        }),
        marker: ACTIVE_MARKER,
      }),
      pattern,
      name,
    )
  }
})

test("scheduled discovery rejects successful audit evidence on any inexact draft", async () => {
  const cases = [
    {
      name: "foreign title",
      mutate(release) {
        release.name = "Foreign release"
      },
    },
    {
      name: "foreign target",
      mutate(release) {
        release.target_commitish = "release-candidate"
      },
    },
    {
      name: "immutable draft",
      mutate(release) {
        release.immutable = true
      },
    },
    {
      name: "prerelease draft",
      mutate(release) {
        release.prerelease = true
      },
    },
    {
      name: "noncanonical body",
      mutate(release) {
        release.body = `${release.body}\n`
      },
    },
    {
      name: "different phase",
      mutate(release) {
        const marker = parseReleaseMarker(release.body)
        const retryable = {
          ...marker,
          phase: "AUDIT_RETRYABLE",
          audit: {
            ...marker.audit,
            canonicalSha256: null,
            conclusion: "failure",
          },
        }
        release.body = canonicalReleaseBody({
          marker: retryable,
          manifest: null,
        })
      },
    },
    {
      name: "different audit attempt",
      mutate(release) {
        const marker = parseReleaseMarker(release.body)
        const mismatched = {
          ...marker,
          audit: {
            ...marker.audit,
            runAttempt: marker.audit.runAttempt + 1,
            attemptAssetName: `audit-attempt-${marker.audit.workflowRunId}-${marker.audit.runAttempt + 1}.json`,
          },
        }
        release.body = canonicalReleaseBody({
          marker: mismatched,
          manifest: null,
        })
      },
    },
    {
      name: "noncanonical audit receipt",
      mutate(release) {
        const auditAsset = release.assets.find((asset) => asset.name === "audit-result.json")
        release.assetBytes.set(auditAsset.id, Buffer.from(JSON.stringify(release.auditResult)))
      },
    },
  ]

  for (const fixture of cases) {
    const repository = repositoryFixture([
      commit(BASE_SHA, "0.8.20"),
      commit(SHA_21, "0.8.21", { parent: BASE_SHA, marker: true }),
    ])
    const release = auditVerifiedDraftRelease(21, "0.8.21", SHA_21)
    fixture.mutate(release)

    await assert.rejects(
      discoverScheduledCandidate({
        terminalRecordRef: RECORD_REF,
        inventory: repository.inventory,
        git: repository.git,
        github: githubFixture({
          tags: [tagRef("0.8.21", SHA_21)],
          releases: [release],
        }),
        marker: ACTIVE_MARKER,
      }),
      /audit|canonical|candidate draft|managed Release/iu,
      fixture.name,
    )
  }
})

test("only a published Release with a strict consistent successful audit is terminal", async () => {
  const cases = [
    {
      name: "draft Release",
      mutate(release) {
        release.draft = true
      },
    },
    {
      name: "skeletal result",
      mutate(release) {
        delete release.auditResult.workflowRunId
      },
    },
    {
      name: "reversed timestamps",
      mutate(release) {
        release.auditResult.finishedAt = "2026-08-24T11:59:59Z"
      },
    },
    {
      name: "hidden failed check",
      mutate(release) {
        release.auditResult.checks[0].conclusion = "failure"
      },
    },
  ]

  for (const fixture of cases) {
    const repository = repositoryFixture([
      commit(BASE_SHA, "0.8.20"),
      commit(SHA_21, "0.8.21", { parent: BASE_SHA, marker: true }),
    ])
    const release = managedRelease(21, "0.8.21", SHA_21, {
      auditComplete: true,
      published: true,
    })
    fixture.mutate(release)

    await assert.rejects(
      discoverScheduledCandidate({
        terminalRecordRef: RECORD_REF,
        inventory: repository.inventory,
        git: repository.git,
        github: githubFixture({
          tags: [tagRef("0.8.21", SHA_21)],
          releases: [release],
        }),
        marker: ACTIVE_MARKER,
      }),
      /audit result|published Release/iu,
      fixture.name,
    )
  }
})

test("only a draft Release with a complete protected abandonment tombstone is terminal", async () => {
  const cases = [
    {
      name: "published Release",
      mutate(release) {
        release.draft = false
      },
    },
    {
      name: "skeletal tombstone",
      mutate(release) {
        delete release.abandonment.actor
        release.abandonmentBytes = Buffer.from(JSON.stringify(release.abandonment))
      },
    },
    {
      name: "publish history started",
      mutate(release) {
        release.abandonment.actionsHistory.publishJobStarted = true
        release.abandonmentBytes = Buffer.from(JSON.stringify(release.abandonment))
      },
    },
    {
      name: "incomplete package observation",
      mutate(release) {
        release.abandonment.observations[1].packages.pop()
        release.abandonmentBytes = Buffer.from(JSON.stringify(release.abandonment))
      },
    },
  ]

  for (const fixture of cases) {
    const repository = repositoryFixture([
      commit(BASE_SHA, "0.8.20"),
      commit(SHA_21, "0.8.21", { parent: BASE_SHA, marker: true }),
    ])
    const release = managedRelease(21, "0.8.21", SHA_21, { abandoned: true })
    fixture.mutate(release)

    await assert.rejects(
      discoverScheduledCandidate({
        terminalRecordRef: RECORD_REF,
        inventory: repository.inventory,
        git: repository.git,
        github: githubFixture({
          tags: [tagRef("0.8.21", SHA_21)],
          releases: [release],
        }),
        marker: ACTIVE_MARKER,
      }),
      /abandonment|draft Release/iu,
      fixture.name,
    )
  }
})

test("scheduled recovery recognizes tagged-only canonical abandonment before release-record gating", async () => {
  const repository = repositoryFixture([
    commit(BASE_SHA, "0.8.20"),
    commit(CUTOVER_SHA, "0.8.20", { parent: BASE_SHA, marker: true }),
    commit(SHA_21, "0.8.21", { parent: CUTOVER_SHA, marker: true }),
    commit(SHA_22, "0.8.22", { parent: SHA_21, marker: true }),
  ])
  const abandoned = managedRelease(21, "0.8.21", SHA_21, {
    abandoned: true,
    releaseRecord: false,
  })

  const result = await discoverScheduledCandidate({
    terminalRecordRef: RECORD_REF,
    inventory: repository.inventory,
    git: repository.git,
    github: githubFixture({
      tags: [tagRef("0.8.21", SHA_21)],
      releases: [abandoned],
    }),
    marker: ACTIVE_MARKER,
  })

  assert.deepEqual(result, selectedCandidate("0.8.22", SHA_22, "CANDIDATE_VALIDATED"))
})

test("scheduled recovery requires strong verification before excluding exact attested abandonment", async () => {
  const repository = repositoryFixture([
    commit(BASE_SHA, "0.8.20"),
    commit(CUTOVER_SHA, "0.8.20", { parent: BASE_SHA, marker: true }),
    commit(SHA_21, "0.8.21", { parent: CUTOVER_SHA, marker: true }),
    commit(SHA_22, "0.8.22", { parent: SHA_21, marker: true }),
  ])
  const abandoned = terminalAttestedAbandonmentRelease(21, "0.8.21", SHA_21)

  const blocked = await discoverScheduledCandidate({
    terminalRecordRef: RECORD_REF,
    inventory: repository.inventory,
    git: repository.git,
    github: githubFixture({
      tags: [tagRef("0.8.21", SHA_21)],
      releases: [abandoned],
    }),
    marker: ACTIVE_MARKER,
  })
  assert.deepEqual(blocked, {
    ...selectedCandidate("0.8.21", SHA_21, "CANDIDATE_TAGGED"),
    disposition: "blocked",
    conflicts: ["abandonment-cryptographic-reverification-required"],
  })

  const result = await discoverScheduledCandidate({
    terminalRecordRef: RECORD_REF,
    inventory: repository.inventory,
    git: repository.git,
    github: githubFixture({
      tags: [tagRef("0.8.21", SHA_21)],
      releases: [abandoned],
    }),
    marker: ACTIVE_MARKER,
    async verifyTerminalAbandonment(input) {
      assert.equal(input.candidate.commitSha, SHA_21)
      assert.equal(input.release.bodySha256, sha256(Buffer.from(abandoned.body, "utf8")))
      return true
    },
  })

  assert.deepEqual(result, selectedCandidate("0.8.22", SHA_22, "CANDIDATE_VALIDATED"))
})

test("scheduled recovery keeps both abandonment runner-loss boundaries nonterminal", async () => {
  const repository = repositoryFixture([
    commit(BASE_SHA, "0.8.20", { marker: true }),
    commit(SHA_21, "0.8.21", { parent: BASE_SHA, marker: true }),
  ])
  const markerBeforeAsset = managedRelease(21, "0.8.21", SHA_21, {
    abandoned: true,
    releaseRecord: false,
  })
  markerBeforeAsset.assets = []
  const assetBeforeMarker = interruptedAbandonmentRelease(21, "0.8.21", SHA_21)

  for (const [release, conflict] of [
    [markerBeforeAsset, "abandonment-asset-reconciliation-required"],
    [assetBeforeMarker, "abandonment-marker-reconciliation-required"],
  ]) {
    const result = await discoverScheduledCandidate({
      terminalRecordRef: RECORD_REF,
      inventory: repository.inventory,
      git: repository.git,
      github: githubFixture({
        tags: [tagRef("0.8.21", SHA_21)],
        releases: [release],
      }),
      marker: ACTIVE_MARKER,
    })
    assert.deepEqual(result, {
      ...selectedCandidate("0.8.21", SHA_21, "CANDIDATE_TAGGED"),
      disposition: "blocked",
      conflicts: [conflict],
    })
  }
})

test("terminal abandonment revalidates assets through the original reader", async (t) => {
  for (const mode of ["stable", "replaced", "deleted", "unavailable", "rejected"]) {
    await t.test(mode, async () => {
      const repository = repositoryFixture([
        commit(BASE_SHA, "0.8.20"),
        commit(CUTOVER_SHA, "0.8.20", { parent: BASE_SHA, marker: true }),
        commit(SHA_21, "0.8.21", { parent: CUTOVER_SHA, marker: true }),
        commit(SHA_22, "0.8.22", { parent: SHA_21, marker: true }),
      ])
      const abandoned = managedRelease(21, "0.8.21", SHA_21, {
        abandoned: true,
        releaseRecord: false,
      })
      const github = githubFixture({ tags: [tagRef("0.8.21", SHA_21)], releases: [abandoned] })
      const listAssets = github.listReleaseAssets
      let targetReads = 0
      github.listReleaseAssets = async (args) => {
        const response = await listAssets(args)
        if (args.releaseId !== abandoned.id) return response
        targetReads++
        if (targetReads < 2 || mode === "stable") return response
        if (mode === "rejected") throw new Error("fresh terminal assets unavailable")
        if (mode === "unavailable") return { status: "UNKNOWN" }
        return present(
          "release-assets",
          mode === "deleted"
            ? []
            : response.value.map((asset) => ({
                ...asset,
                id: asset.id + 1,
              })),
        )
      }
      const discover = () =>
        discoverScheduledCandidate({
          terminalRecordRef: RECORD_REF,
          inventory: repository.inventory,
          git: repository.git,
          github,
          marker: ACTIVE_MARKER,
        })
      if (mode === "stable") {
        assert.deepEqual(
          await discover(),
          selectedCandidate("0.8.22", SHA_22, "CANDIDATE_VALIDATED"),
        )
      } else {
        await assert.rejects(discover(), /assets.*(?:changed|unavailable)|final assets/iu)
      }
      assert.equal(targetReads, 2, "final terminal verification must reach the original reader")
    })
  }
})

test("terminal abandonment requires exact canonical bytes, marker digest, metadata, and namespace", async () => {
  const cases = [
    [
      "noncanonical tombstone",
      (release) => (release.abandonmentBytes = Buffer.from(JSON.stringify(release.abandonment))),
    ],
    [
      "missing durable body record",
      (release) =>
        (release.body = canonicalReleaseBody({
          marker: parseReleaseMarker(release.body),
          manifest: null,
        })),
    ],
    ["wrong title", (release) => (release.name = "conflicting title")],
    ["unknown asset", (release) => release.assets.push({ id: 999, name: "notes.txt" })],
  ]

  for (const [name, mutate] of cases) {
    const repository = repositoryFixture([
      commit(BASE_SHA, "0.8.20", { marker: true }),
      commit(SHA_21, "0.8.21", { parent: BASE_SHA, marker: true }),
    ])
    const release = managedRelease(21, "0.8.21", SHA_21, {
      abandoned: true,
      releaseRecord: false,
    })
    mutate(release)
    await assert.rejects(
      discoverScheduledCandidate({
        terminalRecordRef: RECORD_REF,
        inventory: repository.inventory,
        git: repository.git,
        github: githubFixture({
          tags: [tagRef("0.8.21", SHA_21)],
          releases: [release],
        }),
        marker: ACTIVE_MARKER,
      }),
      /abandonment|canonical|metadata|namespace|asset/iu,
      name,
    )
  }
})

test("abandonment asset metadata is bounded before the first download", async () => {
  const repository = repositoryFixture([
    commit(BASE_SHA, "0.8.20", { marker: true }),
    commit(SHA_21, "0.8.21", { parent: BASE_SHA, marker: true }),
  ])
  const release = managedRelease(21, "0.8.21", SHA_21, {
    abandoned: true,
    releaseRecord: false,
  })
  release.assets.push(
    ...Array.from({ length: 46 }, (_, index) => ({
      id: 1_000 + index,
      name: `unexpected-${index}.json`,
    })),
  )
  const github = githubFixture({
    tags: [tagRef("0.8.21", SHA_21)],
    releases: [release],
  })

  await assert.rejects(
    discoverScheduledCandidate({
      terminalRecordRef: RECORD_REF,
      inventory: repository.inventory,
      git: repository.git,
      github,
      marker: ACTIVE_MARKER,
    }),
    /asset|bounded|namespace/iu,
  )
  assert.equal(
    github.calls.some(([operation]) => operation === "downloadReleaseAsset"),
    false,
  )
})

test("scheduled discovery keeps an audit-looking release selected until smoke authority exists", async () => {
  const repository = repositoryFixture([
    commit(BASE_SHA, "0.8.20"),
    commit(SHA_21, "0.8.21", { parent: BASE_SHA, marker: true }),
    commit(SHA_22, "0.8.22", { parent: SHA_21, marker: true }),
    commit(SHA_23, "0.8.23", { parent: SHA_22, marker: true }),
  ])
  const audited = managedRelease(21, "0.8.21", SHA_21, {
    auditComplete: true,
    published: true,
  })
  const github = githubFixture({
    tags: [tagRef("0.8.21", SHA_21)],
    releases: [audited],
  })

  const result = await discoverScheduledCandidate({
    terminalRecordRef: RECORD_REF,
    inventory: repository.inventory,
    git: repository.git,
    github,
    marker: ACTIVE_MARKER,
  })

  assert.deepEqual(result, selectedCandidate("0.8.21", SHA_21, "CANDIDATE_TAGGED"))
  assert.equal(
    repository.calls.some(
      ([operation, , maxCount]) => operation === "history" && maxCount === 1000,
    ),
    false,
  )
})

test("scheduled history stops at pre-marker root history instead of requiring a first parent", async () => {
  const repository = repositoryFixture([
    commit(OTHER_SHA, "0.8.19"),
    commit(BASE_SHA, "0.8.20", { parent: OTHER_SHA }),
    commit(CUTOVER_SHA, "0.8.20", { parent: BASE_SHA, marker: true }),
  ])

  const result = await discoverScheduledCandidate({
    terminalRecordRef: RECORD_REF,
    inventory: repository.inventory,
    git: repository.git,
    github: githubFixture(),
    marker: ACTIVE_MARKER,
  })

  assert.equal(result.state, "NO_CANDIDATE")
  assert.equal(
    repository.calls.some(([operation, ref]) => operation === "firstParent" && ref === BASE_SHA),
    false,
  )
  assert.equal(
    repository.calls.some(([operation, ref]) => operation === "listTree" && ref === OTHER_SHA),
    false,
  )
})

test("an older incomplete tag wins over a newer commit and is redispatched at its immutable tag", async () => {
  const repository = repositoryFixture([
    commit(BASE_SHA, "0.8.20", { marker: true }),
    commit(SHA_21, "0.8.21", { parent: BASE_SHA, marker: true }),
    commit(SHA_22, "0.8.22", { parent: SHA_21, marker: true }),
  ])
  const github = githubFixture({ tags: [tagRef("0.8.21", SHA_21)] })

  const selected = await discoverScheduledCandidate({
    terminalRecordRef: RECORD_REF,
    inventory: repository.inventory,
    git: repository.git,
    github,
    marker: ACTIVE_MARKER,
  })
  const invocation = decideInvocation({
    candidateVersion: "0.8.21",
    candidateSha: selected.candidate.commitSha,
    githubSha: SHA_22,
    githubRef: "refs/heads/main",
    tagState: { status: "present", tag: selected.tag, commitSha: SHA_21 },
  })

  assert.equal(selected.candidate.version, "0.8.21")
  assert.equal(invocation.disposition, "dispatch-and-exit")
  assert.equal(invocation.dispatchRef, "v0.8.21")
  assert.equal(invocation.exitBeforePreparation, true)
})

test("arbitration blocks a newer candidate behind older tagged or partial state", () => {
  for (const state of ["CANDIDATE_TAGGED", "NPM_PARTIAL"]) {
    const result = arbitrateCandidate({
      candidate: selectedCandidate("0.8.22", SHA_22, "CANDIDATE_VALIDATED"),
      managedReleases: [selectedCandidate("0.8.21", SHA_21, state)],
      registryLatest: [],
    })

    assert.equal(result.disposition, "blocked")
    assert.deepEqual(result.conflicts, ["older-tagged-candidate-incomplete"])
  }
})

test("arbitration ignores older audited or abandoned managed releases", () => {
  for (const state of ["AUDIT_COMPLETE", "ABANDONED_PREPUBLICATION"]) {
    const candidate = selectedCandidate("0.8.22", SHA_22, "CANDIDATE_VALIDATED")
    const result = arbitrateCandidate({
      candidate,
      managedReleases: [selectedCandidate("0.8.21", SHA_21, state)],
      registryLatest: [],
    })

    assert.deepEqual(result, candidate)
  }
})

test("arbitration never moves latest backward", () => {
  const latest = PACKAGE_NAMES.map((name) => ({ name, version: "0.8.23" }))
  const unstarted = arbitrateCandidate({
    candidate: selectedCandidate("0.8.22", SHA_22, "CANDIDATE_VALIDATED"),
    managedReleases: [],
    registryLatest: latest,
  })
  const partial = arbitrateCandidate({
    candidate: selectedCandidate("0.8.22", SHA_22, "NPM_PARTIAL"),
    managedReleases: [],
    registryLatest: latest,
  })

  assert.equal(unstarted.state, "SUPERSEDED_NOOP")
  assert.equal(unstarted.disposition, "audit-only")
  assert.deepEqual(unstarted.conflicts, [])
  assert.equal(partial.disposition, "blocked")
  assert.deepEqual(partial.conflicts, ["newer-registry-latest"])
})

test("arbitration requires the exact candidate CI and publisher policy identity", () => {
  const selected = selectedCandidate("0.8.22", SHA_22, "CANDIDATE_VALIDATED")
  selected.candidate.ciWorkflow = "Other"

  assert.throws(
    () =>
      arbitrateCandidate({
        candidate: selected,
        managedReleases: [],
        registryLatest: [],
      }),
    /candidate identity/u,
  )
})

test("exact CI / validate success at the candidate SHA gates tagging", async () => {
  const github = ciFixture([
    ciAttempt({ status: "in_progress" }),
    ciAttempt({ status: "completed", conclusion: "success" }),
  ])
  const delays = []

  const result = await waitForRequiredCi({
    sha: SHA_22,
    github,
    attempts: 3,
    delayMs: 25,
    delay: async (milliseconds) => delays.push(milliseconds),
  })

  assert.equal(result.status, "success")
  assert.equal(result.retryable, false)
  assert.equal(result.commitSha, SHA_22)
  assert.equal(result.workflow, "CI")
  assert.equal(result.check, "validate")
  assert.equal(result.runId, 101)
  assert.deepEqual(delays, [25])
})

test("required CI correlates validate to the unique workflow check suite", async () => {
  const attempt = ciAttempt({ status: "completed", conclusion: "success" })
  const github = {
    async getCommitCheckRuns() {
      return present("commit-check-runs", [
        attempt.check,
        { ...attempt.check, check_suite: { id: 99 } },
      ])
    },
    async listWorkflowRuns() {
      return present("workflow-runs", [attempt.workflow])
    },
  }

  const result = await waitForRequiredCi({
    sha: SHA_22,
    github,
    attempts: 1,
    delayMs: 0,
    delay: async () => assert.fail("terminal CI must not poll"),
  })

  assert.equal(result.status, "success")
  assert.equal(result.runId, attempt.workflow.id)
})

test("required CI cannot authorize a pull-request run at the candidate SHA", async () => {
  const result = await waitForRequiredCi({
    sha: SHA_22,
    github: ciFixture([
      ciAttempt({
        status: "completed",
        conclusion: "success",
        workflowBranch: "feature",
        workflowEvent: "pull_request",
      }),
    ]),
    attempts: 1,
    delayMs: 0,
    delay: async () => assert.fail("terminal CI identity conflict must not poll"),
  })

  assert.equal(result.status, "failed")
  assert.equal(result.reason, "required-ci-identity-conflict")
})

test("required CI selects the exact main push when a PR suite shares its SHA", async () => {
  const main = ciAttempt({ status: "completed", conclusion: "success" })
  const pullRequest = ciAttempt({
    status: "completed",
    conclusion: "success",
    workflowBranch: "feature",
    workflowEvent: "pull_request",
    workflowSuiteId: 78,
  })
  pullRequest.workflow.id = 102
  pullRequest.check.check_suite.id = 78
  const github = {
    async getCommitCheckRuns() {
      return present("commit-check-runs", [pullRequest.check, main.check])
    },
    async listWorkflowRuns() {
      return present("workflow-runs", [pullRequest.workflow, main.workflow])
    },
  }

  const result = await waitForRequiredCi({
    sha: SHA_22,
    github,
    attempts: 1,
    delayMs: 0,
    delay: async () => assert.fail("successful CI must not poll"),
  })

  assert.equal(result.status, "success")
  assert.equal(result.runId, main.workflow.id)
})

test("pending CI polls within budget, terminal failure stops, and timeout is retryable", async () => {
  const failedGithub = ciFixture([
    ciAttempt({ status: "completed", conclusion: "failure" }),
    ciAttempt({ status: "completed", conclusion: "success" }),
  ])
  let failureDelays = 0
  const failed = await waitForRequiredCi({
    sha: SHA_22,
    github: failedGithub,
    attempts: 4,
    delayMs: 1,
    delay: async () => (failureDelays += 1),
  })
  assert.equal(failed.status, "failed")
  assert.equal(failed.retryable, false)
  assert.equal(failedGithub.attemptsRead(), 1)
  assert.equal(failureDelays, 0)

  const pendingGithub = ciFixture([
    ciAttempt({ status: "queued" }),
    ciAttempt({ status: "in_progress" }),
    ciAttempt({ status: "in_progress" }),
  ])
  let timeoutDelays = 0
  const timeout = await waitForRequiredCi({
    sha: SHA_22,
    github: pendingGithub,
    attempts: 3,
    delayMs: 1,
    delay: async () => (timeoutDelays += 1),
  })
  assert.deepEqual(timeout, {
    status: "timeout",
    retryable: true,
    commitSha: SHA_22,
    workflow: "CI",
    check: "validate",
  })
  assert.equal(pendingGithub.attemptsRead(), 3)
  assert.equal(timeoutDelays, 2)
})

test("a successful check with any other CI identity cannot gate tagging", async () => {
  for (const overrides of [
    { workflowName: "Other" },
    { workflowPath: ".github/workflows/other.yml" },
    { checkName: "other" },
    { headSha: OTHER_SHA },
    { workflowSuiteId: 88 },
    { workflowBranch: "feature" },
    { workflowEvent: "pull_request" },
  ]) {
    const result = await waitForRequiredCi({
      sha: SHA_22,
      github: ciFixture([ciAttempt({ status: "completed", conclusion: "success", ...overrides })]),
      attempts: 1,
      delayMs: 0,
      delay: async () => assert.fail("terminal identity conflict must not poll"),
    })

    assert.equal(result.status, "failed")
    assert.equal(result.reason, "required-ci-identity-conflict")
  }
})

test("only the exact candidate tag ref and SHA continue after tag validation", () => {
  const result = decideInvocation({
    candidateVersion: "0.8.22",
    candidateSha: SHA_22,
    githubSha: SHA_22,
    githubRef: "refs/tags/v0.8.22",
    tagState: { status: "present", tag: "v0.8.22", commitSha: SHA_22 },
  })

  assert.deepEqual(result, {
    disposition: "continue",
    tagAction: "validate",
    dispatchRef: null,
    exitBeforePreparation: false,
    conflicts: [],
  })
})

test("a branch coordinator at the candidate SHA still tags, dispatches, and exits", () => {
  for (const tagState of [
    { status: "absent", tag: "v0.8.22", commitSha: null },
    { status: "present", tag: "v0.8.22", commitSha: SHA_22 },
  ]) {
    const result = decideInvocation({
      candidateVersion: "0.8.22",
      candidateSha: SHA_22,
      githubSha: SHA_22,
      githubRef: "refs/heads/main",
      tagState,
    })

    assert.deepEqual(result, {
      disposition: "dispatch-and-exit",
      tagAction: tagState.status === "absent" ? "create" : "validate",
      dispatchRef: "v0.8.22",
      exitBeforePreparation: true,
      conflicts: [],
    })
  }
})

test("a coordinator at another SHA tags then dispatches the immutable ref and exits", () => {
  const result = decideInvocation({
    candidateVersion: "0.8.22",
    candidateSha: SHA_22,
    githubSha: SHA_23,
    githubRef: "refs/heads/main",
    tagState: { status: "absent", tag: "v0.8.22", commitSha: null },
  })

  assert.deepEqual(result, {
    disposition: "dispatch-and-exit",
    tagAction: "create",
    dispatchRef: "v0.8.22",
    exitBeforePreparation: true,
    conflicts: [],
  })
})

test("an existing candidate tag at another commit is a conflict", () => {
  const result = decideInvocation({
    candidateVersion: "0.8.22",
    candidateSha: SHA_22,
    githubSha: SHA_23,
    githubRef: "refs/heads/main",
    tagState: { status: "present", tag: "v0.8.22", commitSha: OTHER_SHA },
  })

  assert.equal(result.disposition, "blocked")
  assert.equal(result.tagAction, null)
  assert.equal(result.exitBeforePreparation, true)
  assert.deepEqual(result.conflicts, ["candidate-tag-commit-mismatch"])
})

test("invocation decisions bind the candidate tag to the exact candidate version", () => {
  assert.throws(
    () =>
      decideInvocation({
        candidateVersion: "0.8.22",
        candidateSha: SHA_22,
        githubSha: SHA_22,
        githubRef: "refs/tags/v0.8.22",
        tagState: { status: "present", tag: "v0.8.23", commitSha: SHA_22 },
      }),
    /candidate version/u,
  )
})

test("an exact candidate tag invocation with a mismatched SHA or missing tag blocks", () => {
  const wrongSha = decideInvocation({
    candidateVersion: "0.8.22",
    candidateSha: SHA_22,
    githubSha: SHA_23,
    githubRef: "refs/tags/v0.8.22",
    tagState: { status: "present", tag: "v0.8.22", commitSha: SHA_22 },
  })
  assert.equal(wrongSha.disposition, "blocked")
  assert.deepEqual(wrongSha.conflicts, ["candidate-invocation-ref-sha-mismatch"])

  const missingTag = decideInvocation({
    candidateVersion: "0.8.22",
    candidateSha: SHA_22,
    githubSha: SHA_22,
    githubRef: "refs/tags/v0.8.22",
    tagState: { status: "absent", tag: "v0.8.22", commitSha: null },
  })
  assert.equal(missingTag.disposition, "blocked")
  assert.deepEqual(missingTag.conflicts, ["candidate-tag-missing-at-invocation-ref"])
})

function repositoryFixture(commits, { ancestry = true, ancestryError = null } = {}) {
  const bySha = new Map(commits.map((entry) => [entry.sha, entry]))
  const history = commits.map((entry) => entry.sha).reverse()
  const head = commits.at(-1)?.sha
  const calls = []
  const resolveRef = (ref) =>
    ref === "main" || ref === "origin/main" || ref === "HEAD" ? head : ref
  return {
    calls,
    inventory: {
      async read({ ref }) {
        calls.push(["inventory", ref])
        const entry = bySha.get(ref)
        if (entry === undefined) throw new Error(`unknown fixture inventory ${ref}`)
        return releaseInventory(entry.version)
      },
    },
    git: {
      async listFirstParentHistory({ ref, maxCount }) {
        calls.push(["history", ref, maxCount])
        if (maxCount === 1) return [resolveRef(ref)]
        return history.slice(0, maxCount)
      },
      async firstParent(ref) {
        calls.push(["firstParent", ref])
        const parent = bySha.get(ref)?.parent
        if (parent === null || parent === undefined) throw new Error("fixture commit has no parent")
        return parent
      },
      async isAncestor({ ancestor, descendant }) {
        calls.push(["isAncestor", ancestor, descendant])
        assert.equal(descendant, "refs/remotes/origin/main")
        if (ancestryError !== null) throw ancestryError
        return ancestry
      },
      async listTree({ ref }) {
        calls.push(["listTree", ref])
        const entry = bySha.get(resolveRef(ref))
        return [...(entry.marker ? [MARKER_PATH] : []), ...entry.tree].join("\n")
      },
      async showFile({ ref, path }) {
        calls.push(["showFile", ref, path])
        const entry = bySha.get(ref)
        if (path !== MARKER_PATH || !entry?.marker) throw new Error("fixture file missing")
        return JSON.stringify(ACTIVE_MARKER)
      },
      async resolveTag({ tag }) {
        calls.push(["resolveTag", tag])
        const version = tag.slice(1)
        const entry = commits.find((item) => item.version === version && item.parent !== null)
        if (entry === undefined) throw new Error(`unknown fixture tag ${tag}`)
        return entry.sha
      },
    },
  }
}

function commit(sha, version, { parent = null, marker = false, tree = [] } = {}) {
  return { sha, version, parent, marker, tree }
}

function releaseInventory(version) {
  return {
    status: "valid",
    packages: PACKAGE_NAMES.map((name) => ({ name, version })),
  }
}

function candidateIdentity(version, commitSha) {
  return {
    version,
    commitSha,
    ciWorkflow: "CI",
    ciCheck: "validate",
    publisherWorkflow: ".github/workflows/release.yml",
  }
}

function selectedCandidate(version, commitSha, state) {
  return {
    candidate: candidateIdentity(version, commitSha),
    state,
    disposition:
      state === "NO_CANDIDATE" ? "noop" : state === "SUPERSEDED_NOOP" ? "audit-only" : "selected",
    tag: state === "CANDIDATE_VALIDATED" ? null : `v${version}`,
    conflicts: [],
  }
}

function tagRef(version, commitSha) {
  return {
    ref: `refs/tags/v${version}`,
    object: { type: "tag", sha: tagObjectSha(version) },
    peeledCommitSha: commitSha,
  }
}

function tagObjectSha(version) {
  return createHash("sha1").update(`annotated tag v${version}\n`).digest("hex")
}

function managedRelease(
  id,
  version,
  commitSha,
  {
    auditComplete = false,
    abandoned = false,
    published = false,
    releaseRecord: includeReleaseRecordOption,
  } = {},
) {
  const includeReleaseRecord = includeReleaseRecordOption ?? !abandoned
  const recordId = id * 10 + 1
  const assets = includeReleaseRecord ? [releaseRecordAsset(recordId)] : []
  if (auditComplete) assets.push({ id: id * 10 + 2, name: "audit-result.json" })
  if (abandoned) assets.push({ id: id * 10 + 3, name: "abandonment.json" })
  const abandonment = abandoned ? abandonmentRecord(version, commitSha) : null
  const abandonmentBytes = abandonment === null ? null : canonicalAbandonmentBytes(abandonment)
  const abandonmentMarker =
    abandonmentBytes === null
      ? null
      : abandonmentReleaseMarker({
          candidate: { version, commitSha },
          artifact: {
            manifestSha256: null,
            releaseRecordSha256: null,
            baseAssetSetSha256: null,
            attestationSet: null,
          },
          abandonmentSha256: sha256(abandonmentBytes),
        })
  return {
    id,
    version,
    tag_name: `v${version}`,
    name: `B4 v${version}`,
    target_commitish: "main",
    draft: !published,
    immutable: published,
    prerelease: false,
    ...(abandonmentMarker === null
      ? {}
      : {
          name: `B4 v${version} (abandoned before publication)`,
          body: canonicalAbandonmentReleaseBody({
            marker: abandonmentMarker,
            tombstone: abandonment,
          }),
        }),
    assets,
    record: releaseRecord(version, commitSha),
    ...(auditComplete
      ? {
          auditResult: {
            schemaVersion: 1,
            version,
            commitSha,
            manifestSha256: "b".repeat(64),
            workflowRunId: 300,
            runAttempt: 1,
            startedAt: "2026-08-24T12:00:00Z",
            finishedAt: "2026-08-24T12:05:00Z",
            checks: [
              {
                name: "public-release",
                conclusion: "success",
                detail: "Public release identity and package evidence verified",
              },
            ],
            conclusion: "success",
          },
        }
      : {}),
    ...(abandonment === null ? {} : { abandonment, abandonmentBytes }),
  }
}

function auditVerifiedDraftRelease(id, version, commitSha) {
  const release = managedRelease(id, version, commitSha, {
    auditComplete: true,
  })
  release.record.actionsArtifact.id = String(release.record.actionsArtifact.id)
  release.record.actionsArtifact.prepareRunId = String(release.record.actionsArtifact.prepareRunId)
  const template = observationForMarker({ phase: "AUDIT_VERIFIED" }).release.marker
  const auditBytes = canonicalAuditResultBytes(release.auditResult)
  const auditSha256 = sha256(auditBytes)
  const releaseRecordSha256 = sha256(canonicalReleaseRecordBytes(release.record))
  const subjects = [
    {
      subjectName: "manifest.json",
      subjectSha256: release.record.manifestSha256,
      bundleName: "manifest.json.intoto.jsonl",
      bundleSha256: "c".repeat(64),
    },
    ...Array.from({ length: 21 }, (_unused, index) => {
      const ordinal = String(index + 1).padStart(2, "0")
      const subjectName = `b4run-package-${ordinal}-${version}.tgz`
      return {
        subjectName,
        subjectSha256: (index + 1).toString(16).padStart(64, "0"),
        bundleName: `${subjectName}.intoto.jsonl`,
        bundleSha256: "c".repeat(64),
      }
    }),
  ]
  const baseAssets = [
    { name: "release-record.json", sha256: releaseRecordSha256 },
    { name: "manifest.json", sha256: release.record.manifestSha256 },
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
    ...template,
    revision: 7,
    version,
    commitSha,
    tag: `v${version}`,
    manifestSha256: release.record.manifestSha256,
    releaseRecordSha256,
    baseAssetSetSha256: sha256(Buffer.from(`${JSON.stringify(baseAssets)}\n`)),
    attestationSet: {
      ...template.attestationSet,
      sourceRef: `refs/tags/v${version}`,
      commitSha,
      subjects,
    },
    audit: {
      ...template.audit,
      workflowRunId: release.auditResult.workflowRunId,
      runUrl: `https://api.github.com/repos/cacheplane/b4run/actions/runs/${release.auditResult.workflowRunId}`,
      htmlUrl: `https://github.com/cacheplane/b4run/actions/runs/${release.auditResult.workflowRunId}`,
      runAttempt: release.auditResult.runAttempt,
      attemptAssetName: `audit-attempt-${release.auditResult.workflowRunId}-${release.auditResult.runAttempt}.json`,
      attemptSha256: auditSha256,
      canonicalSha256: auditSha256,
    },
  }
  const auditAsset = release.assets.find((asset) => asset.name === "audit-result.json")
  release.body = canonicalReleaseBody({ marker, manifest: null })
  release.assetBytes = new Map([[auditAsset.id, auditBytes]])
  return release
}

function premarkerCanonicalDraftRelease(
  id,
  version,
  commitSha,
  { attempt = "identical", workflowRunId = null } = {},
) {
  const release = auditVerifiedDraftRelease(id, version, commitSha)
  const verified = parseReleaseMarker(release.body)
  const runId = workflowRunId ?? verified.audit.workflowRunId
  const marker = {
    ...verified,
    revision: 6,
    phase: "AUDIT_DISPATCHED",
    audit: {
      ...verified.audit,
      workflowRunId: runId,
      runUrl: `https://api.github.com/repos/cacheplane/b4run/actions/runs/${runId}`,
      htmlUrl: `https://github.com/cacheplane/b4run/actions/runs/${runId}`,
      runAttempt: null,
      attemptAssetName: null,
      attemptSha256: null,
      canonicalSha256: null,
      conclusion: null,
    },
  }
  release.body = canonicalReleaseBody({ marker, manifest: null })
  const auditBytes = canonicalAuditResultBytes(release.auditResult)
  const attemptName = `audit-attempt-${release.auditResult.workflowRunId}-${release.auditResult.runAttempt}.json`
  const attemptBytes =
    attempt === "different"
      ? canonicalAuditResultBytes({
          ...release.auditResult,
          finishedAt: "2026-08-25T10:59:00.000Z",
        })
      : auditBytes
  if (attempt !== "missing") {
    const copies = attempt === "duplicate" ? 2 : 1
    for (let index = 0; index < copies; index += 1) {
      const assetId = id * 10 + 4 + index
      release.assets.push({ id: assetId, name: attemptName })
      release.assetBytes.set(assetId, attemptBytes)
    }
  }
  return release
}

function interruptedAbandonmentRelease(id, version, commitSha) {
  const release = managedRelease(id, version, commitSha, {
    abandoned: true,
    releaseRecord: false,
  })
  const recordBytes = Buffer.from(JSON.stringify(release.record))
  const marker = {
    schemaVersion: 1,
    epoch: "fixed-group-v1",
    revision: 1,
    phase: "ATTACHING",
    version,
    commitSha,
    tag: `v${version}`,
    manifestSha256: "b".repeat(64),
    releaseRecordSha256: sha256(recordBytes),
    baseAssetSetSha256: null,
    attestationSet: null,
    npmEvidenceSha256: null,
    smoke: null,
    audit: null,
    abandonmentSha256: null,
  }
  release.name = `B4 v${version}`
  release.body = canonicalReleaseBody({ marker, manifest: null })
  return release
}

function terminalAttestedAbandonmentRelease(id, version, commitSha) {
  const release = managedRelease(id, version, commitSha, {
    abandoned: true,
    releaseRecord: false,
  })
  const bytesByName = new Map()
  const recordBytes = Buffer.from(JSON.stringify(release.record))
  bytesByName.set("release-record.json", recordBytes)
  const anchoredBundleBytes = Buffer.from("fixture bytes for the anchored attestation bundle\n")
  const subjects = [
    "manifest.json",
    ...Array.from({ length: 21 }, (_, index) => `package-${String(index).padStart(2, "0")}.tgz`),
  ].map((subjectName) => {
    const subjectBytes = Buffer.from(`fixture bytes for ${subjectName}\n`)
    const bundleName = `${subjectName}.intoto.jsonl`
    const bundleBytes = anchoredBundleBytes
    bytesByName.set(subjectName, subjectBytes)
    bytesByName.set(bundleName, bundleBytes)
    return {
      subjectName,
      subjectSha256: sha256(subjectBytes),
      bundleName,
      bundleSha256: sha256(bundleBytes),
    }
  })
  const attestationSet = {
    repository: "cacheplane/b4run",
    workflow: ".github/workflows/release.yml",
    sourceRef: `refs/tags/v${version}`,
    commitSha,
    workflowRunId: 400,
    runAttempt: 1,
    subjects,
  }
  const baseAssets = [
    { name: "release-record.json", sha256: sha256(recordBytes) },
    { name: "manifest.json", sha256: subjects[0].subjectSha256 },
    ...subjects.slice(1).map((subject) => ({
      name: subject.subjectName,
      sha256: subject.subjectSha256,
    })),
    ...subjects.map((subject) => ({
      name: subject.bundleName,
      sha256: subject.bundleSha256,
    })),
  ]
  const previousMarker = {
    schemaVersion: 1,
    epoch: "fixed-group-v1",
    revision: 2,
    phase: "ESCROWED",
    version,
    commitSha,
    tag: `v${version}`,
    manifestSha256: subjects[0].subjectSha256,
    releaseRecordSha256: sha256(recordBytes),
    baseAssetSetSha256: sha256(Buffer.from(`${JSON.stringify(baseAssets)}\n`)),
    attestationSet,
    npmEvidenceSha256: null,
    smoke: null,
    audit: null,
    abandonmentSha256: null,
  }
  const previousBody = canonicalReleaseBody({
    marker: previousMarker,
    manifest: null,
  })
  release.abandonment = {
    ...release.abandonment,
    predecessor: {
      state: "CANDIDATE_ESCROWED",
      releaseStatus: "draft",
      releaseId: id,
      bodySha256: sha256(Buffer.from(previousBody, "utf8")),
      marker: previousMarker,
      artifact: {
        manifestSha256: previousMarker.manifestSha256,
        releaseRecordSha256: previousMarker.releaseRecordSha256,
        baseAssetSetSha256: previousMarker.baseAssetSetSha256,
        attestationSet: previousMarker.attestationSet,
      },
    },
  }
  release.abandonmentBytes = canonicalAbandonmentBytes(release.abandonment)
  const marker = abandonmentReleaseMarker({
    candidate: { version, commitSha },
    artifact: {
      manifestSha256: previousMarker.manifestSha256,
      releaseRecordSha256: previousMarker.releaseRecordSha256,
      baseAssetSetSha256: previousMarker.baseAssetSetSha256,
      attestationSet: previousMarker.attestationSet,
    },
    abandonmentSha256: sha256(release.abandonmentBytes),
    previousMarker,
  })
  release.assets = [
    ...baseAssets.map((asset, index) => ({
      id: id * 1_000 + index + 1,
      name: asset.name,
    })),
    { id: id * 1_000 + 100, name: "abandonment.json" },
  ]
  release.assetBytes = new Map([
    ...release.assets
      .filter((asset) => asset.name !== "abandonment.json")
      .map((asset) => [asset.id, bytesByName.get(asset.name)]),
    [id * 1_000 + 100, release.abandonmentBytes],
  ])
  release.name = `B4 v${version} (abandoned before publication)`
  release.body = canonicalAbandonmentReleaseBody({
    marker,
    tombstone: release.abandonment,
    previousMarker,
  })
  return release
}

function abandonmentRecord(version, commitSha) {
  const observation = (workflowRunId, observedAt) => ({
    workflowRunId,
    runAttempt: 1,
    observedAt,
    packages: PACKAGE_NAMES.map((name) => ({
      name,
      version,
      status: "ABSENT",
      httpStatus: 404,
      code: "E404",
    })),
  })
  return {
    schemaVersion: 1,
    version,
    commitSha,
    tag: `v${version}`,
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
    reason: "Candidate preparation is deterministically defective",
    actor: "release-operator",
    actorId: 200,
    recordedAt: "2026-08-24T12:04:00Z",
    approval: {
      environment: "release-abandonment",
      environmentId: 200,
      reviewerId: 201,
      reviewer: "release-reviewer",
      state: "approved",
      observedAt: "2026-08-24T11:59:00Z",
      workflowRunId: 300,
      runAttempt: 1,
    },
    actionsHistory: {
      workflowRunId: 300,
      runAttempt: 1,
      observedAt: "2026-08-24T12:03:30Z",
      publishJobStarted: false,
      registryMutationStarted: false,
    },
    observations: [
      observation(300, "2026-08-24T12:01:00Z"),
      observation(300, "2026-08-24T12:03:00Z"),
    ],
  }
}

function unmanagedRelease(id) {
  return { id, tag_name: "@b4run/core@0.8.21", draft: false, assets: [] }
}

function releaseRecordAsset(id) {
  return { id, name: "release-record.json" }
}

function releaseRecord(version, commitSha) {
  return {
    schemaVersion: 1,
    version,
    commitSha,
    tag: `v${version}`,
    manifestSha256: "b".repeat(64),
    actionsArtifact: {
      id: 100,
      name: `release-v${version}-${commitSha.slice(0, 12)}`,
      serviceDigest: `sha256:${"c".repeat(64)}`,
      prepareRunId: 200,
      prepareRunAttempt: 1,
    },
  }
}

function githubFixture({ tags = [], releases = [] } = {}) {
  const calls = []
  const releasesById = new Map(releases.map((release) => [release.id, release]))
  const assetBytes = new Map()
  for (const release of releases) {
    if (release.assetBytes instanceof Map) {
      for (const [assetId, bytes] of release.assetBytes) assetBytes.set(assetId, bytes)
    }
    const recordAsset = release.assets.find((asset) => asset.name === "release-record.json")
    if (recordAsset !== undefined) assetBytes.set(recordAsset.id, release.record)
    const auditAsset = release.assets.find((asset) => asset.name === "audit-result.json")
    if (auditAsset !== undefined && !assetBytes.has(auditAsset.id)) {
      assetBytes.set(auditAsset.id, release.auditResult)
    }
    const abandonmentAsset = release.assets.find((asset) => asset.name === "abandonment.json")
    if (abandonmentAsset !== undefined) {
      assetBytes.set(abandonmentAsset.id, release.abandonmentBytes ?? release.abandonment)
    }
  }
  return {
    calls,
    async listTagRefs() {
      calls.push(["listTagRefs"])
      return present(
        "tag-refs",
        tags.map(({ peeledCommitSha, ...tag }) => tag),
      )
    },
    async getRef({ ref }) {
      calls.push(["getRef", ref])
      const tag = tags.find((item) => item.ref === `refs/${ref}`)
      if (tag === undefined) throw new Error(`unknown fixture ref ${ref}`)
      return present("ref", { ref: tag.ref, object: tag.object })
    },
    async getGitTag({ tagSha }) {
      calls.push(["getGitTag", tagSha])
      const tag = tags.find((item) => item.object.sha === tagSha)
      if (tag === undefined) throw new Error(`unknown fixture annotated tag ${tagSha}`)
      return present("git-tag", {
        tag: tag.ref.slice("refs/tags/".length),
        object: { type: "commit", sha: tag.peeledCommitSha },
      })
    },
    async listReleases() {
      calls.push(["listReleases"])
      return present(
        "releases",
        releases.map(
          ({
            record,
            auditResult,
            abandonment,
            abandonmentBytes,
            assets,
            assetBytes,
            ...release
          }) => release,
        ),
      )
    },
    async getReleaseByTag({ tag }) {
      calls.push(["getReleaseByTag", tag])
      const release = releases.find((item) => item.tag_name === tag)
      if (release === undefined) throw new Error(`unknown fixture Release ${tag}`)
      const { record, auditResult, abandonment, abandonmentBytes, assets, assetBytes, ...value } =
        release
      return present("release", value)
    },
    async listReleaseAssets({ releaseId }) {
      calls.push(["listReleaseAssets", releaseId])
      return present("release-assets", releasesById.get(releaseId)?.assets ?? [])
    },
    async downloadReleaseAsset({ assetId }) {
      calls.push(["downloadReleaseAsset", assetId])
      const value = assetBytes.get(assetId)
      const bytes = Buffer.isBuffer(value) ? value : Buffer.from(JSON.stringify(value))
      return {
        status: "PRESENT",
        operation: "release-asset-download",
        httpStatus: 200,
        code: null,
        contentBase64: bytes.toString("base64"),
      }
    },
  }
}

function present(operation, value) {
  return { status: "PRESENT", operation, httpStatus: 200, code: null, value }
}

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex")
}

function compareText(left, right) {
  return left === right ? 0 : left < right ? -1 : 1
}

function ciAttempt({
  status,
  conclusion = null,
  workflowName = "CI",
  workflowPath = ".github/workflows/ci.yml",
  workflowBranch = "main",
  workflowEvent = "push",
  checkName = "validate",
  headSha = SHA_22,
  workflowSuiteId = 77,
} = {}) {
  return {
    workflow: {
      id: 101,
      run_attempt: 2,
      name: workflowName,
      path: workflowPath,
      head_sha: headSha,
      head_branch: workflowBranch,
      event: workflowEvent,
      check_suite_id: workflowSuiteId,
      status,
      conclusion,
    },
    check: {
      name: checkName,
      head_sha: headSha,
      check_suite: { id: 77 },
      status,
      conclusion,
    },
  }
}

function ciFixture(attempts) {
  let index = 0
  return {
    attemptsRead: () => index,
    async getCommitCheckRuns({ commitSha }) {
      assert.equal(commitSha, SHA_22)
      const check = attempts[Math.min(index, attempts.length - 1)].check
      return present("commit-check-runs", check === undefined ? [] : [check])
    },
    async listWorkflowRuns({ workflow, commitSha }) {
      assert.equal(workflow, "ci.yml")
      assert.equal(commitSha, SHA_22)
      const attempt = attempts[Math.min(index, attempts.length - 1)]
      index += 1
      return present("workflow-runs", [attempt.workflow])
    },
  }
}

test("scheduled discovery classifies a recorded version as terminal and lets a newer candidate win", async () => {
  const repository = recordedRepository(recordedCommits(RECORD_SHA), [boundTerminalRecord()])
  const github = githubFixture({
    tags: [tagRef(RECORD_VERSION, RECORD_SHA), tagRef("0.8.23", SHA_23)],
  })

  const result = await discoverScheduledCandidate({
    terminalRecordRef: RECORD_REF,
    inventory: repository.inventory,
    git: repository.git,
    github,
    marker: ACTIVE_MARKER,
  })

  assert.equal(result.candidate.version, "0.8.23")
  assert.equal(result.disposition, "selected")
  assert.deepEqual(result.conflicts, [])
  assert.deepEqual(result, selectedCandidate("0.8.23", SHA_23, "CANDIDATE_TAGGED"))
})

test("scheduled discovery still blocks a newer candidate behind an unrecorded older tag", async () => {
  const repository = recordedRepository(recordedCommits(RECORD_SHA), [])
  const github = githubFixture({
    tags: [tagRef(RECORD_VERSION, RECORD_SHA), tagRef("0.8.23", SHA_23)],
  })

  const result = await discoverScheduledCandidate({
    terminalRecordRef: RECORD_REF,
    inventory: repository.inventory,
    git: repository.git,
    github,
    marker: ACTIVE_MARKER,
  })

  assert.deepEqual(result, selectedCandidate(RECORD_VERSION, RECORD_SHA, "CANDIDATE_TAGGED"))
})

test("scheduled discovery rejects a record whose commit differs from the tag peel", async () => {
  const repository = recordedRepository(recordedCommits(SHA_22), [boundTerminalRecord()])
  const github = githubFixture({
    tags: [tagRef(RECORD_VERSION, SHA_22), tagRef("0.8.23", SHA_23)],
  })

  await assert.rejects(
    discoverScheduledCandidate({
      terminalRecordRef: RECORD_REF,
      inventory: repository.inventory,
      git: repository.git,
      github,
      marker: ACTIVE_MARKER,
    }),
    /tag peel/u,
  )
})

test("scheduled discovery rejects a record bound to another annotated tag object", async () => {
  const repository = recordedRepository(recordedCommits(RECORD_SHA), [
    boundTerminalRecord({ tag: { objectSha: "9".repeat(40) } }),
  ])
  const github = githubFixture({
    tags: [tagRef(RECORD_VERSION, RECORD_SHA), tagRef("0.8.23", SHA_23)],
  })

  await assert.rejects(
    discoverScheduledCandidate({
      terminalRecordRef: RECORD_REF,
      inventory: repository.inventory,
      git: repository.git,
      github,
      marker: ACTIVE_MARKER,
    }),
    /tag peel/u,
  )
})

test("the stamped tombstone draft for a recorded version is not inspected", async () => {
  const value = boundTerminalRecord()
  const repository = recordedRepository(recordedCommits(RECORD_SHA), [value])
  const github = githubFixture({
    tags: [tagRef(RECORD_VERSION, RECORD_SHA), tagRef("0.8.23", SHA_23)],
    releases: [stampedTombstoneRelease(value)],
  })

  const result = await discoverScheduledCandidate({
    terminalRecordRef: RECORD_REF,
    inventory: repository.inventory,
    git: repository.git,
    github,
    marker: ACTIVE_MARKER,
  })

  assert.deepEqual(result, selectedCandidate("0.8.23", SHA_23, "CANDIDATE_TAGGED"))
  assert.deepEqual(
    github.calls.filter(([operation]) => operation === "listReleaseAssets"),
    [],
  )
})

test("a visible Release for a recorded version must be its exact stamped tombstone", async () => {
  const value = boundTerminalRecord()
  const stamped = stampedTombstoneRelease(value)
  const cases = [
    [
      "unstamped escrowed draft",
      {
        ...stamped,
        name: `B4 v${RECORD_VERSION}`,
        body: canonicalReleaseBody({ marker: value.predecessor.marker, manifest: null }),
      },
    ],
    ["published immutable Release", { ...stamped, draft: false, immutable: true }],
    [
      "another record's digest",
      stampedTombstoneRelease(
        boundTerminalRecord({ reason: "A different reason produces a different record digest." }),
      ),
    ],
  ]

  for (const [name, release] of cases) {
    const repository = recordedRepository(recordedCommits(RECORD_SHA), [value])
    const github = githubFixture({
      tags: [tagRef(RECORD_VERSION, RECORD_SHA), tagRef("0.8.23", SHA_23)],
      releases: [release],
    })

    await assert.rejects(
      discoverScheduledCandidate({
        terminalRecordRef: RECORD_REF,
        inventory: repository.inventory,
        git: repository.git,
        github,
        marker: ACTIVE_MARKER,
      }),
      /not its stamped tombstone/u,
      name,
    )
    assert.deepEqual(
      github.calls.filter(([operation]) => operation === "listReleaseAssets"),
      [],
      name,
    )
  }
})

test("scheduled discovery lists the terminal record tree exactly once for every tag", async () => {
  const repository = recordedRepository(recordedCommits(RECORD_SHA), [boundTerminalRecord()])
  const github = githubFixture({
    tags: [tagRef(RECORD_VERSION, RECORD_SHA), tagRef("0.8.23", SHA_23)],
  })

  await discoverScheduledCandidate({
    terminalRecordRef: RECORD_REF,
    inventory: repository.inventory,
    git: repository.git,
    github,
    marker: ACTIVE_MARKER,
  })

  assert.deepEqual(
    repository.calls.filter(([operation, ref]) => operation === "listTree" && ref === RECORD_REF),
    [["listTree", RECORD_REF]],
  )
})

test("a recorded tag whose commit is not an exact candidate fails closed", async () => {
  const repository = recordedRepository(
    [
      commit(BASE_SHA, "0.8.20"),
      commit(CUTOVER_SHA, "0.8.20", { parent: BASE_SHA, marker: true }),
      commit(RECORD_SHA, "0.8.20", { parent: CUTOVER_SHA, marker: true }),
    ],
    [boundTerminalRecord()],
  )
  const foreign = {
    ...repository,
    git: {
      ...repository.git,
      async resolveTag({ tag }) {
        return tag === `v${RECORD_VERSION}` ? RECORD_SHA : repository.git.resolveTag({ tag })
      },
    },
  }
  const github = githubFixture({ tags: [tagRef(RECORD_VERSION, RECORD_SHA)] })

  await assert.rejects(
    discoverScheduledCandidate({
      terminalRecordRef: RECORD_REF,
      inventory: foreign.inventory,
      git: foreign.git,
      github,
      marker: ACTIVE_MARKER,
    }),
    /is not an exact release candidate/u,
  )
})

test("a recorded tag at a pre-marker commit is skipped like any legacy candidate", async () => {
  const repository = recordedRepository(
    [
      commit(BASE_SHA, "0.8.20"),
      commit(CUTOVER_SHA, "0.8.20", { parent: BASE_SHA, marker: true }),
      commit(RECORD_SHA, RECORD_VERSION, { parent: CUTOVER_SHA }),
      commit(SHA_23, "0.8.23", { parent: RECORD_SHA, marker: true }),
    ],
    [boundTerminalRecord()],
  )
  const github = githubFixture({
    tags: [tagRef(RECORD_VERSION, RECORD_SHA), tagRef("0.8.23", SHA_23)],
  })

  const result = await discoverScheduledCandidate({
    terminalRecordRef: RECORD_REF,
    inventory: repository.inventory,
    git: repository.git,
    github,
    marker: ACTIVE_MARKER,
  })

  assert.deepEqual(result, selectedCandidate("0.8.23", SHA_23, "CANDIDATE_TAGGED"))
})

test("inspectAbandonmentRelease accepts an operator-recovery tombstone on a visible draft", async () => {
  const repository = recordedRepository(recordedCommits(RECORD_SHA), [])
  const abandoned = operatorRecoveryAbandonmentRelease(3_100)

  const result = await discoverScheduledCandidate({
    terminalRecordRef: RECORD_REF,
    inventory: repository.inventory,
    git: repository.git,
    github: githubFixture({
      tags: [tagRef(RECORD_VERSION, RECORD_SHA)],
      releases: [abandoned],
    }),
    marker: ACTIVE_MARKER,
    async verifyTerminalAbandonment(input) {
      assert.equal(input.candidate.commitSha, RECORD_SHA)
      assert.equal(input.release.tag, `v${RECORD_VERSION}`)
      return true
    },
  })

  assert.deepEqual(result, selectedCandidate("0.8.23", SHA_23, "CANDIDATE_VALIDATED"))
})

function boundTerminalRecord({ tag = {}, ...overrides } = {}) {
  const value = terminalRecordFixture(overrides)
  return {
    ...value,
    tag: { ...value.tag, objectSha: tagObjectSha(RECORD_VERSION), ...tag },
  }
}

function recordedCommits(candidateSha) {
  return [
    commit(BASE_SHA, "0.8.20"),
    commit(CUTOVER_SHA, "0.8.20", { parent: BASE_SHA, marker: true }),
    commit(candidateSha, RECORD_VERSION, { parent: CUTOVER_SHA, marker: true }),
    commit(SHA_23, "0.8.23", { parent: candidateSha, marker: true }),
  ]
}

function recordedRepository(commits, records, options) {
  const repository = repositoryFixture(commits, options)
  const textByPath = new Map(
    records.map((value) => [
      `scripts/release/terminal-records/v${value.version}.json`,
      canonicalTerminalRecordBytes(value).toString("utf8"),
    ]),
  )
  return {
    ...repository,
    git: {
      ...repository.git,
      async listTree({ ref }) {
        if (ref !== RECORD_REF) return repository.git.listTree({ ref })
        repository.calls.push(["listTree", ref])
        return [...textByPath.keys(), ""].join("\n")
      },
      async showFile({ ref, path }) {
        if (ref !== RECORD_REF) return repository.git.showFile({ ref, path })
        repository.calls.push(["showFile", ref, path])
        const text = textByPath.get(path)
        if (text === undefined) throw new Error(`unknown fixture terminal record ${path}`)
        return text
      },
    },
  }
}

function stampedTombstoneRelease(value) {
  const bytes = canonicalTerminalRecordBytes(value)
  const marker = abandonmentReleaseMarker({
    candidate: { version: value.version, commitSha: value.commitSha },
    artifact: value.predecessor.artifact,
    abandonmentSha256: sha256(bytes),
    previousMarker: value.predecessor.marker,
  })
  return {
    id: value.predecessor.releaseId,
    tag_name: `v${value.version}`,
    name: `B4 v${value.version} (abandoned before publication)`,
    target_commitish: "main",
    draft: true,
    immutable: false,
    prerelease: false,
    body: canonicalAbandonmentReleaseBody({
      marker,
      tombstone: value,
      previousMarker: value.predecessor.marker,
    }),
    assets: [],
  }
}

function operatorRecoveryAbandonmentRelease(id) {
  const version = RECORD_VERSION
  const commitSha = RECORD_SHA
  const record = releaseRecord(version, commitSha)
  const recordBytes = Buffer.from(JSON.stringify(record))
  const bytesByName = new Map([["release-record.json", recordBytes]])
  const bundleBytes = Buffer.from("fixture bytes for the anchored attestation bundle\n")
  const subjects = [
    "manifest.json",
    ...Array.from({ length: 21 }, (_, index) => `package-${String(index).padStart(2, "0")}.tgz`),
  ].map((subjectName) => {
    const subjectBytes = Buffer.from(`fixture bytes for ${subjectName}\n`)
    const bundleName = `${subjectName}.intoto.jsonl`
    bytesByName.set(subjectName, subjectBytes)
    bytesByName.set(bundleName, bundleBytes)
    return {
      subjectName,
      subjectSha256: sha256(subjectBytes),
      bundleName,
      bundleSha256: sha256(bundleBytes),
    }
  })
  const attestationSet = {
    repository: "cacheplane/b4run",
    workflow: ".github/workflows/release.yml",
    sourceRef: `refs/tags/v${version}`,
    commitSha,
    workflowRunId: 400,
    runAttempt: 1,
    subjects,
  }
  const baseAssets = [
    { name: "release-record.json", sha256: sha256(recordBytes) },
    { name: "manifest.json", sha256: subjects[0].subjectSha256 },
    ...subjects.slice(1).map((subject) => ({
      name: subject.subjectName,
      sha256: subject.subjectSha256,
    })),
    ...subjects.map((subject) => ({
      name: subject.bundleName,
      sha256: subject.bundleSha256,
    })),
  ]
  const previousMarker = {
    ...terminalPredecessorMarker(),
    manifestSha256: subjects[0].subjectSha256,
    releaseRecordSha256: sha256(recordBytes),
    baseAssetSetSha256: sha256(Buffer.from(`${JSON.stringify(baseAssets)}\n`)),
    attestationSet,
  }
  const previousBody = canonicalReleaseBody({ marker: previousMarker, manifest: null })
  const assets = [
    ...baseAssets.map((asset, index) => ({ id: id + index + 1, name: asset.name })),
    { id: id + 100, name: "abandonment.json" },
  ]
  const base = terminalRecordFixture()
  const tombstone = terminalRecordFixture({
    predecessor: {
      state: "CANDIDATE_ESCROWED",
      releaseId: id,
      releaseStatus: "draft",
      bodySha256: sha256(Buffer.from(previousBody, "utf8")),
      marker: previousMarker,
      artifact: {
        manifestSha256: previousMarker.manifestSha256,
        releaseRecordSha256: previousMarker.releaseRecordSha256,
        baseAssetSetSha256: previousMarker.baseAssetSetSha256,
        attestationSet,
      },
    },
    evidence: {
      ...base.evidence,
      escrowAssets: assets
        .filter((asset) => asset.name !== "abandonment.json")
        .map((asset) => ({
          id: asset.id,
          name: asset.name,
          sha256: sha256(bytesByName.get(asset.name)),
        })),
    },
  })
  const abandonmentBytes = canonicalAbandonmentBytes(tombstone)
  const marker = abandonmentReleaseMarker({
    candidate: { version, commitSha },
    artifact: tombstone.predecessor.artifact,
    abandonmentSha256: sha256(abandonmentBytes),
    previousMarker,
  })
  return {
    id,
    version,
    tag_name: `v${version}`,
    name: `B4 v${version} (abandoned before publication)`,
    target_commitish: "main",
    draft: true,
    immutable: false,
    prerelease: false,
    body: canonicalAbandonmentReleaseBody({ marker, tombstone, previousMarker }),
    assets,
    record,
    abandonment: tombstone,
    abandonmentBytes,
    assetBytes: new Map(
      assets
        .filter((asset) => asset.name !== "abandonment.json")
        .map((asset) => [asset.id, bytesByName.get(asset.name)]),
    ),
  }
}

for (const status of ["queued", "in_progress", "waiting", "pending", "requested"]) {
  test(`required CI waits for an absent validate job while exact main CI is ${status}`, async () => {
    const absent = ciAttempt({ status })
    delete absent.check
    const fixture = ciFixture([
      absent,
      ciAttempt({ status: "in_progress" }),
      ciAttempt({ status: "completed", conclusion: "success" }),
    ])
    const delays = []
    const result = await waitForRequiredCi({
      sha: SHA_22,
      github: fixture,
      attempts: 3,
      delayMs: 25,
      delay: async (ms) => delays.push(ms),
    })
    assert.equal(result.status, "success")
    assert.deepEqual(delays, [25, 25])
    assert.equal(fixture.attemptsRead(), 3)
  })
}

test("an absent validate job remains bounded by the existing polling budget", async () => {
  const absent = ciAttempt({ status: "in_progress" })
  delete absent.check
  const fixture = ciFixture([absent])
  let delays = 0
  const result = await waitForRequiredCi({
    sha: SHA_22,
    github: fixture,
    attempts: 3,
    delayMs: 1,
    delay: async () => delays++,
  })
  assert.equal(result.status, "timeout")
  assert.equal(result.retryable, true)
  assert.equal(fixture.attemptsRead(), 3)
  assert.equal(delays, 2)
})

for (const [label, overrides] of [
  ["completed success", { status: "completed", conclusion: "success" }],
  ["completed failure", { status: "completed", conclusion: "failure" }],
  ["completed cancellation", { status: "completed", conclusion: "cancelled" }],
  ["unknown status", { status: "unknown" }],
  ["premature conclusion", { status: "in_progress", conclusion: "success" }],
  ["wrong suite", { status: "in_progress", workflowSuiteId: 0 }],
  ["wrong branch", { status: "in_progress", workflowBranch: "feature" }],
  ["wrong event", { status: "in_progress", workflowEvent: "pull_request" }],
]) {
  test(`absent validate cannot hide ${label}`, async () => {
    const absent = ciAttempt(overrides)
    delete absent.check
    const result = await waitForRequiredCi({
      sha: SHA_22,
      github: ciFixture([absent]),
      attempts: 3,
      delayMs: 1,
      delay: async () => assert.fail("invalid identity must stop immediately"),
    })
    assert.equal(result.status, "failed")
    assert.equal(result.retryable, false)
  })
}

test("an uncorrelated validate check cannot take the new absent-job route", async () => {
  const result = await waitForRequiredCi({
    sha: SHA_22,
    github: ciFixture([ciAttempt({ status: "in_progress", workflowSuiteId: 88 })]),
    attempts: 3,
    delayMs: 1,
    delay: async () => assert.fail("identity conflict must stop immediately"),
  })
  assert.equal(result.status, "failed")
})

for (const newCandidate of [false, true]) {
  test(`detached scheduled discovery after a completed release: ${newCandidate ? "new candidate" : "no-op"}`, async (t) => {
    const repository = await detachedRepositoryFixture(t, { newCandidate })
    let verified = 0
    const result = await discoverScheduledCandidate({
      terminalRecordRef: "HEAD",
      inventory: repository.inventory,
      git: repository.reader,
      github: repository.github,
      marker: ACTIVE_MARKER,
      async verifyTerminalPublication({ candidate }) {
        verified += 1
        assert.equal(candidate.commitSha, repository.releaseSha)
        return true
      },
    })
    assert.equal(verified, 1)
    if (newCandidate) {
      assert.deepEqual(result, selectedCandidate("0.8.30", repository.head, "CANDIDATE_VALIDATED"))
    } else {
      assert.equal(result.state, "NO_CANDIDATE")
      assert.equal(result.disposition, "noop")
      assert.equal(result.candidate, null)
    }
  })
}

test("scheduled history cannot substitute local main for missing canonical main", async (t) => {
  const repository = await detachedRepositoryFixture(t)
  repository.command("update-ref", "refs/heads/main", repository.head)
  repository.command("update-ref", "-d", "refs/remotes/origin/main")
  await assert.rejects(
    discoverScheduledCandidate({
      terminalRecordRef: "HEAD",
      inventory: repository.inventory,
      git: repository.reader,
      github: githubFixture(),
      marker: ACTIVE_MARKER,
    }),
    (error) => error.code === "REF_NOT_FOUND",
  )
})

async function detachedRepositoryFixture(t, { newCandidate = false } = {}) {
  const root = await mkdtemp(join(tmpdir(), "b4-detached-candidate-"))
  t.after(() => rm(root, { recursive: true, force: true }))
  const command = (...args) =>
    execFileSync(
      "git",
      [
        "-c",
        "user.name=B4 fixture",
        "-c",
        "user.email=fixture@example.invalid",
        "-c",
        "commit.gpgsign=false",
        "-c",
        "tag.gpgsign=false",
        ...args,
      ],
      { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    ).trim()
  const versions = new Map()
  const commitVersion = (version) => {
    command("add", ".")
    command("commit", "--allow-empty", "-m", `Fixture ${version}`)
    const sha = command("rev-parse", "HEAD")
    versions.set(sha, version)
    return sha
  }
  command("init", "--initial-branch=fixture")
  commitVersion("0.8.27")
  await mkdir(dirname(join(root, MARKER_PATH)), { recursive: true })
  await writeFile(join(root, MARKER_PATH), JSON.stringify(ACTIVE_MARKER))
  const releaseSha = commitVersion("0.8.28")
  command("tag", "-a", "v0.8.28", "-m", "Fixture release", releaseSha)
  const head = commitVersion(newCandidate ? "0.8.30" : "0.8.28")
  command("update-ref", "refs/remotes/origin/main", head)
  command("checkout", "--detach", head)
  command("branch", "-D", "fixture")
  assert.throws(() => command("symbolic-ref", "-q", "HEAD"))
  assert.throws(() => command("show-ref", "--verify", "refs/heads/main"))
  assert.equal(command("rev-parse", "refs/remotes/origin/main"), head)
  const tag = tagRef("0.8.28", releaseSha)
  tag.object.sha = command("rev-parse", "refs/tags/v0.8.28")
  return {
    head,
    releaseSha,
    command,
    reader: createGitReader({ root }),
    inventory: {
      async read({ ref }) {
        assert.ok(versions.has(ref), "inventory must refer to an exact fixture commit")
        return releaseInventory(versions.get(ref))
      },
    },
    github: githubFixture({
      tags: [tag],
      releases: [
        managedRelease(21, "0.8.28", releaseSha, { auditComplete: true, published: true }),
      ],
    }),
  }
}

function taggedRecoveryFixture(records, releases = []) {
  const commits = [
    commit(BASE_SHA, "0.15.2"),
    commit(CUTOVER_SHA, "0.15.2", { parent: BASE_SHA, marker: true }),
    commit(TAGGED_COMMIT, TAGGED_VERSION, { parent: CUTOVER_SHA, marker: true }),
    commit(SHA_24, "0.15.4", { parent: TAGGED_COMMIT, marker: true }),
  ]
  const repository = recordedRepository(commits, records)
  const tags = [
    { ...tagRef(TAGGED_VERSION, TAGGED_COMMIT), object: { type: "tag", sha: TAGGED_OBJECT } },
    tagRef("0.15.4", SHA_24),
  ]
  return {
    terminalRecordRef: RECORD_REF,
    ...repository,
    github: githubFixture({ tags, releases }),
    marker: ACTIVE_MARKER,
  }
}

test("the pinned git-only 0.15.3 record releases the newer candidate and absence of that record blocks it", async () => {
  const unrecorded = await discoverScheduledCandidate(taggedRecoveryFixture([]))
  const recorded = await discoverScheduledCandidate(taggedRecoveryFixture([tagged0153Record()]))

  assert.equal(unrecorded.candidate.version, "0.15.3")
  assert.equal(recorded.candidate.version, "0.15.4")
})

test("a git-only record refuses even a visible Release carrying its digest", async () => {
  const value = tagged0153Record()
  const marker = abandonmentReleaseMarker({
    candidate: { version: TAGGED_VERSION, commitSha: TAGGED_COMMIT },
    artifact: {
      manifestSha256: null,
      releaseRecordSha256: null,
      baseAssetSetSha256: null,
      attestationSet: null,
    },
    abandonmentSha256: sha256(canonicalTerminalRecordBytes(value)),
    previousMarker: null,
  })
  const release = {
    id: 100,
    tag_name: "v0.15.3",
    name: "B4 v0.15.3 (abandoned before publication)",
    draft: true,
    immutable: false,
    assets: [],
    body: canonicalReleaseBody({ marker, manifest: null }),
  }

  await assert.rejects(
    discoverScheduledCandidate(taggedRecoveryFixture([value], [release])),
    /git-only.*Release/iu,
  )
})

test("direct scheduled historical discovery uses the same fresh production terminal verifier", async () => {
  const sha = "877ce4899406cebabc150e80309cb5dbf2299bee"
  const repository = repositoryFixture([
    commit(BASE_SHA, "0.15.4"),
    commit(sha, "0.15.5", { parent: BASE_SHA, marker: true }),
    commit(SHA_22, "0.15.7", { parent: sha, marker: true }),
  ])
  const older = managedRelease(424591222, "0.15.5", sha, { auditComplete: true, published: true })
  const github = githubFixture({ tags: [tagRef("0.15.5", sha)], releases: [older] })
  let freshChecks = 0
  for (const method of [
    "getRelease",
    "listActionsArtifacts",
    "listActionsRunArtifacts",
    "downloadActionsArtifact",
    "getActionsRun",
    "getActionsRunAttempt",
    "listActionsRunJobs",
  ]) {
    github[method] = async () => {
      throw new Error("fresh authority unavailable")
    }
  }
  github.getCommitCheckRuns = async () => {
    freshChecks++
    throw new Error("fresh authority unavailable")
  }
  github.listWorkflowRuns = async () => {
    throw new Error("fresh authority unavailable")
  }

  const result = await discoverScheduledCandidate({
    terminalRecordRef: RECORD_REF,
    inventory: repository.inventory,
    git: repository.git,
    github,
    marker: ACTIVE_MARKER,
    npm: { async observePackageVersion() {}, async downloadRegistryTarball() {} },
    attestations: { async verify() {} },
  })

  assert.equal(freshChecks, 1)
  assert.equal(result.candidate.version, "0.15.5")
  assert.notEqual(result.state, "AUDIT_COMPLETE")
})

const failedSha = "1b81701bdd858cd17e4bffb43f694e0a73fe7c4a"
const fixSha = "6746ae4b62ac057647470561533983081524a961"
function failedDraftFixture(change = () => {}) {
  const repository = repositoryFixture([
    commit(BASE_SHA, "0.15.8"),
    commit(failedSha, "0.15.9", { parent: BASE_SHA, marker: true }),
    commit(fixSha, "0.15.9", { parent: failedSha, marker: true }),
    commit(SHA_23, "0.15.10", { parent: fixSha, marker: true }),
  ])
  const { marker, assets, record } = failed0159
  const release = {
    id: 484600162,
    name: "B4 v0.15.9",
    target_commitish: "main",
    tag_name: "untagged-721ca1a3bf73899ecbee",
    draft: true,
    immutable: false,
    prerelease: false,
    body: canonicalReleaseBody({ marker, manifest: null }),
    assets: assets.map(([id, name, digest, size]) => ({
      id,
      name,
      digest,
      size,
      state: "uploaded",
    })),
    record: canonicalReleaseRecordBytes(record),
  }
  const tag = tagRef("0.15.9", failedSha)
  tag.object.sha = "65f24606be9d36fe72b7c1f40b02de2cfc974a8d"
  const tags = [tag],
    releases = [release]
  const ancestor = repository.git.isAncestor
  repository.git.isAncestor = async (query) =>
    query.descendant === SHA_23 ? query.ancestor === fixSha : ancestor(query)
  change({ tag, release, tags, releases, git: repository.git })
  return {
    git: repository.git,
    inventory: repository.inventory,
    github: githubFixture({ tags, releases }),
    marker: ACTIVE_MARKER,
    terminalRecordRef: RECORD_REF,
  }
}

test("only the unchanged failed 0.15.9 draft yields to the fixed successor", async () => {
  const options = failedDraftFixture()
  const selected = await discoverScheduledCandidate(options)
  assert.deepEqual(selected, selectedCandidate("0.15.10", SHA_23, "CANDIDATE_VALIDATED"))
  const exact = await resolveProductionCandidate({
    ...options,
    event: { inputs: { version: "0.15.10", commitSha: SHA_23 } },
  })
  assert.deepEqual(exact, selected)
  const other = await discoverScheduledCandidate(
    failedDraftFixture(({ tags }) => tags.push(tagRef("0.15.10", SHA_23))),
  )
  assert.equal(other.state, "CANDIDATE_TAGGED")
  assert.equal(other.candidate.commitSha, SHA_23)
})

test("the failed 0.15.9 draft cannot be directly resumed", async () => {
  for (const event of [
    { inputs: { version: "0.15.9", commitSha: failedSha } },
    { ref: "refs/heads/main", after: failedSha },
  ]) {
    await assert.rejects(
      resolveProductionCandidate({ ...failedDraftFixture(), event }),
      /0\.15\.9/u,
    )
  }
})

test("0.15.9 disposition refuses missing, changed or conflicting release evidence", async () => {
  for (const change of [
    ({ release }) => {
      release.draft = false
    },
    ({ release }) => {
      release.id++
    },
    ({ release }) => {
      release.body += " "
    },
    ({ release }) => {
      release.assets.pop()
    },
    ({ release }) => {
      release.assets[0].digest = `sha256:${"0".repeat(64)}`
    },
    ({ release }) => {
      release.assets[0].state = "new"
    },
    ({ release }) => {
      release.record = Buffer.concat([release.record, Buffer.from(" ")])
    },
    ({ tag }) => {
      tag.object.sha = SHA_21
    },
    ({ tags }) => {
      tags.pop()
    },
    ({ releases }) => {
      releases.pop()
    },
    ({ releases, release }) => {
      releases.push({ ...release, id: 123 })
    },
    ({ git }) => {
      git.isAncestor = async ({ ancestor }) => ancestor !== fixSha
    },
  ])
    await assert.rejects(
      discoverScheduledCandidate(failedDraftFixture(change)),
      undefined,
      String(change),
    )
})

test("a throttled release record retains the diagnostic code and blocks discovery", async () => {
  const repository = repositoryFixture([
    commit(BASE_SHA, "0.8.20", { marker: true }),
    commit(SHA_21, "0.8.21", { parent: BASE_SHA, marker: true }),
  ])
  const github = githubFixture({
    tags: [tagRef("0.8.21", SHA_21)],
    releases: [managedRelease(21, "0.8.21", SHA_21)],
  })
  await assert.rejects(
    discoverScheduledCandidate({
      terminalRecordRef: RECORD_REF,
      inventory: repository.inventory,
      git: repository.git,
      github: {
        ...github,
        async downloadReleaseAsset() {
          return { status: "AMBIGUOUS", code: "RATE_LIMITED", httpStatus: 403 }
        },
      },
      marker: ACTIVE_MARKER,
    }),
    { code: "RATE_LIMITED" },
  )
})
