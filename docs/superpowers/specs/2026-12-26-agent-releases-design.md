# From a B4.run folder to a verified LangSmith deployment

**Design proposal · 26 December 2026** · [Product gates](../../next-iterations-roadmap.md) · [Framework work](../plans/2026-12-26-agent-releases.md)

The first release serves a developer who wants to deploy a project from
their Mac into their own LangSmith workspace. The framework baseline is
`3dfad5d0c`, with the same package sources as the brief's `f5497040`.
The app baseline is `b4app@f8c07ce2`. Its implementation plan lives at
`docs/superpowers/plans/2026-12-26-cloud-agents.md`. New commands and
formats below are proposals.

## First boundary to prove

Can a developer point the app at a normal project and receive a defensible
answer to “what did I deploy, where, and did it work?” Start with one
private deployment of the basic starter. Require a real invocation from
the Mac and a negative access test. Record the exact limitations of the
profile. If a mandatory check fails, narrow the supported project set or fix
the LangSmith integration. Never silently remove a required project policy.

The Mac coordinator owns the trusted deployment recipe. B4.run produces a
portable, inspectable package. Keeping the recipe local lets the GUI and
CLI share credentials and recovery without first adding a hosted controller.
A later service for source backup can consume the same tree format.

```mermaid
flowchart LR
  UI[Mac B4 Projects] --> C[Mac coordinator]
  CLI[agent-workspace] --> C
  C -->|trusted snapshot| Pack[B4.run pack]
  Pack -->|sealed stage and report| V[Independent inventory check]
  V --> Review[Review destination and exact input]
  Review -->|owner confirmation| D[Mac LangSmith adapter]
  D -->|submit and observe| L[Private LangSmith deployment]
  L -->|revision and smoke result| D
  D --> J[(Local deployment ledger)]
  C -->|recover or show status| J
  J -.->|G2 optional summary| H[Hub and iOS]
```

The first workflow ends at the local ledger. Inventory reads inert files.
Building a trusted project may execute its code. Keep build and submission
separate, and never give build tools deployment credentials. Keep the existing
app sign-in. No additional Hub service or paired phone is needed.

## Three contracts across repositories

### 1. The project tree

Reuse the limits and defensive cases in
[source validation](../../../packages/workspace/src/source-validation.ts)
and [capture](../../../packages/workspace/src/source-capture.ts). Keep the
existing runtime workspace format intact. It serializes file contents and
its path alphabet excludes route syntax. A project tree describes immutable
blobs. It excludes runtime writes, checkpoints and secrets.

Proposed `b4-project-tree-v1` canonical hash input, encoded as UTF-8 without BOM:

```text
b4-project-tree-v1\n
<path>\t<lowercase sha256 of raw bytes>\t<decimal byte length>\t<0 or 1>\n
```

Interpret the escapes as one byte each. Exactly one header, one record per
file, ascending unsigned path bytes, no leading zeroes except zero, final LF.
Hash the concatenation with SHA-256. Pilot path segments use the existing
portable ASCII rules plus `[]()` for dynamic routes and groups. Reject
unsupported Unicode with a precise diagnostic before transfer. Never
transliterate. Recheck case, duplicate paths, file ancestors and directory
spelling at every prefix. Reject traversal, reserved device names, links,
special files, ambiguous roots and changes during capture. Cap at 10,000
files, 16 MiB per file, 64 MiB total. Empty directories, extended attributes
and ACLs are outside the restore contract.

Reference vector for the encoder only, deliberately too small to be a project:

| Path | Exact bytes in JSON string notation | Executable |
| --- | --- | --- |
| `package.json` | `"{}\n"` | 0 |
| `src/app/(docs)/[topic]/index.ts` | `"export {}\n"` | 1 |

Expected tree digest
`8fd4cf73b0ba12e68bcffd745327f4cf8c4bbdcf36e386b1daef4e0192b16ca7`.
Reversing enumeration preserves it. Flipping either mode changes it. A revision
adds project, parent, head generation, writer epoch and audit time outside
the tree. A writer must prove authorization separately.

### 2. A target package

Freeze one standalone npm project with an exact lock, closed imports, approved
registry, scripts and immutable assets. Allow reviewed source, tests, project
instructions and config. Deny dotenv files, package credentials, local ignores
as stage policy, VCS, dependencies, developer `.b4` state, writable workspaces,
databases, caches, keys and logs. Review inclusion changes and suspicious
content before upload. Local inventory reads inert files. Route discovery,
type generation, tests and config evaluation execute only after trust or in
an isolated task. Always inspect the bytes that the upload tool will send.

