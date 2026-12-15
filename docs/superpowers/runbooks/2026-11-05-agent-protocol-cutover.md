# Agent Protocol cutover

Draft for the [coordinated release](../plans/2026-11-05-agent-protocol-release.md).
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
