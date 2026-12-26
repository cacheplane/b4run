#!/usr/bin/env bash
# CI only. Share downloads across the four renders in this job, never across runs.
set -euo pipefail
cache="${RUNNER_TEMP:?}/b4-kubeconform"
mkdir -p "$cache"
manifest=$(mktemp "$RUNNER_TEMP/chart.XXXXXX")
trap 'rm -f "$manifest"' EXIT
helm template test "$@" > "$manifest"

# kubeconform v0.8.0 already tries each GET three times. Allow one more pass
# over the same bytes only for that exact failure, with no other diagnostics.
expected=0
for attempt in 1 2; do
  status=0
  report=$(kubeconform -strict -summary -ignore-missing-schemas \
    -cache "$cache" -output json < "$manifest" 2>&1) || status=$?
  printf '%s\n' "$report"
  if [[ $status == 0 ]]; then
    # A retry must actually validate every resource. A new 404 could otherwise
    # turn a failed GET into a success under -ignore-missing-schemas.
    jq -es --argjson expected "$expected" '
      length == 1 and .[0].resources == [] and (.[0].summary |
        (.valid | type == "number" and . > 0) and .invalid == 0 and .errors == 0 and
        (.skipped | type == "number" and . >= 0) and
        ($expected == 0 or (.valid == $expected and .skipped == 0)))
    ' <<< "$report" > /dev/null || exit 1
    exit 0
  fi
  if [[ $attempt == 2 || $status != 1 ]]; then exit "$status"; fi

  expected=$(jq -es '
    def exhausted:
      (.msg | split(" ")[4] | rtrimstr(":")) as $url |
      .status == "statusError" and
      ($url | startswith("https://raw.githubusercontent.com/yannh/kubernetes-json-schema/master/master-standalone-strict/")) and
      .msg == "failed downloading schema at \($url): Get \"\($url)\": GET \($url) giving up after 3 attempt(s)";
    select(length == 1) | .[0] |
    select((.summary.valid | type == "number" and . >= 0) and (.resources | type == "array") and
      .summary.invalid == 0 and .summary.skipped == 0 and .summary.errors > 0 and
      .summary.errors == (.resources | length) and all(.resources[]; exhausted)) |
    .summary.valid + .summary.errors
  ' <<< "$report") || exit "$status"
  echo 'Schema downloads exhausted. Retrying once with the same render and cached schemas.' >&2
  sleep 3
done
