# Blog rewrite, Releases batch: briefs

Agreed by Brian on 2026-12-31, with the decisions below.
Posts: 0.4, 0.8, 0.9–0.12, 0.13, 0.14. Slugs, titles and dates stay.

## Decisions (Brian, 2026-12-31)

1. **Roundups become one idea plus a link list.** Each post carries one idea
   with figures, then a short "Also in this release" list (one line and a docs
   link per item), then the upgrade notes under "What still needs care". The
   0.13 security fix stays in full.
2. **The screenshots stay.** `navlog-brief.webp` (0.12) and
   `navlog-activity.webp` (0.14) keep their place and alt text, beside the new
   figures.
3. **Model ids** in samples are `gpt-5.4-mini`.
4. **Other projects** named today stay as plain facts. The LangChain internals
   in 0.12 shrink to one line in the link list.
5. **First-person lines** already published stay only where true: the
   software-factory line (0.13) and the navlog line (0.14) stay; "four releases
   in four days" stays only if npm's dates agree; "a little embarrassing" goes.
6. **0.4 is checked against the current packages**, not 0.8.28.
7. **`src/auth.ts` leaves 0.14** for a docs link. The 0.8 title stays.

## 0.4: Start with an agent test

- **Idea:** script the model's response and the rest of the application runs
  for real, offline, from the first day.
- **Reader:** someone with a new agent app who has unit-tested functions and
  doesn't know what a test of an agent can assert.
- **Figure 1, stepper, "Which parts of this run were real?"** One recorded
  harness run of a scripted tool call: user message, model request (mock
  answers with a tool call), the tool runs, model request (mock answers with
  text), final message. Each step is marked scripted or real. Opens on the tool
  running for real. Proves: only the model's two responses were replaced.
- **Figure 2, radio, "Would this test notice?"** Three changes, each actually
  run: break the tool, reword the prompt, and a model that would pick another
  tool. Result per case: fails, still passes, can't tell. Proves: the test
  catches application bugs and is blind to model behaviour.
- **Stays out:** evals and live runs (link `/docs/evals`); the harness API tour
  shortens to what the figure doesn't show (link `/docs/testing-agents`).
