#!/usr/bin/env bash
# Exercise the job's actual helper with deterministic Helm and kubeconform responses.
set -euo pipefail
RUNNER_TEMP=$(mktemp -d)
export RUNNER_TEMP
trap 'rm -rf "$RUNNER_TEMP"' EXIT

helm() {
  [[ "$*" == 'template test charts/b4-app --set example=true' ]] || exit 90
  echo render >> "$RUNNER_TEMP/renders"
  printf 'manifest\n\n'
  if [[ $scenario == render-error ]]; then exit 2; fi
}

sleep() { echo sleep >> "$RUNNER_TEMP/calls"; }

kubeconform() {
  local cache="$RUNNER_TEMP/b4-kubeconform"
  [[ "$*" == "-strict -summary -ignore-missing-schemas -cache $cache -output json" ]] || exit 91
  [[ -d $cache ]] || exit 92
  cmp - <(printf 'manifest\n\n') || exit 93
  echo validate >> "$RUNNER_TEMP/calls"

  local url='https://raw.githubusercontent.com/yannh/kubernetes-json-schema/master/master-standalone-strict/role-rbac-v1.json'
  local error
  printf -v error '{"status":"statusError","msg":"failed downloading schema at %s: Get \\"%s\\": GET %s giving up after 3 attempt(s)"}' "$url" "$url" "$url"
  if [[ $scenario == success || ( $scenario == recover && -f $cache/hit ) ]]; then
    echo '{"resources":[],"summary":{"valid":12,"invalid":0,"errors":0,"skipped":0}}'
    return 0
  fi
  if [[ $scenario == skip && -f $cache/hit ]]; then
    echo '{"resources":[],"summary":{"valid":10,"invalid":0,"errors":0,"skipped":2}}'
    return 0
  fi
  if [[ $scenario == fewer && -f $cache/hit ]]; then
    echo '{"resources":[],"summary":{"valid":11,"invalid":0,"errors":0,"skipped":0}}'
    return 0
  fi
  touch "$cache/hit"
  case "$scenario" in
    invalid) echo '{"resources":[{"status":"statusInvalid"}],"summary":{"valid":11,"invalid":1,"errors":0,"skipped":0}}' ;;
    malformed) echo 'not JSON' ;;
    bad-summary)
      echo '{"resources":[],"summary":{"valid":"unknown","invalid":0,"errors":0,"skipped":0}}'
      return 0 ;;
    *)
      local second="$error"
      if [[ $scenario == mixed ]]; then second='{"status":"statusError","msg":"error unmarshalling resource"}'; fi
      if [[ $scenario == tls ]]; then second=${error/attempt(s)/attempt(s): x509 error}; fi
      printf '{"resources":[%s,%s],"summary":{"valid":10,"invalid":0,"errors":2,"skipped":0}}\n' "$error" "$second" ;;
  esac
  return 1
}
export -f helm sleep kubeconform

check() {
  export scenario="$1"
  : > "$RUNNER_TEMP/calls"
  : > "$RUNNER_TEMP/renders"
  rm -f "$RUNNER_TEMP/b4-kubeconform/hit"
  local status=0
  bash scripts/validate-chart.sh charts/b4-app --set example=true > "$RUNNER_TEMP/log" 2>&1 || status=$?
  if [[ $status != "$2" || $(cat "$RUNNER_TEMP/renders") != render || $(paste -sd ' ' "$RUNNER_TEMP/calls") != "$3" ]]; then
    echo "Unexpected result for $scenario (exit $status)" >&2
    cat "$RUNNER_TEMP/log" "$RUNNER_TEMP/calls" >&2
    exit 1
  fi
  echo "ok: $scenario"
}

check success 0 'validate'
check render-error 2 ''
check invalid 1 'validate'
check malformed 1 'validate'
check bad-summary 1 'validate'
check tls 1 'validate'
check mixed 1 'validate'
check recover 0 'validate sleep validate'
check persistent 1 'validate sleep validate'
check skip 1 'validate sleep validate'
check fewer 1 'validate sleep validate'
