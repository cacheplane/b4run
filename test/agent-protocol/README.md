# Agent Protocol candidate qualification

Use a clean, reviewed checkout on Node 24. Refresh b4app's `origin/main` before
each comparison. Only committed app files are read. App tests stay in managed CI.
Run from the b4run root with a fresh private output path outside both repositories.

```sh
pnpm build
pnpm pack:check
pnpm verify:typescript-tooling-pack
pnpm verify:agent-protocol collect /private/tmp/b4-candidate "$HOME/repos/b4app"
pnpm verify:agent-protocol check /private/tmp/b4-candidate "$HOME/repos/b4app"
```

Collection reuses the disposable loopback registry. Only unrelated third-party
dependencies may use its upstream. The fixed group is packed in dependency order.
Installation disables lifecycle scripts. The probe then runs the basic greeting
and Navlog configuration tests, exercises native SSE and protobuf framing,
and round-trips a generic Message through the installed SQLite Store.
Keep the original tarballs, project locks and candidate.json together privately.
The registry shuts down after collection. Its lock URLs are evidence for this
run only. Never check in the working directory, npm configuration or credentials.

Collection writes a **partial** record before reporting any client mismatch.
A mismatch exits nonzero. Coordinate a reviewed app update against the exact
packages before retrying. An old published version with a new archive hash
is only a rehearsal. Never select a release version from this output.

For a matching candidate, complete the builds section per
[candidate-schema.json](candidate-schema.json) and the
[release plan](../../docs/superpowers/plans/2026-11-05-agent-protocol-release.md).
Record separate hub, Mac and phone minimum versions. Use the preview ID and bare Vercel HTTPS URL for the exact b4run SHA. Run `check` to obtain
the candidate digest before collecting evidence. It fails until all rows exist.

Each required gate in [qualify.ts](qualify.ts) needs a separate redacted
`<gate>.log`. Capture its first line from the runner as a JSON object containing
the gate, candidate digest, mode, backend, host, profile, scenario, collected,
skipped, passed and status fields. Follow with the actual redacted transcript.
Copy that header into the evidence array with the SHA-256 of the entire log as
`logSha256`. Keep failed or blocked results for review. Only complete passes
with no skips qualify. Reviewers must verify runner provenance and coverage
against the acceptance matrix. Hashes detect drift but cannot authenticate logs.

Re-run `check` with the same directory. Recollect on source, package or lock
changes. New builds or preview identities require new evidence. Regenerate the
schema with `pnpm verify:agent-protocol schema` when its definition changes.
This verifier grants no publication, website promotion or runtime activation.

## Authenticated HTTPS and WSS

Run the opt-in transport check from the b4run root on Node 24. Use a disposable
staging deployment of the matching runtime with a provider-backed chat agent,
durable storage and WebSocket upgrades enabled. The deployment must allow a
short model reply and reject unauthenticated thread reads and upgrades. The
probe creates one new thread, submits one message and leaves the thread for
the deployment's retention policy. Use a fresh test account with no tools.

Supply these variables through a trusted secret runner. Keep the provider
key on the server and the endpoint bearer out of shell history and logs.

| Variable | Value |
| --- | --- |
| `B4APP_LIVE_B4_URL` | HTTPS deployment base, optionally including its path prefix |
| `B4APP_LIVE_B4_AGENT_ID` | Exact catalog ID of the selected agent |
| `B4APP_LIVE_B4_SECRET` | Short-lived runtime bearer without the scheme |

```sh
node packages/cli/test/protocol-remote.ts
```

The check uses normal certificate and hostname verification. It derives WSS
from the same base, refuses redirects and requires 401 or 403 for both missing
and invalid credentials on each transport. It subscribes before submitting
over HTTPS and matches the receipt, thread generation, run and turn. After
the start event it disconnects, waits for HTTPS settlement and restores the
subscription from that event ID on a new socket. It requires ordered replay
of running and completed, then verifies the stored run and assistant reply.
A failure reports only the stage and exits nonzero. Reconcile an interrupted
attempt before repeating it, since the server may have accepted the run.

