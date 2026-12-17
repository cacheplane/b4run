# 0.15.9 failed after npm publication

All 21 archives reached npm in [run 49766156335](https://github.com/cacheplane/b4run/actions/runs/49766156335).
Registry signatures and provenance passed. Metadata, runtime targets, scaffold and
storage passed. The [published harness](https://github.com/cacheplane/b4run/actions/runs/49766156335/job/153342976643)
failed strict TypeScript compilation in the SDK. The [scheduled retry](https://github.com/cacheplane/b4run/actions/runs/49865684537/job/153682580833)
reproduced it. The independent audit never ran. Keep this release unpublished
on GitHub. Its npm archives, annotated tag, draft and failure history stay intact.

## One-time decision

Only the original 0.15.9 draft leaves the release queue. Discovery checks the
annotated tag and peeled commit, draft identity and body, release record bytes
and all 45 uploaded asset identities, sizes and digests. The body binds the
manifest, attestations and original npm evidence. A missing or changed draft
blocks the successor. The updated controller refuses direct dispatch for
0.15.9. Never rerun an old publisher or dispatch the old tag workflow.

The original [npm receipt](https://github.com/cacheplane/b4run/actions/runs/49766156335/artifacts/16987681309)
has SHA-256 `be4c8297585fc4215b0f29e9c618b3d565b56cfd235743ac3b62fe6b0a97378d`.
The [failed harness receipt](https://github.com/cacheplane/b4run/actions/runs/49766156335/artifacts/16988300042)
has SHA-256 `4adfd4299497512f6cab70f2c01b8b35893e17872f8f043c830abf6be4517975`.
No smoke exception or audit success is recorded.

## Successor

0.15.10 must descend from [the SDK repair](https://github.com/cacheplane/b4run/pull/1169).
Recheck the bot-generated version PR and exact main CI. Use the existing
controller for tag creation, attestation and npm publication. Require all five
smoke results and the independent audit before GitHub publication. Verify
public tarballs against the new manifest before updating the managed app tests.
Production runtime activation and website promotion remain separate decisions.