| Source constraint | Managed profile response |
| --- | --- |
| [Build](../../../packages/cli/src/commands/build.ts) discovers modules, uses `build.targets` and defaults to Node plus LangSmith. | Select one profile explicitly in a new pack path. Refuse conflicts with the project's declared targets. Preserve ordinary builds. |
| [LangSmith emitter](../../../packages/cli/src/lib/build/targets/langsmith.ts) flattens slugs, merges user config and writes app-root-relative paths into a nested config. [Deployment config](../../../packages/cli/src/lib/build/deployment-config.ts) selects Node 22 and an env file. The CLI requires Node 24+. | Before writes allocate unique names including the auth reservation. Recreate the config at stage root from allowed fields with Node 24, no env, exact graphs and auth. Preserve generated entries at `.b4/build` for their relative imports. Prove effective runtime and installed dependencies on the host. |
| [Auth translation](../../../packages/cli/src/lib/build/targets/langsmith-auth.ts) accepts a subset of policies. [Approval grants](../../../packages/core/src/capabilities/approval-grants.ts) can require a host minter. | Verify a real principal, ownership and full tool permissions. Block unsafe narrowing, omitted middleware, unbound secrets, missing grant support and unknown capabilities. Never relax required grants. |

Identify **source**, **recipe** and **stage** separately. The recipe includes
the lock digest, toolchain, build image, B4 package set, target, policy, binding
versions and evaluation suite. The stage covers actual file paths, modes, sizes
and hashes, including generated entries. Keep the report outside the stage.
It lists the three digests, route map, required bindings by name, capabilities,
limitations and diagnostics. Use `supported | refused | unverified` per
capability. Unknown required capability blocks promotion. A trusted verifier
checks the report against the artifact. Record provider build and serving
revision separately, since a remote rebuild can change the executable.

### 3. A verified deployment receipt

The coordinator persists a client-generated operation ID before submission.
Bind the ID to the account, destination, exact stage, approved costs, capability
report and binding versions. Allow only one unresolved submission per target.
The provider may perform a new build from the stage. Record the local hashes
and observed remote identity separately.

| State | Evidence required | Allowed next action |
| --- | --- | --- |
| Prepared | Verified package and reviewed capability report | Confirm exact inputs or discard locally. |
| Submitting | Durable intent, unique attempt and inventory before the request | Collect the provider receipt. After a lost response reconcile before another submission. |
| Deploying | Correlated workspace, deployment and revision | Observe that revision with bounded backoff. A later unrelated revision cannot satisfy the attempt. |
| Verifying | Matching active revision and served build marker | Resolve exactly one assistant for each reviewed route key. Use `/hello#agent` for G0 only. Run authenticated smoke, denial tests and tool check. |
| Verified | Expected response and marker, allowed and denied access as specified, timestamps and cost observations | Display result and a validated link to LangSmith. Recheck freshness on refresh. |
| Failed or unconfirmed | A definitive failure, or missing/ambiguous evidence respectively | Show a sanitized remedy. Reconcile uncertain effects by ID. Never submit again just because the caller timed out. |

Start with create-only and a private, uniquely named destination. Explicitly
verify the selected workspace, region, deployment type, exposure and spending
limit. Test whether the chosen provider client can upload the inspected archive
without re-reading developer files, applying inherited ignores, running project
code or loading dotenv values. Reject a submission path that cannot prove the
actual payload. Keep provider keys in the Mac's Keychain and runtime bindings
in the provider environment. Confirm access denial on the direct deployed API.

A LangSmith graph export lacks the B4 HTTP server. Do not add the deployment
as a B4 Agent Protocol chat connection or relax the app's peer checks.
A real LangSmith test uses the provider's authenticated discovery and stateful
run interfaces. For v2, resolve the canonical B4 key through the reviewed
config. Strip the leading slash and `#agent`, escape underscores as `_u`,
then escape remaining slashes as `_s`. Reserve `_r` for the root. Query
the provider by that exact hosted key and reject missing or ambiguous
matches. Use the returned assistant identifier. Distinguish readiness,
authorization, invocation and verified response in the report.

## Repeat deployments and boundaries

G1 can deploy a second revision to a fresh private destination after showing
the added cost. Keep the last verified receipt separate from the latest attempt.
A local failure causes no submission. A failed remote probe leaves the actual
provider state unverified until refreshed. G5 must qualify update and recovery
semantics before allowing in-place changes. [LangGraph's compatibility model](https://docs.langchain.com/oss/javascript/langgraph/backward-compatibility)
can apply updated code to existing threads. Make that visible to the owner.
Do not promise pinned history, atomic cutover or reversible tool effects.

Collect exact tool versions, workspace scope, build inputs, observed serving
revision, smoke and denial evidence, measured costs and verified cleanup.
Keep this separate from package publication and the [Agent Protocol candidate
verifier](../../../test/agent-protocol/README.md). The app-side design is
`b4app/docs/superpowers/specs/2026-12-26-cloud-agents-design.md`.

Independent use with the Mac asleep and B4-managed runners on AWS are separate
low-priority future design questions. Neither is a dependency or fallback for
the LangSmith deployment workflow.
