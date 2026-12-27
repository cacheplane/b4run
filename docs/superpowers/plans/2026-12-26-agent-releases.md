# LangSmith deployment qualification implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deploy a standalone B4.run starter from a Mac to a private LangSmith workspace and verify the exact revision with a real invocation.

**Architecture:** B4.run owns inert capture, the LangSmith package and offline acceptance tests. The Mac coordinator owns submission credentials, confirmation and recovery. A real provider receipt plus authenticated runtime evidence qualifies the profile.

**Tech Stack:** Node 24+, TypeScript, pnpm, Vitest, clean Linux packaging tests and a pinned LangSmith deployment client.

---

**G0 in progress.** Read the [strategy](../specs/2026-12-26-agent-releases-design.md)
and [product gates](../../next-iterations-roadmap.md). The companion work order
is `b4app/docs/superpowers/plans/2026-12-26-cloud-agents.md`. The
`b4 pack` examples use the local prototype. This plan authorizes no provider login, transfer,
spend, release, infrastructure change or deployment.

The [local rehearsal](../../../test/agent-releases/README.md) covers the
F0 vectors, F1 capture, F2 fixture generation and scripted model calls,
and F3 local package inspection. The tests use a shared npm lock and
standalone scripts in `test/agent-releases/` so the installed graph runs
outside the monorepo. The local recipe and report are a subset of the
planned release evidence. Checkboxes covering additional work, including
Linux reconstruction and provider qualification, remain open.

## Assign work

| Sequence | Owner and dependency | Handoff |
| --- | --- | --- |
| First | F0 with app A0, then F1 and F2 in separate branches | Versioned vectors, behavior fixtures and refusals. |
| Package | F3 after F1 and F2. A1 can develop against frozen fixtures. | Closed stage and machine-readable compatibility report, verified on Linux. |
| Deploy | F4 together with A1 | One approved LangSmith deployment, real response, denials, assistant mapping and measured cost. |
| Decide | F5 and an independent reviewer | Cleanup and a qualified profile or precise LangSmith blocker. Estimate G1 from the trial. |

### Parallel work and join points

Use the same pinned fixtures for parallel consumers. Each row can start
once its inputs are ready. The owner of a shared file integrates changes
from the other workers. Prototype work can use fixtures before a gate
passes. Each release still requires the previous gate's evidence.

| Ready when | Independent assignments | Join and sole integration owner |
| --- | --- | --- |
| Baselines pinned | F0 framework test baseline and A0 app baseline, shared schema review, provider preflight, cost and cleanup checklist | F0 freezes the two JSON vectors. A0 pins the bytes. |
| Vectors frozen | F1 tree encoder and capture, F2 starter and Release Notes behavior, F3 entry allocator and policy, A0 Swift decoding, A1 transport fixtures, A2 local SQL and archive tests, A3 inert discovery and secret references | F3 owns the CLI registry, output stage and changeset. A0 owns protocol values. A2 owns migration numbers. |
| Local reports available | Linux reconstruction, independent stage verification in Swift, malformed input and credential tests, CLI documentation and Mac review layout | F3 owns stage validation. A3 approves only the exact reviewed bytes. |
| Review passes and provider authorized | One F4/A1 trial only. A4 can implement recovery against fixtures while F5 independently checks evidence and cleanup. | A1 alone submits. F5 records qualification or blocker. A4 owns coordinator wiring and command admission. |
| A4 commands stable | A5 Mac UI, A5 CLI, crash and account-switch tests, packaging and signing preparation | A6 joins the two clients and requires F5 qualification for acceptance. |
| G1 passes | A7 summary schema, then Hub storage and authorization, coordinator publisher, iOS projection and freshness tests against one fixture | A7 verifies revocation, filtering and offline catch-up on a paired phone. |
| G2 passes | A8 blob storage, writer fencing, Mac journal, restore UI and fault simulation | A8 demonstrates a clean restore and stale writer rejection. |
| G3 passes | A9 debounce and coalescing, preview-only bindings, isolation and quota checks, preview status UI | A9 proves publishing is unaffected by a failed preview. |
| G4 passes | A10 update and rollback, cleanup and cost audit, distribution and pilot usability testing | A10 reviews evidence before expanding access. |

