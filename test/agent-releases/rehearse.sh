#!/usr/bin/env bash
# Run after the workspace build. Only public npm downloads need the network.
set -euo pipefail
scratch=$(mktemp -d)
# npm 11 treats a symlinked --prefix (such as /var on macOS) as a linked package.
scratch=$(cd "$scratch" && pwd -P)
trap 'rm -rf "$scratch"' EXIT

clean() {
  env -i PATH="$PATH" HOME="$scratch" "$@"
}

install_fixture() {
  clean npm ci --prefix "$1" --ignore-scripts --no-audit --no-fund --prefer-offline
}

clean node --test test/agent-releases/fixtures.test.mjs
for example in hello release-notes; do
  project="$scratch/$example"
  stage="$scratch/$example-stage"
  report="$scratch/$example.json"
  marker=$(clean node test/agent-releases/create-project.mjs "$project" "$example")
  install_fixture "$project"
  clean npm --prefix "$project" run typecheck
  clean node packages/cli/dist/index.js pack --target langsmith \
    --cwd "$project" --output "$stage" --json > "$report"

  # Rebuild from only the reviewed files. No parent node_modules or project symlink.
  rebuilt="$scratch/$example-rebuilt"
  cp -R "$stage" "$rebuilt"
  install_fixture "$rebuilt"
  clean node --import "$rebuilt/node_modules/tsx/dist/loader.mjs" \
    test/agent-releases/smoke.mjs "$rebuilt" "$marker" "$report" "$example"
done
