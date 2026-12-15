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