The shortest path to a real deployment is F0/A0 → F1 and F2 → F3
with A1 → one F4 → F5. The Mac release adds A2 and A3 → A4 → both
A5 clients → A6. Hub, backup and preview work never gates the first
deployment. Independent execution while the Mac sleeps and AWS runners
remain separate future designs.

One worktree per independently submitted change.
Run commands at the respective repository root. Write a failing test first,
record the failure reason, implement, rerun that test and its neighbors,
then commit the scoped change with evidence. Keep generated fixtures and their
consumers in lockstep. Avoid parallel edits to the CLI registry or CI workflow.

## F0 · Freeze the inputs

- [x] Record `git rev-parse HEAD`, `node --version`, `pnpm --version` and the
  package set in new `test/agent-releases/README.md`. Start at B4.run
  `3dfad5d0c` (CLI source 0.15.17) and app `f8c07ce2` (published fixture
  0.15.16, Node 24.20.0). Keep a separate exact lock for each trial. Do not
  treat the source version as registry evidence or overwrite the app baseline.
- [ ] Run `pnpm install --frozen-lockfile`, `pnpm build`, then the focused
  baseline below. Resolve regressions before changing the emitter.
- [ ] Make `test/agent-releases/tree-v1.json` and `test/agent-releases/qualification-v1.json`
  the shared vector and report examples. Include valid and denied cases, stable
  error codes and format versions. Pin their SHA-256 and commit in the app's
  fixture manifest. Consumers compare bytes offline. Advance both pins together
  for an intentional schema change.

```sh
pnpm --filter @b4run/cli test build-targets deployment-config langsmith-auth protocol-conformance protocol-receipts protocol-permissions.test.ts --maxWorkers=2
```

## F1 · Encode and verify the project tree

