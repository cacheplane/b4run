# Code fixer

A runnable B4 agent that repairs a real historical CLI defect. Read the task,
reproduce the failure, edit source, verify the repair, and approve a local export.
Start with [`src/app/fix/index.ts`](./src/app/fix/index.ts).

## Start the app

Requires Node 24+, pnpm, Git, Docker, and an OpenAI API key. From the repository root:

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm --filter @b4-example/code-fixer-server sandbox:prepare
pnpm --filter @b4-example/code-fixer-server check
pnpm --filter @b4-example/code-fixer-server dev --port 3001
```

Set `OPENAI_API_KEY` in the host environment or the server's local `.env` before
starting. The default model is `gpt-5.4-mini`. The key stays on the host.
`sandbox:prepare` builds the sample's dependencies into a Docker image. The tag
is derived from the `Dockerfile` (which pins `node:24-slim` by digest), the
`.dockerignore` allowlist, and the sample's `package.json` and lockfile. Apps with
the same inputs share one image, and changed inputs get a new tag, so preparing
one checkout never re-points the image another is using. Preparing again reuses an
existing tag. A base image already held locally is never pulled again. Set
`B4_CODE_FIXER_REBUILD=1` to rebuild an existing tag.

In a second terminal, use `curl` and `jq` to create a thread and run the agent.

```sh
base=http://127.0.0.1:3001
THREAD=$(curl -fsS "$base/threads" --json '{}' | jq -er .thread_id)
curl --fail-with-body "$base/runs/wait" --json "$(jq -n --arg id "$THREAD" '{
  thread_id: $id, agent_id: "/fix#agent",
  input: {messages: [{role: "user", content: "Read TASK.md, reproduce and repair the defect, verify the change, and request approval to export the exact candidate."}]}
}')" | jq .
```

## Review and approve

When `run.status` is `interrupted`, inspect the proposed operation. Keep the
permission grant private.

```sh
pending=$(curl -fsS "$base/threads/$THREAD" | jq -ec '.metadata.b4.pending')
printf '%s\n' "$pending" | jq 'map(del(.data.b4.grant))'
```

An `exportForReview` request names one **bundle**: a fix that passed independent
verification. Its `request.step.label` gives the short digest, the changed files, and their
line counts, read from the record `prepareReview` wrote on the host. The model
supplies only the digest that looks the record up. Read that record, not the
agent's summary:

```sh
digest=$(printf '%s\n' "$pending" | jq -er '.[0].data.payload.request.detail.argsPreview | fromjson | .digest')
bundle="examples/code-fixer/server/.b4/code-fixer/verified/$digest.json"
jq -r .diff "$bundle"
jq .verification "$bundle"
```

If the label says the fix has no verification record or is not the latest verified
fix, decline it.

For a single permission prompt, set `decision` to `once` to approve or `deny`
to decline. Respond using the same prompt you inspected. If another request
appears, review it separately.

```sh
decision=once
command=$(printf '%s\n' "$pending" | jq -ec --arg decision "$decision" '
  select(length == 1) | .[0] | select(.data.b4.grant != null) |
  {id: 1, method: "input.respond", params: {
    namespace, interruptId: .data.interruptId,
    response: {decision: $decision, grant: .data.b4.grant}
  }}') &&
  run=$(printf '%s' "$command" | curl -fsS "$base/threads/$THREAD/commands" --json @- |
    jq -er 'select(.type == "success") | .result.runId') &&
  curl -fsS "$base/runs/$run/wait" | jq .
```

After approval, the recorded fix is verified again in a fresh workspace, then written to
`examples/code-fixer/server/.b4/code-fixer/review-outbox/<digest>.json`.
The receipt contains the candidate and diff. Export does not
commit, push, or modify another checkout.

An approval covers one bundle. The export is refused, with a message that says what
differs, if the workspace changed after that bundle was verified, if a later bundle
was verified for the same workspace, or if the digest belongs to another thread or
was never verified. The agent must then run `prepareReview` again and make a new
request. If a later bundle
is verified while a request is waiting, its label no longer matches and B4 refuses
the answer itself, with `Invalid permission continuation`. Every export asks: there
is no "Always" answer.

The records in `examples/code-fixer/server/.b4/code-fixer/verified/` keep the changed
file contents and diffs after the thread is deleted; remove that directory by hand
when you no longer need them.

When finished, delete the thread and its managed workspace:

```sh
curl --fail-with-body -X DELETE http://127.0.0.1:3001/threads/$THREAD
```

For built execution, run `pnpm --filter @b4-example/code-fixer-server build`,
then `PORT=3001 pnpm --filter @b4-example/code-fixer-server start`. The API is the same.

## Read and adapt the code

- `src/app/fix/`: the agent, tools, skill, planning, and eval definition.
- `src/project/`: declares the sample's source and workspace policy.
- `src/review/`: restricts changes, creates the review candidate, verifies
  it, and keeps the verification record (`bundle.ts`) that an approval is bound to.
- `sample/`: the broken project, task, reference repair, and independent checks.
- `scripts/prepare.ts`: the single Docker preparation step. `src/project/image.ts`
  derives the image tag it builds and the app runs.
- `test/`: focused tests and an offline replay of this sample.

B4 owns workspace capture, lifecycle, filesystem access, inspection, and approval.
The app owns which source may change and what proves a repair. The sample's
`manifest.json` lists editable and immutable files. `checks.json` names the
assertions that must pass. Independent checks enter only the verifier workspace.
See [WALKTHROUGH.md](./WALKTHROUGH.md) for the execution path.

To adapt it, replace the sample project, task, source inventory, reference repair,
and check policy; update the Docker dependency location to match its ID. Preserve
independent verification and approval bound to the verification record. Use a distinct Docker scope
for each installation. The example's policy denies network access during execution
and limits commands to 1 CPU, 1024 MB, and 120 seconds.

## Test and evaluate

```sh
pnpm --filter @b4-example/code-fixer-server test
pnpm --filter @b4-example/code-fixer-server test:sandbox
pnpm --filter @b4-example/code-fixer-server eval --live
```

The Docker tests replay the checked-in repair through real tools, independent
verification, and approval/denial. They make no paid model calls. `eval --live`
uses your model key and scores reproduction, post-edit tests, independent checks,
source scope, and approval. `test` covers the approval binding without Docker. Offline `b4 eval` requires recorded fixtures; the
Docker tests cover the replay because candidate identities change each run.

The second historical defect, batch attempts, qualification, recordings, and
publication checks belong to the repository's
[maintainer suite](../../../test/code-fixer/), not this application.

## Install through the blueprint

`b4 add code-fixer` provides the installation instructions for your coding agent.
The published blueprint installs this app from source commit
`f18a394f0a95431d4e0d60563fd177f7c6c5f8c2` with published B4 0.15.19 packages.
Use this checkout's built packages while contributing. Do not combine this source
with published B4 packages older than the blueprint's pin. Maintainers verify a copied app against packed
packages with `pnpm code-fixer:consumer --packed`.
