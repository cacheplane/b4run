# Rehearse a local LangSmith package

This is an offline prototype. It exercises the real staged graph with a
scripted model response. It makes no claim about hosted execution. Use
a disposable folder, a clean environment and only these trusted fixtures.

## Run from the B4.run repository root

Use Node 24 with dependencies installed. Set `example=release-notes` to
exercise the second route. The fixture supplies a lock. The two npm installs
need registry access or a populated npm cache. Add `--offline` for a cache-only run.

```sh
set -eu
pnpm build
node --test test/agent-releases/fixtures.test.mjs
example=hello
scratch=$(mktemp -d)
marker=$(node test/agent-releases/create-project.mjs "$scratch/project" "$example")
npm ci --prefix "$scratch/project" --ignore-scripts --no-audit --no-fund
npm --prefix "$scratch/project" run typecheck
node packages/cli/dist/index.js pack --target langsmith \
  --cwd "$scratch/project" --output "$scratch/stage" --json > "$scratch/report.json"
cp -R "$scratch/stage" "$scratch/rebuilt"
npm ci --prefix "$scratch/rebuilt" --ignore-scripts --no-audit --no-fund
env -i PATH="$PATH" HOME="$scratch" node \
  --import "$scratch/rebuilt/node_modules/tsx/dist/loader.mjs" \
  test/agent-releases/smoke.mjs "$scratch/rebuilt" "$marker"
```

The harness loads the emitted auth adapter and graph, exercises the source
auth and thread policy with synthetic identities, asks for a specific tool
call, checks its generated input schema, and looks for the unique marker
and expected result on the second model request. It must print the reviewed
route and explicitly leave hosted status unverified. Remove the disposable
directory after review. Keep the original stage unchanged.

The companion macOS prototype checks the original directory independently
using `agent-workspace deployment inspect --stage "$scratch/stage" --report "$scratch/report.json"`.
Any changed, missing or additional file should fail that comparison. The
report contains hashes, not a signature. Neither check authenticates the
source or authorizes an upload.

## Baseline and shared fixtures

- Framework `3dfad5d0c41c528941f9585c9e6f010ae826dc81` with local CLI
  sources at 0.15.17, Node 24.20.0 and pnpm 10.33.0.
- Companion `f8c07ce26cca3c7128c433a76e247f68084ff67a` uses published
  0.15.16 fixtures. This trial pins the published CLI, SDK and LangChain
  adapter to 0.15.16 and the LangGraph SDK to 1.11.2. `npm-lock-v3.json`
  is the shared registry graph, including TypeScript and Node types.
  Only the root project name changes between
  examples. The staged project runs the installed packages.
- `tree-v1.json` tests the canonical ASCII path order and mode bit.
  `qualification-v1.json` is a synthetic report. Each file contains its own
  relative path, except `langgraph.json` which uses the exact bytes of
  `langgraph-v1.json`. The example recipe hashes the text `fixture-recipe`.
  Compare these three files byte for byte with `b4app/Tests/Fixtures/deployments`.
- A real local recipe hashes the JSON encoding of the profile, Node and
  CLI versions and lockfile digest. A hosted recipe would also need the
  builder, runtime environment, bindings and evaluation versions.

## What still needs evidence

The CLI executes project modules in its own process. Keep their imports
quiet for JSON output. Sanitized CLI errors cannot suppress arbitrary
output from project code. The file filter and credential scan are
best-effort. Check the file list, executable tools, runtime dependencies and
secret references before considering a transfer. A local hash cannot prove
that a provider will build or serve those bytes. A real trial still requires
a workspace, region, credential references, cost cap, review, explicit
confirmation, revision-specific access tests and cleanup. See the
[implementation plan](../../docs/superpowers/plans/2026-12-26-agent-releases.md).