- [x] Create `packages/cli/test/project-tree.test.ts` against new
  `packages/cli/src/lib/pack/project-tree.ts`. Start with the [two-file vector](../specs/2026-12-26-agent-releases-design.md#1-the-project-tree).
  The encoder is pure. Feed it unsorted records and reject invalid fields
  before hashing. The public report carries no absolute paths. A minimal oracle:

```ts
import { createHash } from "node:crypto"
import { expect, it } from "vitest"
import { treeDigest } from "../src/lib/pack/project-tree.ts"

it("uses path bytes, file digest, size and executable bit", () => {
  const file = (path: string, bytes: string, executable: boolean) => ({
    path, sha256: createHash("sha256").update(bytes).digest("hex"),
    size: Buffer.byteLength(bytes), executable,
  })
  const route = file("src/app/(docs)/[topic]/index.ts", "export {}\n", true)
  const pkg = file("package.json", "{}\n", false)
  const expected = "8fd4cf73b0ba12e68bcffd745327f4cf8c4bbdcf36e386b1daef4e0192b16ca7"
  expect(treeDigest([route, pkg])).toBe(expected)
  expect(treeDigest([pkg, route])).toBe(expected)
  expect(treeDigest([pkg, { ...route, executable: false }])).not.toBe(expected)
})
```

- [ ] Add `packages/cli/test/project-capture.test.ts` and
  `packages/cli/src/lib/pack/project-capture.ts`. Exercise brackets, route groups,
  case collisions at parent prefixes, file/ancestor clashes, absolute paths,
  normalization ambiguity, links swapped mid-read, excessive size and a lock
  pointing outside the root. Plant a sentinel config that throws on import.
  Require no evaluation, network calls, secret bytes in staging or partial success.
- [ ] Base the negative corpus on `packages/workspace/test/source-capture.test.ts`
  and `source-bundle.test.ts`. Keep project capture separate. Use rooted
  no-follow reads and private staging with before/after identity and inventory
  checks. If the platform cannot guarantee containment, reject the capture.
  Refuse unsupported inputs with a path and remedy, never a file excerpt.
- [ ] Run `pnpm --filter @b4run/cli test project-tree project-capture --maxWorkers=2`
  and `pnpm --filter @b4run/workspace test source-bundle source-capture --maxWorkers=2`.
  Expect identical positive digests on Linux and macOS and the existing
  workspace format unchanged. Commit vectors with the encoder.

## F2 · Make the target prove behavior

- [ ] Create `packages/cli/test/agent-release-fixtures.test.ts` and
  `packages/cli/test/fixtures/agent-release.ts`. Materialize the basic starter
  from `packages/devkit/templates/app-basic` into a disposable standalone app.
  Use one locked npm graph and `gpt-5.4-mini`. Include a run-specific build
  marker and the real route key `/hello#agent`. Test discovery separately
  from execution. Verify the existing greeting tool with a synthetic name.
- [ ] Give the fixture `src/auth.ts` and `src/thread-access.ts` using
  validated test principals and `ownedThreads()`. Verify owner, unrelated
  principal and anonymous behavior against the expected access matrix.
  Preserve the app's existing `fixture_guarded` denial. Projects requiring
  approvals or grant minting stay unsupported until separately qualified.
- [ ] Supply a second runnable Release Notes fixture at `/release-notes#agent`
  for G1. Verify discovery uses the reviewed key instead of `/hello#agent`. Read a fixed
  changelog with a deterministic read-only tool and return draft text.
  Assert the tool input, observed call and build marker without requiring
  an exact model sentence. No write, approval or phone integration required.
- [ ] Add a negative using `examples/navlog/server/b4.config.ts` and its access
  policy. Require a specific LangSmith refusal even when dependency closure
  is tested separately. Also reject credentials in input, custom policy dropped
  during generation and a Mac-dependent tool. Run
  `pnpm --filter @b4run/cli test agent-release-fixtures --maxWorkers=2` against
  a scripted provider with no external calls. Commit the fixtures.

## F3 · Produce one inspectable package

- [x] First add `packages/cli/test/pack.test.ts`. A missing command fails.
  Test the proposed `b4 pack --target langsmith --output <new-directory> --json`
  on an already frozen, trusted input, refusing existing or nested outputs.
  Add `packages/cli/src/commands/pack.ts` and register in
  `packages/cli/src/index.ts`. No submission, watching or secret loading.
- [ ] Add `packages/cli/src/lib/pack/stage.ts` and `qualification.ts`.
  Reuse discovery and target materialization from `src/commands/build.ts`
  inside the isolated job only. Validate the selected target against config.
  Before any emit, reject slug collisions `/a/b` vs `/a-b`, `/` vs
  `/index`, brackets and reserved `/auth`. Use the same name allocator for
  preflight and emit in `packages/cli/src/lib/build/targets/langsmith.ts`.
  Preserve filenames for unambiguous existing outputs. Verify every relative
  entry, named export, runtime dependency including the auth SDK and route map.
- [ ] Construct a clean stage with an allowlisted root `langgraph.json`,
  generated entries, auth, source, assets, package and lock. No inherited
  ignores, `env`, inline bindings, config hooks, custom Dockerfile or extra
  files. Compare the actual outgoing archive to the independently enumerated
  stage. Reject missing and extra paths, links and changed bytes. Emit a
  report outside the archive and return nonzero on any required refusal.
- [ ] For each isolated fixture run locked `npm ci --ignore-scripts`, typecheck,
  offline tests, installed `b4 check`, `b4 build --clean` and `b4 verify --json`.
  Run ordinary build checks on a disposable copy so their artifacts never
  enter the frozen input. The starter's npm build is TypeScript compilation.
  Parse warning fields from `packages/cli/src/commands/verify.ts`. Missing
  packages block. Resolve required binding names independently in the target.
- [ ] Reconstruct on clean Linux with only staged files and approved dependency
  access. Prove each import and fixture invocation and compare the report
  to F0. Rerun `pnpm --filter @b4run/cli test pack.test.ts build-targets deployment-config langsmith-auth --maxWorkers=2`.
  Require existing local defaults and negative fixtures to pass. Commit the
  command with a patch changeset, scoped docs and tests.

## F4 · Deploy and verify the starter on LangSmith

- [x] Build an offline transcript driver at `test/agent-releases/trial.ts` with
  `test/agent-releases/trial.test.ts`. Create `test/agent-releases/vitest.config.ts`
  following `test/agent-protocol/vitest.config.ts` with a distinct project
  name. Register it in `vitest.workspace.ts` and add `./agent-releases/**/*.ts`
  to `test/tsconfig.json`. Run `pnpm test test/agent-releases/trial.test.ts --maxWorkers=2`.
  Verify the new tests were collected. The [synthetic transcript](../../../test/agent-releases/trial-v1.json)
  follows the Mac adapter's observation and read states. App A1 owns the trusted live runner.
  Never pass deployment credentials to a test project.
- [ ] Import the synthetic transcript in the Mac suite. Test the Mac adapter against scripted traces for successful deployment,
  failed build, missing assistant, mismatched marker, expired authorization,
  duplicate receipt, unrelated newer revision, lost submit response and
  restart during verification. A timeout cannot create a second resource.
- [ ] Before live submission record workspace authorization, region, allowed
  data, endpoint visibility, tool version, maximum cost and cleanup owner.
  Use synthetic data. If blocked, leave live verification open. Compare the
  actual archive to the stage and establish that the pinned deployment tool
  will neither read ambient configuration nor execute the project with a key.
- [ ] In the approved workspace, record inventory and persist a unique attempt.
  Submit a fresh private deployment. Match the exact deployment and serving
  revision by provider receipt or unambiguous correlation. Check effective
  Node version, dependency availability and the expected build marker.
- [x] Separate the B4 key `/hello#agent` from the LangSmith graph key
  `hello` in the v2 package. Keep the original report identity and match
  both versions' config bytes with the companion inspector.
- [ ] Through the Mac client, discover exactly one assistant for the hosted
  key `hello` and record its ID against `/hello#agent`. Create a synthetic
  thread, invoke the agent, inspect tool activity and confirm the response.
  Check anonymous and unrelated-user denials on the deployed API, including
  reading or modifying the owner's thread. Test alternate access paths where
  available. Record rejected capabilities. A successful upload alone fails G0.
- [ ] If the profile fails, identify the narrowest LangSmith fix and repeat
  with a new artifact identity. Leave unsupported projects local. Do not
  introduce a second provider, new execution owner or routing service.

## F5 · Return a decision

- [ ] Reconcile each attempt against provider inventory, retire only resources
  created by the trial and record any outstanding charges or holds. Keep
  sanitized captures of the failure as well as the success. A reviewer must
  independently match the marker, revision, tool observations and access denials.
- [ ] Record `qualified(profile)`, `refused(reason)` or `blocked(prerequisite)`
  in the app's dated verification record and update its compatibility matrix.
  Include runtime and build versions, target type, region, artifact hashes,
  approved capabilities, observed costs, residual obligations and cleanup.
  G1 needs one real passing LangSmith profile.
- [ ] Before merging package changes run `pnpm ci:validate` and
  `node scripts/check-changesets.mjs` with the PR base available. Keep
  browser security, CopilotKit, Vercel and coordinated release gates intact.
  For later site changes, commit content first, run
  `pnpm --dir apps/web seo:lastmod` and commit the generated manifest.
  A G0 report does not publish packages or enable production traffic.
