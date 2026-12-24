#!/bin/sh
# sandbox-k8s-e2e assertions.
#
# Drives the deployed smoke app over the Agent Protocol and proves it engaged
# kubernetesSandbox to spawn a REAL, isolated sandbox Pod — then tore it down.
#
# Run after `helm install b4-app --wait` (the app Pod is Ready). Reaches the
# app via `kubectl port-forward`. Requires: kubectl, curl, jq.
#
#   sh test/k8s-smoke/assert-k8s.sh
#
# What it proves:
#   1. POST /threads            → thread_id
#   2. POST /runs/wait {thread_id:id,agent_id:"/smoke#agent", input:{messages:[…]}}
#      → the returned message history contains a runBash ToolMessage whose
#        REAL stdout (`id -u && hostname`, executed inside the sandbox) is
#        `1000` (hardened non-root uid) on line 1 and a `b4-sbx-*` hostname
#        on line 2. (The aimock final assistant reply is canned — we assert on
#        the TOOL RESULT, which is genuine in-sandbox output.)
#   3. Exactly one `b4-sbx-*` Pod exists in b4-sandboxes, non-root
#      (runAsNonRoot==true, runAsUser!=0), with a per-thread `b4-sbx-net-*`
#      NetworkPolicy.
#   4. Cross-check: the tool-result hostname == the sandbox Pod name (so the
#      command ran in the sandbox Pod, not the app Pod).
#   5. DELETE /threads/{id} → the Pod AND its PVC are gone within 60s.
set -eu

B4_TEST_K8S_CONTEXT="${B4_TEST_K8S_CONTEXT:?assert-k8s.sh requires B4_TEST_K8S_CONTEXT}"
NS_APP=b4-app
NS_SBX=b4-sandboxes
LOCAL_PORT=8000
BASE="http://127.0.0.1:${LOCAL_PORT}"
ROUTE='/smoke#agent'

kubectl_ctx() {
  command kubectl --context "$B4_TEST_K8S_CONTEXT" "$@"
}

fail() {
  echo "ASSERT FAILED: $*" >&2
  echo "----- diagnostics -----" >&2
  kubectl_ctx get pods -A -o wide >&2 2>&1 || true
  kubectl_ctx -n "$NS_SBX" get pods,pvc,networkpolicy -o wide >&2 2>&1 || true
  kubectl_ctx -n "$NS_APP" describe deploy/b4-app >&2 2>&1 || true
  kubectl_ctx -n "$NS_APP" logs deploy/b4-app --tail=120 >&2 2>&1 || true
  exit 1
}