The [loopback regression](../../packages/cli/test/protocol-remote.test.ts)
uses OpenSSL to issue a temporary certificate, a synthetic agent and the real
runtime listener. It checks the probe itself, including rejection of an
untrusted certificate and detection of missing authentication enforcement.
It needs no provider key. Never submit a loopback result as live remote
evidence. For the separate `remote` and `websocket` rows, verify deployment
identity, package versions and provider execution independently, and run
[b4app's live check](https://github.com/cacheplane/b4app/blob/e14aaaf7705f0d5f13c5368af9aeefcd6f04af10/README.md#agent-protocol-live-check)
against that same target. The transport command cannot authorize activation.

## Focused server checks

After `pnpm build`, run these from the repository root.

```sh
pnpm --filter @b4run/cli test protocol-conformance
node scripts/test-protocol-postgres.mjs
```

The first command uses SQLite. The Docker command repeats the same suite
on PostgreSQL 16 with a PostgreSQL runtime and a PostgreSQL Store. The suite
checks the advertised runtime profile and reads a Store write back through
the PostgreSQL adapter. To run just that file against PostgreSQL, use
`B4_TEST_PGSTORAGE=1 pnpm --filter @b4run/cli test protocol-conformance`.

Both hosts exercise all 27 pinned operations over loopback and validate a
rejection for each of the 24 active operations. The tests use upstream
schemas independently of the server validators.
The two RunStream requests must fail raw validation on exactly the five
response fields in `fixtures/corrections.json` and pass the corrected schema.
Responses retain the original requirements. The Run observer test requests
both JSON and the default SSE extension, checks negotiation and reads the
first JSON frame before releasing a held workflow. The thread WebSocket
check covers the upgrade.

Generate the client profile from the pinned bytes with
`node test/agent-protocol/openapi.mjs > /tmp/b4run-openapi.json`.
It applies the RunStream request correction, describes both successful
observer formats and HTTP 406, and marks the three thread operations
[deprecated upstream](https://github.com/langchain-ai/agent-protocol/pull/114).
The pinned upstream contract stays unchanged.

### Independent client

On each backend, `openapi-client-axios` builds methods from a separate copy
of the upstream document with the Thread stream and command paths removed.
A second listener rejects both Thread stream methods and Thread commands.
The test first verifies three 404 responses, then checks that the client
calls all 24 active operations with no attempt to use the removed paths.
It covers Run streaming, interruption, a follow-up on the same Thread, and
Store reads and writes. Set Axios `paramsSerializer: { indexes: null }` so
namespace arrays use repeated `namespace` parameters per OpenAPI form
serialization. The Axios default adds brackets to the parameter name.

This client builds requests at runtime without validating required body fields.
Generators that enforce them need the RunStream correction above. These tests
cover server interoperability. They do not exercise the signed app's
permission and recovery flows, which still use Thread operations.

### PostgreSQL qualification

The second command requires Docker. It runs ten files with both storage and
admission enabled. GitHub Actions runners with at least three available CPUs
run up to two files at once. Local runs and smaller runners keep one file at
a time to avoid competing for Docker during startup. Each file retains its own
databases and runs its cases in sequence. The command checks the report for
missing files, too few cases and any skipped or failed test. It includes
worker startup, lease and generation races, permission receipt rollback and
reconnection to another replica, worker takeover, quotas, retention and webhook recovery. Neither command produces a signed release
qualification record.


### Compatibility sources

The MIT license in `fixtures/upstream` also covers both upstream diffs in
`fixtures/compatibility`. Each applies to the adjacent unmodified upstream
fixture with `patch -p1` in a scratch copy.

| Target | SHA-256 of resulting file or tarball | Change under test |
| --- | --- | --- |
| [0.1.6 deprecations](https://github.com/langchain-ai/agent-protocol/blob/a74ea425c6380bfc5e46d5d30d25b5cc764ab9c5/openapi.json) | `b99b03a89add12144034537c4a735770e2dd964fb248540c26f0f71c046bfc6b` | Three Thread operations, with no active route changes |
| [0.0.21 JavaScript binding](https://registry.npmjs.org/@langchain/protocol/-/protocol-0.0.21.tgz) | `5b8e4275567586feaa9881a102fcd41e8d2f4afc65ef87a91959028c6786b3ec` | Answered input IDs |
| [0.0.22 CDDL](https://github.com/langchain-ai/agent-protocol/blob/42b61534e08163cad0dc44cedced2863a4933e97/streaming/protocol.cddl) | `ec70583fb88673402d86ed2d9ebb84181daeafcf07bf58c0be2943dcb71796be` | Message finish fields and answered input IDs |

The SDK checks valid and malformed signals against its packaged schemas.
The permission service tests two concurrent subscribers, rollback, exact
receipt retry, replay and the default filtered feed. A B4 permission answer
is signaled after durable acceptance and before dispatch. An invalid or
rolled-back submission never creates an observable continuation. A later
execution failure requires a fresh authoritative Thread read.