- **Found:** the listing is the *current* starter (`/hello#agent`, "greets by
  name"). The 0.8.28 starter's test is different (`/hello/[tenant]#agent`).
- **Question:** check this post against the current packages, as a post about
  current behaviour, instead of 0.8.28? Its command is
  `npm create b4-app@latest`, so I recommend yes. The version note stays.

## 0.8: The framework around the agent

- **Idea:** whether a tool is visible, whether a call may run, and where it
  runs are three separate decisions.
- **Reader:** someone whose agent has a tool that must not run unasked, who has
  tried to prevent it in the system prompt.
- **Figure 1, radio, "What happens to this call?"** Four calls through the
  three gates: `lookupOrder` (runs), `deleteAccount` (denied, the model never
  sees it), `issueRefund` (pauses for approval), a refund over a limit
  (constraint rejects it with a reason). Opens on the paused refund. Recorded
  with the harness.
- **Figure 2, side by side, "Approved, and then?"** The same approved shell
  command on the host and in the Docker sandbox: who it runs as, what it can
  write outside the workspace, whether it can reach the network under `deny`.
  Recorded on Docker. Proves: approval decides whether; the sandbox decides
  what it can touch.
- **Stays out, as links:** evals (`/docs/evals`, and the 0.4 post), subagents,
  memory, AG-UI clients, deployment, the edge target (`b4-at-the-edge`),
  per-thread sandboxes (the 0.13 post).
- **Found wrong:** the note says the current package names arrived in 0.8.27;
  npm shows 0.8.28. `b4-at-the-edge` repeats it (fixed in the Concepts batch).
- **Recorded against:** `@b4run/*@0.8.28`, and the post says so.
- **Question:** the title promises the whole framework and the idea is one
  slice of it. Are you happy with that, or is there a broader sentence you'd
  put first?

## 0.9 to 0.12: The answer the user sees

- **Idea:** the final answer is something the server can shape, check and end
  the run on before the user sees it.
- **Reader:** someone whose client renders the reply as UI, and who has had a
  reply fail to parse or show something it shouldn't.
- **Figure 1, radio, "Was the schema applied?"** An agent route (the recorded
  model request carries the schema on the answering turn only) and a workflow
  route (refused with `422` and `B4_E5402`). Opens on the refusal. Proves: the
  schema is applied or the run is refused, never ignored.
- **Figure 2, radio, "What does the client receive?"** The `after` hook keeps,
  replaces or rejects the final message. Shows the recorded events, with text
  before a tool call streaming and the final message arriving whole. Opens on
  reject.
- **Figure 3, radio, "The tool succeeds / the tool throws".** A `returnDirect`
  tool at 0.12.0: success ends the run after `TOOL_CALL_RESULT`; a throw goes
  back to the model, which retries. Opens on the throw.
- **Stays out, as a link list:** the `createAgent` move, streamed tool
  arguments, provider text streaming, typegen changes, the smaller starter,
  `middlewareContext`, and per-thread workspace groundwork (the 0.13 post).
- **To check:** the release dates behind "four days", from npm.
- **Recorded against:** `0.12.0`, with a scripted model.

## 0.13: A sandbox per thread

- **Idea:** when each thread is a different job, its image, files and
  permissions belong to the thread, not the app.
- **Reader:** someone running one agent app for many different jobs, who has
  one sandbox configuration and one allow-list for all of them.
- **Figure 1, radio, "Which sandbox does this thread get?"** Threads naming
  `small`, `large` and an unknown target, plus "the resolver changed later".
  Shows the recorded sandbox record. Opens on the changed resolver: the
  existing thread keeps what it was given.
- **Figure 2, before and after, "Who did Always apply to?"** One reviewer
  answers Always in one thread; a second thread makes the same call. Recorded
  at 0.12.0 and 0.13.0.
- **Figure 3, stepper, "Hand over the files, read them back."** Upload a
  source by digest, create the thread naming it, first run verifies it again
  and passes it to the resolver, the creator reads the workspace over HTTP.
  Includes a create naming a digest from another caller, refused.
- **Stays out, as a link list:** `editFile` and ranged reads, recording
  refusals, `responseSchema` in the harness.
- **To check:** the speed figures (143 s to about 1 s; 340 ms to 0.1 ms). They
  come from the changelogs. I'll either reproduce them or cut them.
- **Recorded against:** `0.13.0`, on Docker.

## 0.14: Show your work

- **Idea:** the person in the chat should see what the agent did in plain
  language, and still see it after a reload.
- **Reader:** someone whose chat shows tool names and JSON, and loses the run
  when the page reloads.
- **Figure 1, before and after, "The same calls, without and with `display`."**
  Two recorded airport lookups, drawn from the tool name and arguments, then
  from their labels, merged into one line. Built with `reduceTurns`.
- **Figure 2, stepper, "Reload in the middle of an approval."** A run parks on
  an approval, the page reloads, `GET /threads/:id/events` replays the thread,
  and the same steps and card return. Opens on the restored chat.
- **Stays out:**
  - `src/auth.ts`, principals and `ownedThreads`: a second idea. Link
    `/docs/access-control#authentication` for now.
  - The one-block turn and the CopilotKit slots: `first-class-copilotkit` owns
    them.
  - What a step's status is: the 0.15 post owns it.
  - As a link list: `allowAlways: false`, AG-UI 1.0 media, reasoning,
    subagents, usage and protobuf, the navlog template, `serve()`, read-only
    `AGENTS.md`, pruning.
- **Recorded against:** `0.14.0`, with a scripted model.
- **Question:** `src/auth.ts` is the largest thing this post drops. Do you want
  it kept as a section here, or left for a post of its own later?

## Read side by side

- Scripted model responses: 0.4 owns them; 0.8 links there.
- Approvals appear three times and differ: 0.8 (whether a call runs), 0.13
  (where an Always answer is saved), 0.14 (how the request reads, and that it
  survives a reload).
- Sandboxes: 0.8 shows host against sandbox; 0.13 shows one sandbox per
  thread.
- Live against restored: 0.14 shows the replay; 0.15 shows that the status
  agrees.
