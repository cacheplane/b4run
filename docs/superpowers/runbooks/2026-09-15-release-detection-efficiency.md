# Release detection efficiency

Follow-up to [issue #668](https://github.com/cacheplane/b4run/issues/668).

## Problem and boundary

Main merges queue release-controller invocations; they do not cancel the active
publisher. The two failed 0.8.32 publisher attempts exhausted their overall
25-minute budget. Reducing detection overhead does not itself remove that limit
or npm propagation delays.

Three blocked detection runs consumed 18m39s in the 0.8.32 recovery sequence.
Two reported incomplete publisher job history. A queued first-attempt recovery
can legitimately have zero jobs, as confirmed by a live GitHub API response and
a local reproduction. The third run encountered a GitHub asset-download HTTP
500 that was later reported as a verifiable-base mismatch.

## Intended behavior

Ordinary non-version main pushes can return before global discovery when an
immutable comparison with their first parent proves release-maintenance inputs
are unchanged. Version changes, explicit dispatches, schedules, and controller
or recovery maintenance retain global candidate arbitration. Missing comparison
evidence falls back to full discovery.

A queued first attempt with a complete empty jobs response is treated as
unstarted only after fresh identity and state verification. Completed, retried,
started, or inconsistent runs still require complete publication history.

Historical release ownership remains discoverable independently of release
names, tags, or bodies. Independent inventory reads use bounded concurrency;
successful inventory results can be reused within one discovery invocation.
Mutation authorization continues to require fresh evidence.

Global discovery verifies two independent managed tags at a time, including
tags below the release floor. For each tag it still reads the exact GitHub
ref, checks the annotated tag object and compares the local commit in that
order. Both checks settle before another pair starts. Failures are reported
in inventory order.

For an exact commit the production Git reader loads workspace manifests with
`git cat-file --batch` in groups of up to 32. The workspace patterns still
select the same paths. Each batch must fit the Git output limit (16 MiB by
default) and contain one complete UTF-8 blob per requested path in order.
Malformed, missing or extra records fail the inventory. Named refs and custom
readers without batch support retain single-file reads.

Release-asset downloads can retry a bounded number of settled transient server
errors inside the original deadline and cumulative byte budget. Unsettled
transport errors and invalid successful content remain failures. Signed-download
requests do not receive GitHub credentials.

For an immutable published release, the observer checks all 45 base asset
digests against the authenticated inventory before reading the public record
and manifest together. It then reads up to four assets at a time when their
combined declared size fits within 4 MiB. Larger groups fall back to pairs.
It waits for the entire group and verifies each size and digest in marker
order before starting the next group. A failed read blocks verification
without switching sources. Draft assets continue to use serial authenticated
reads for this verification.

For published immutable releases with smoke receipts bound to the marker,
the production observer checks the complete receipt inventory first. It
downloads the authenticated receipts in pairs and verifies them in inventory
order before starting another pair. Any mismatch still blocks verification.
Drafts, unbound observations and direct receipt readers stay serial. The
workflow attempt and executor authorization checks remain separate and fresh.

## Test runner and analytics edits

When exact discovery finds no candidate or conflict on a main push, the
controller compares maintenance inputs against the first parent. Only the
following files under `scripts/` can change content without triggering a scan.

- `scripts/test.mjs`, `scripts/test.test.mjs` and `scripts/test-protocol-postgres.mjs`
- `scripts/posthog/contract.ts` and `scripts/posthog/contract.test.ts`
- `scripts/posthog/insights/copy-code-by-surface.json` and
  `scripts/posthog/insights/install-command-copied-by-surface.json`

Both trees must show mode `100644`. Additions, deletions, renames, mode changes,
other maintenance changes and inconclusive comparisons still trigger discovery.
The workflow contract checks every exception against the release graph.
Remove a path from `NON_RELEASE_CONTENT_PATHS` before using it in a release.
Scheduled scans and explicit release requests still reconcile globally.

The Postgres runner edit in [#1245](https://github.com/cacheplane/b4run/pull/1245)
and analytics edits in [#1248](https://github.com/cacheplane/b4run/pull/1248)
qualify. The added analytics files in [#1247](https://github.com/cacheplane/b4run/pull/1247)
still trigger a scan.

## Published package verification

The push for [#1193](https://github.com/cacheplane/b4run/pull/1193) changed
`scripts/test.mjs` and `scripts/test.test.mjs`. The earlier blanket rule
for `scripts/` routed it through global discovery. During that scan the
controller could not establish npm proof for
three packages in v0.15.11. Without a complete set it could not reproduce the
published receipt. The [second attempt](https://github.com/cacheplane/b4run/actions/runs/51878981857/attempts/2)
found no candidate. The first report did not identify the underlying npm error.

For an immutable publication with a sealed manifest, the observer reads npm
version and metadata for up to two packages at a time. After a complete
signature batch verifies, it applies the same 4 MiB group threshold to the
sealed tarball sizes. Each response is bounded by its individual sealed size
and checked against the exact bytes and digests. Each group settles before
the next starts. Results and diagnostics follow
inventory order. No reads or proofs are shared between releases.

During a required scan, a complete immutable publication uses one fresh
`npm audit signatures` command for the sealed package set. Each package still
needs its exact signature, provenance, registry metadata and tarball bytes.
Drafts and the v0.15.5 incident retain serial reads. Partial inventories
retain serial tarball verification and individual signature checks.
A settled npm error on the transient allowlist permits one retry after
one second in a fresh consumer within the original runner budget. Malformed,
missing or invalid evidence blocks verification. The controller never combines
partial batches or reuses proofs across observations.

A local read-only comparison used npm 11.17.0 and the v0.15.11 manifest from
the original report. One batch took 13.5 seconds versus 93.7 seconds across
21 individual commands. All 21 proof objects matched. This sample measures
only the npm commands and consumer setup. Registry latency varies.

## Reading discovery timings

In the Release workflow, open the `detect` job and search the **Observe one
production transition** step for `release-discovery-timing`. The CLI writes
one JSON summary to stderr when the command settles, including blocked
observations. A hard cancellation can prevent the summary. The canonical
report and GitHub outputs contain no timing fields.

Compare `totalMs` with the step duration. Each phase records its invocation
count (`calls`), cumulative elapsed milliseconds (`ms`) and slowest invocation
(`maxMs`). Times include child operations. Compare siblings and drill into the
largest one. Adding all phases would count nested work multiple times.

| Phase | What to look for |
| --- | --- |
| `resolution` | Includes `globalScan` when arbitration runs and `selectedRecoveryRouting` when the selected candidate needs a fresh recovery check. A successful no-candidate push without `globalScan` took the shortcut. |
| `globalScan` | Compare `listTagsAndReleases`, `tagResolution`, `managedReleases` and `mainHistory`. Early returns can omit the history walk. |
| `mainHistory` | Compare `historyMarker` with `historyCandidate` for first-parent marker reads and candidate checks including Git inventory. Use counts to compare scans of different depths. |
| `managedReleases` | Compare `recoveryInventory`, `recoveryRouting` and `terminalPublication`. The last includes a fresh observer pass for each eligible immutable publication. |
| `requiredCi` and `selectedCandidate` | Time spent waiting for the selected commit's CI and observing it after resolution. These are separate from global discovery. |
| Observer operations | Compare `githubSnapshot`, `actionsArtifacts`, `releaseEvidence`, `npmMetadata`, `npmBatchAudit`, `npmPackages` and `publisherHistory`. Counts include historical and selected candidate observations in this invocation. |
| `releaseEvidence` | Includes `assetReads`, `attestation`, `smokeReceipts` and `terminalReceipts`. An asset read measures one settled group of up to four downloads. |

The npm timers measure metadata, fresh batch signature verification, and
package verification including tarballs and any individual proofs. The
metadata and package timers each cover an inventory pass. Their elapsed
time includes overlapping requests only once. Compare full scans with
similar counts. A `noop` alone does not identify the work performed.

## Local ordinary-push check

Using the real Git and inventory readers, historical source merge
`a239527d8f52798509e77829d33f40d46880248a` returned `NO_CANDIDATE/noop` in
323 ms with zero remote-reader calls. This commit includes a changeset note and
source/doc edits. Changeset prose does not trigger release maintenance; its
configuration still does. This timing excludes workflow startup and installation.

## Local read-only inventory measurement

The baseline used the production GitHub reader against 483 releases on September
15, 2026: 483 inventory requests, one ownership-receipt download, peak concurrency
one, and 109.319 seconds elapsed. It found one durable recovery identity. The
comparison uses this saved release list, with fresh asset reads in both runs.

| Scan | Inventory requests | Ownership downloads | Peak concurrent reads | Elapsed |
| --- | ---: | ---: | ---: | ---: |
| Before | 483 | 1 | 1 | 109.319 s |
| After | 483 | 1 | 4 | 31.590 s |

Both scans returned the same durable recovery identity. The measured scan saved
77.729 seconds (71.1%) with no releases omitted. Network conditions may vary;
this is one local before/after sample, not a hosted or complete release benchmark.

## Measurement rules

Compare the same release inventory before and after with the production reader,
recording request count, peak concurrency, and elapsed time. This read-only scan
measurement excludes candidate arbitration, npm verification, CI, queueing, and
publication; it is not an end-to-end release speedup claim.

Measure the next ordinary completed release using the same candidate-merge to
public-GitHub-release boundary as the existing performance runbook. Do not count
failed, partial, or incident recoveries as clean release improvements. Publisher
deadline alignment remains separate follow-up work.