# Extract the runBash tool-result content from a blob whose messages live at
# `.messages` (runs/wait output) or `.values.messages` (GET Thread). Handles the
# LangChain constructor-serialized ToolMessage shape
# ({id:[…,"ToolMessage"], kwargs:{content,name}}) and a plain {type:"tool"} shape.
extract_tool_content() {
  printf '%s' "$1" | jq -r '
    (.messages // .values.messages // [])
    | map(select(
        ( ((.id? // []) | if type=="array" then (.[-1] // "") else . end) == "ToolMessage" )
        or (.role? == "tool")
        or (.type? == "tool")
      ))
    | map(select(((.kwargs.name? // .name?) == "runBash")))
    | (.[0] // {})
    | (.kwargs.content? // .content? // "")
    # runBash returns a JSON envelope {"stdout","stderr","exitCode"}, not raw
    # stdout — unwrap to .stdout (leave plain-string content untouched).
    | . as $content | (try fromjson catch $content)
    | (if type == "object" then (.stdout // "") else . end)
  '
}

# --- port-forward to the app Service ----------------------------------------
kubectl_ctx -n "$NS_APP" port-forward svc/b4-app "${LOCAL_PORT}:8000" >/tmp/b4-app-pf.log 2>&1 &
PF_PID=$!
cleanup() { kill "$PF_PID" 2>/dev/null || true; }
trap cleanup EXIT INT TERM

ready=
i=0
while [ "$i" -lt 60 ]; do
  if curl -fsS "${BASE}/healthz" >/dev/null 2>&1; then ready=1; break; fi
  i=$((i + 1))
  sleep 1
done
[ -n "$ready" ] || fail "app /healthz never became reachable via port-forward (see /tmp/b4-app-pf.log)"
echo "==> app reachable at ${BASE}"

# --- 1. create thread --------------------------------------------------------
THREAD_JSON=$(curl -fsS -X POST "${BASE}/threads" -H 'content-type: application/json' -d '{}') \
  || fail "POST /threads request failed"
TID=$(printf '%s' "$THREAD_JSON" | jq -r '.thread_id // empty')
[ -n "$TID" ] || fail "no thread_id in POST /threads response: $THREAD_JSON"
echo "==> thread_id=$TID"

# --- 2. run (blocks until the graph completes; spawns the sandbox Pod) --------
RUN_JSON=$(curl -fsS --max-time 240 -X POST "${BASE}/runs/wait" \
  -H 'content-type: application/json' \
  -d "{\"thread_id\":\"${TID}\",\"agent_id\":\"${ROUTE}\",\"input\":{\"messages\":[{\"role\":\"user\",\"content\":\"identify the sandbox\"}]}}") \
  || fail "POST /runs/wait request failed"

# Observe the settled Run on the deployed HTTP route. Require the same
# identity over both representations and no replay of earlier deltas.
RID=$(printf '%s' "$RUN_JSON" | jq -er '.run.run_id | select(test("^[a-f0-9-]{36}$"))') \
  || fail "missing run ID in wait response"
OBSERVE="${BASE}/runs/${RID}/stream"
curl -fsS --max-time 30 -H 'Accept: application/json' "$OBSERVE" | \
  jq -e --arg rid "$RID" 'map(.event) == ["metadata","end"] and all(.[]; .data.run.run_id == $rid)' >/dev/null \
  || fail "JSON observer did not match the settled Run"
SSE=$(curl -fsS --max-time 30 -H 'Accept: text/event-stream' "$OBSERVE") \
  || fail "SSE observer request failed"
[ "$(printf '%s\n' "$SSE" | sed -n 's/^event: //p')" = "$(printf 'metadata\nend')" ] \
  || fail "SSE observer returned unexpected frames"
printf '%s\n' "$SSE" | sed -n 's/^data: //p' | \
  jq -se --arg rid "$RID" 'length == 2 and all(.[]; .run.run_id == $rid)' >/dev/null \
  || fail "SSE observer returned a different Run"
echo "==> OK: JSON and SSE observers match the settled Run"

# --- 3. assert on the runBash TOOL RESULT (real in-sandbox stdout) -----------
CONTENT=$(extract_tool_content "$RUN_JSON")
if [ -z "$CONTENT" ] || [ "$CONTENT" = "null" ]; then
  echo "==> runs/wait carried no runBash tool message; falling back to GET Thread" >&2
  STATE_JSON=$(curl -fsS "${BASE}/threads/${TID}") || fail "GET /threads/${TID} failed"
  CONTENT=$(extract_tool_content "$STATE_JSON")
fi
{ [ -n "$CONTENT" ] && [ "$CONTENT" != "null" ]; } || fail "no runBash tool-result content in run output or state"

UID_LINE=$(printf '%s\n' "$CONTENT" | sed -n '1p' | tr -d '\r')
HOST_LINE=$(printf '%s\n' "$CONTENT" | sed -n '2p' | tr -d '\r')
echo "==> tool result: uid='${UID_LINE}' host='${HOST_LINE}'"

[ "$UID_LINE" = "1000" ] || fail "expected non-root uid 1000 on line 1, got '${UID_LINE}' (content: ${CONTENT})"
case "$HOST_LINE" in
  b4-sbx-*) ;;
  *) fail "expected a b4-sbx-* sandbox hostname on line 2, got '${HOST_LINE}'" ;;
esac

# --- 4. sandbox Pod / NetworkPolicy assertions -------------------------------
PODS_JSON=$(kubectl_ctx -n "$NS_SBX" get pods -o json)
SBX_COUNT=$(printf '%s' "$PODS_JSON" | jq '[.items[] | select(.metadata.name | startswith("b4-sbx-"))] | length')
[ "$SBX_COUNT" = "1" ] || fail "expected exactly one b4-sbx-* Pod in ${NS_SBX}, found ${SBX_COUNT}"

SBX_NAME=$(printf '%s' "$PODS_JSON" | jq -r '.items[] | select(.metadata.name | startswith("b4-sbx-")) | .metadata.name')
RUN_AS_NONROOT=$(printf '%s' "$PODS_JSON" | jq -r --arg n "$SBX_NAME" '.items[] | select(.metadata.name==$n) | .spec.securityContext.runAsNonRoot')
RUN_AS_USER=$(printf '%s' "$PODS_JSON" | jq -r --arg n "$SBX_NAME" '.items[] | select(.metadata.name==$n) | .spec.securityContext.runAsUser')
[ "$RUN_AS_NONROOT" = "true" ] || fail "sandbox Pod ${SBX_NAME} runAsNonRoot != true (got '${RUN_AS_NONROOT}')"
{ [ -n "$RUN_AS_USER" ] && [ "$RUN_AS_USER" != "null" ] && [ "$RUN_AS_USER" != "0" ]; } \
  || fail "sandbox Pod ${SBX_NAME} runAsUser is root/empty (got '${RUN_AS_USER}')"

NP_COUNT=$(kubectl_ctx -n "$NS_SBX" get networkpolicy -o json \
  | jq '[.items[] | select(.metadata.name | startswith("b4-sbx-net-"))] | length')
[ "$NP_COUNT" -ge 1 ] || fail "expected a per-thread b4-sbx-net-* NetworkPolicy, found ${NP_COUNT}"

# --- 5. cross-check: command ran IN the sandbox Pod --------------------------
[ "$HOST_LINE" = "$SBX_NAME" ] \
  || fail "tool-result hostname '${HOST_LINE}' != sandbox Pod name '${SBX_NAME}' — command may not have run in the sandbox"
echo "==> OK: runBash ran in sandbox Pod ${SBX_NAME} as uid ${UID_LINE} (non-root, netpol present)"

# --- 6. teardown on DELETE ---------------------------------------------------
curl -fsS -X DELETE "${BASE}/threads/${TID}" -o /dev/null || fail "DELETE /threads/${TID} failed"

gone=
POD_LEFT=1
PVC_LEFT=1
i=0
while [ "$i" -lt 60 ]; do
  POD_LEFT=$(kubectl_ctx -n "$NS_SBX" get pods -o json | jq '[.items[] | select(.metadata.name | startswith("b4-sbx-"))] | length')
  PVC_LEFT=$(kubectl_ctx -n "$NS_SBX" get pvc -o json | jq '[.items[] | select(.metadata.name | startswith("b4-sbx-vol-"))] | length')
  if [ "$POD_LEFT" = "0" ] && [ "$PVC_LEFT" = "0" ]; then gone=1; break; fi
  i=$((i + 1))
  sleep 1
done
[ -n "$gone" ] || fail "sandbox Pod/PVC not torn down within 60s of DELETE (pods=${POD_LEFT} pvc=${PVC_LEFT})"

echo "==> OK: sandbox Pod + PVC torn down after DELETE /threads/${TID}"
echo "sandbox-k8s-e2e assertions PASSED"
