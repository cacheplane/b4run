# Agent Protocol cutover

Use the [candidate checker](../../../test/agent-protocol/README.md) to bind all 22 required checks to one release.
No deployment or runtime activation is authorized by this document.

## Website hold

The hold applies to automatic production builds of the whole website, including
unrelated changes. The default is off. It cannot stop a build already running
or prevent manual promotion. Coordinate with other publishers before use.

1. At the authorized release preflight, record the website project, production
   branch, current production deployment ID and commit, previous hold value
   (including absence), and any pending promotions. Confirm the project root is
   `apps/web` and the effective Ignored Build Step runs
   `bash scripts/vercel-ignore-build.sh` as in [vercel.json](../../../apps/web/vercel.json).
   Resolve queued or running deployments before depending on the hold.
2. In that project's environment variables, set `B4_PROTOCOL_RELEASE_HOLD` to
   exactly `1` for **Production** only. Leave Preview unchanged. Use a reviewed
   main commit with no release-facing content to prove the production build
   was skipped. Capture the commit, skip reason and unchanged production ID.
   Confirm that a preview with a website change still builds. Factory branches
   always skip. If either check fails, stop integration and investigate.
3. Record the reviewed preview URL, ID and source SHA. At the authorized
   staging step, follow [Vercel's staged production procedure](https://vercel.com/docs/deployments/promoting-a-deployment)
   for the same SHA with production configuration and **no domain assignment**.
   Record the distinct staged production ID. Check docs, app downloads,
   association and pairing routes on that build. Repeat review if inputs change.
   Keep the hold through package publication, registry verification and matching
   app checks.
4. After explicit approval, confirm the current provider promotion procedure
   and target configuration on release day. Promote only the reviewed staged
   production ID. Verify the production domain serves that ID and repeat the route checks.
   Restore the recorded variable value or remove it if previously absent once
   main is safe to publish. Check the next automatic production build.
5. On failure, keep dependent promotions paused. Record the active ID and
   reconcile with the previous known-good deployment before an approved rollback.
   Preserve redacted evidence of each step. Never include credentials in it.

## Candidate record

Keep release-facing guidance in preview until the production hold is proven.
Record both repository SHAs, the reviewed schema and corpus hashes, all 21
package versions and archive checksums, clean consumer lockfiles, client build
IDs, hub image, schema versions and the minimum client protocol. Verify actual
installed artifacts. A matching version string alone cannot qualify a build.
Separate fixtures from live provider, authenticated remote, packaged Mac and
physical phone evidence. Missing required evidence blocks cutover sign-off.

## Qualify the selected server

- Verify every direct B4 package pin against the selected release archives
  and the app integration lock. Record the Mac marketing version, code
  signature, notarization ticket and download checksum separately. Check the
  stable alias and the versioned ZIP against the cask.
- Before restarting the coordinator, inspect active and archived conversations
  for pending requests. Resolve them with the owner. A restart can expire
  process-bound decisions even if the running task list is empty.
- Use an isolated remote server with durable storage and a temporary bearer.
  Require refusal of missing and invalid credentials over HTTPS and WSS.
  Verify live text, Stop, terminal state and replay. Restart the server and
  compare the thread generation and run IDs. Submit a new turn on the stopped
  thread and verify that the previous tool call was never repeated. Check
  that the partial reply precedes the next user message and the latest
  answer is last. Revoke access and verify resource cleanup.
- Recheck ordering after buffered output and restart. Version 0.15.15 fixed
  two issues found on the 0.15.14 server. Bind fresh evidence to the chosen
  public archives, even if the same scenario passed on a private build.
- For 0.15.16 or later, compare JSON and SSE observers on one settled Run.
  Require matching metadata and completion. Verify an old Thread reader
  keeps the baseline event set while a second reader opts in to 0.0.22.
  Approve a disposable prompt and verify a single answer on replay, a
  fresh authoritative Thread image and no duplicate tool effects.
- Keep the baseline available until supported client builds have passed
  reconnection and replay on every advertised transport. Record a separate
  support decision before removing a deprecated operation. Track refusal
  rates, stale answers, replay gaps, Stop latency, repeated side effects,
  quota errors and notification delivery during rollout. Pause on lost
  history or duplicate effects and reconcile before continuing.
- Qualify the phone separately on the intended Hub and build. Keep pairing,
  relay, permissions, interruption, recovery and notification delivery open
  until observed on a device. Record deferred checks explicitly.

## Project cutover

1. List the live-check project and each explicitly selected deployment. Record
   the owner, replicas, exact old and new pins, runtime and memory locations,
   workspace and sandbox ownership, rollback contact and readiness probe.
   Do not upgrade unrelated attached repositories.
2. Close old admission and drain all replicas. Resolve pending approvals and
   delivery obligations, request cooperative stop where needed, and verify real
   process exit and provider unwind. A disconnected observer or an expired
   lease cannot establish that an external effect stopped. Record uncertainty
   and reconcile effects before repeating any action.
3. Take a consistent SQLite backup with the backup API or a quiesced snapshot
   including the WAL. For Postgres take a consistent snapshot of all affected
   schemas. Quiesce the app database before backup. Verify restoration in
   isolation. Preserve historic data, remembered rules, memory, workspaces,
   source associations, configuration and secret references separately.
4. Use a fresh installation at `.b4/agent-protocol/v1/runtime.sqlite` with
   a single SQLite owner or a distinct Postgres schema or table prefix shared
   by the new replicas. Stop if an unexpected installation already exists.
   Retain the old data for read-only history. Never point old code at new data.
5. After the separate release decision, use the existing controller for the
   fixed group and verify registry bytes and clean installs before promoting
   dependent clients or the website. Stage the compatible hub schema and
   verify old joins and open connections are fenced before raising the floor.
   Wait for matching Mac and phone availability. Check unrelated sync, new
   profiles, fresh Threads, readiness, a complete Run, replay, approvals,
   Stop, native activity and Store review before reopening traffic.
6. On failure close new admission, drain new owners and preserve both sets
   of evidence. Reconcile work, including uncertain effects, before deciding
   on a forward fix or an approved restore of the old stack against its own
   consistent backup. Keep new history separate. Never replace published
   bytes or erase old state during recovery.
