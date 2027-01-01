# Blog rewrite, Builds batch: briefs

Drafted 2026-12-31. Brian asked for this batch to go ahead with the
recommended option on every open point; the Decisions below record those picks
for him to overrule.
Posts: `build-a-code-fixing-agent-you-can-read`, `how-we-built-navlog`,
`20-questions-on-ai-engineering`, `first-class-copilotkit`.
Slugs, titles and dates stay.

## Decisions (recommended picks, 2026-12-31)

Carried over from the earlier batches: model ids are `gpt-5.4-mini`; limits go
under "What still needs care"; other projects stay only as a credit or a sourced
fact, rechecked and dated.

1. **All four are posts about current behaviour**, recorded on the current
   packages (0.15.19 when drafted) and replayed by their tests.
2. **First-person lines** stay only where the repository supports the event or
   they are opinions. Supported: the "39 hours" date bug (a comment in
   `examples/navlog/server/test/resolve-departure.test.ts`) and the Hashbrown
   sample (PR #451, by Brian, closed unmerged, with a 668-line
   `ARCHITECTURE.md`). Cut unless evidence turns up: "the last year building",
   "lost an afternoon", "3am", clients and events.
3. **No recording needs Docker.** What a container would show is either recorded
   without one and labelled so, or quoted from a runbook with its date and
   model.
4. **One screenshot stays**: `turn-expanded.webp`, in the CopilotKit post,
   because the reader should see the block in the real app. `turn-answer`,
   `turn-live` and `turn-approval` are replaced by figures and deleted with
   their `POST_IMAGE_SIZES` rows. That post also stops reusing
   `navlog-activity.webp`, which shows the retired weather subagent; the file
   stays for the 0.14 post. The other three posts have no images.
5. **`20-questions` keeps all twenty questions**, as a linked list. Two are
   also shown as figures. Every Python and LangGraph listing goes.
6. **The CopilotKit comparison table goes**, with the "are we first" claim.
   kaboo keeps at most one dated credit. Threadplane shrinks to one link.
7. **The four navlog diagrams go** and `apps/web/app/components/blog/diagrams/`
   is deleted (details below).
8. **`OTHER_POST` leaves `apps/web/e2e/blog-post.spec.ts`.** It names navlog as
   the post with no client figures, and after this batch no such post is left.
   `/blog` and `/docs/getting-started` still cover pages without figure code.
9. **Frontmatter:** all four get `kind: explainer` (or `tutorial` where the
   post walks a build) and a `next` that points at a docs page or a runnable
   example, as the guide asks. The posts to read next are linked from each
   Conclusion: code-fixer to `what-is-a-software-factory`, navlog to
   `first-class-copilotkit`, 20 questions to `how-we-built-navlog`, CopilotKit
   to the 0.15 post.

## build-a-code-fixing-agent-you-can-read: Build a code-fixing agent you can read

- **Idea:** the model proposes a fix, code checks it in a fresh copy, and a
  person approves those exact bytes.
- **Reader:** someone who has let a coding agent edit a repository, run the
  tests, seen green and merged, and then found what the tests didn't cover.
- **Figure 1, radio, "Which fix would you accept?"** Four versions of the
  sample's `src/cli.ts`: unchanged; one that only declares `--dry-run`; one that
  adds `.allowUnknownOption()`; the repository's `reference.patch`. Each shows
  the real result of the visible test and the three independent checks. Recorded
  by running both suites with `node --import tsx --test`, and labelled "run on
  the host, not in the verifier's container". Opens on the `--dry-run`-only fix.
  Proves: the test the model could see isn't enough. Tried while drafting: that
  fix passes the visible test and fails "forwards cap and memory-level cwd" with
  `unknown option '--cap'`. The last two pass all four.
- **Figure 2, radio, "What changed after you reviewed it?"** Nothing; the
  workspace; the candidate; the test file. Recorded by calling the example's own
  `inspectCandidate` and `exportForReview` with an in-memory workspace, as
  `test/candidate-snapshot.test.ts` does. Opens on the edited workspace:
  `Workspace changed since review; prepare and approve a new candidate`. The
  others give `Candidate digest mismatch` and
  `Immutable file changed: test/cli.test.ts` (all three seen while drafting). "Nothing" shows only the
  digest matching: the real export then verifies in Docker, and the figure says
  it stops there. Proves: approval is for bytes, not for a conversation.
- **Quoted evidence:** one line from
  `docs/superpowers/runbooks/2026-09-13-code-fixer-live-evaluations.md`: in the
  final batch (`gpt-5`, three attempts per task) the second task passed the
  visible tests three times and the independent checks once. Too small a sample
  for a rate.
- **Stays out:** the file-by-file tour and the full run section (link the
  example's README and `/docs/blueprints`); sandbox setup (`/docs/sandbox`); how
  approval rules work (the 0.8 post, `/docs/permissions`); scripted evals (the
  0.4 post, `/docs/evals`); tampering during a check (the factory post).
- **Found wrong or stale:**
  - The run section uses `GET /threads/:id/pending_interrupts`,
    `POST /threads/:id/resume` and the old run route. The server now answers these
    with `not_found`. The README has the current calls: `POST /runs/wait` and
    `POST /threads/:id/commands`.
  - `gpt-5-mini`, twice. The blueprint is described as 0.10.0 and the live one
    says 0.11.0.
  - Source links are pinned to `b4084553`. The sandbox image tag is now derived
    from its contents (`src/project/image.ts`).
  - The goals list and the "Updated September 2026" note break the guide.
- **What still needs care:** both suites run in the same verifier container, so
  a process left by the first can outlive it. The factory fixed this and the
  example hasn't. Link the factory post.
- **Depends on it:** `opengraph-image.test.ts`, `apps/web/app/sitemap.test.ts`,
  links from the 0.4 and factory posts.

## how-we-built-navlog: How we built navlog, a flight-planning agent

- **Idea:** let the model choose what to look up, let code compute every number,
  and let a person approve the filing.
- **Reader:** someone whose agent gives a good answer with one wrong number in
  it, and who has tried to fix that in the prompt.
- **Figure 1, stepper, "Who decided this?"** One scripted plan through the real
  tools: look up the airports, ask the performance subagent, `computeNavlog`,
  the written brief, `fileFlightPlan` waiting, then approved. Each step shows
  its recorded input and output and is marked model, code or person. Recorded
  with the harness and the eval's `planFixtures`, with `B4_AWC_BASE_URL`
  pointing at a loopback weather stub like `docs/brand/demo/awc-stub.mjs`. The
  filing is a second turn, answered through the harness. Opens on
  `computeNavlog`: the model sent a route, and code returned the fuel. Proves:
  the three kinds of decision sit in different places.
- **Figure 2, radio, "What if the model says GO?"** The same scripted GO against
  three recorded forecasts whose floors are GO, CAUTION and NO-GO. Each forecast
  comes from the real `computeNavlog` and its `verdictFloor`; the call shown
  comes from the web app's `effectiveVerdict` and `raiseNote`. Opens on NO-GO,
  with the app's "Raised from GO" note. A fourth option, the model says NO-GO
  and the floor is GO, keeps NO-GO. Proves: code can make the call more careful
  and never less.
- **Diagrams:** all four are out of date.
  - `NavlogRunDiagram` becomes figure 1.
  - `NavlogViewsDiagram` is dropped. One sentence replaces it.
  - `NavlogStackDiagram` and `NavlogFilesDiagram` are dropped. A short file tree
    in a code block replaces them.
  - Delete the folder, including `diagrams.module.css` and `diagrams.test.tsx`.
    In the same commit, update the exemption in
    `apps/web/app/styles/design-system.test.ts`, the diagram scroll region in
    `apps/web/e2e/layout.spec.ts`, and the line in the blog `AGENTS.md`.
- **Stays out:** building the app step by step (`/docs/recipes/flight-planner`,
  `/docs/recipes/flight-planner-web-ui`); the structured answer (the 0.12 post);
  the activity block (the CopilotKit post); step labels and reload (0.14); step
  status (0.15); memory review (`/docs/memory/long-term`); deployment
  (`/docs/deployment/node`).
- **Found wrong or stale:**
  - The weather subagent was retired on 2026-10-15 (#1035). "Two subagents", the
    weather brief, `latestWeatherBriefText` and `task() × 2` are all gone. Only
    `performance` is left.
  - `computeNavlog` is shown as three pure lines that take winds. It now fetches
    winds, METARs, TAFs and advisories itself and returns a `forecast` with the
    floor. "No model and no network" is true of `src/lib/navlog.ts`, not of the
    tool.
  - The server now computes the verdict floor; the post has the web app doing
    it.
  - `gpt-5-mini` four times in the post and twice in the diagrams.
  - The `getMetar`, `resolveDeparture` and CopilotKit route listings no longer
    match. Offloading now also uses `noOffloadTools`. The file tree omits
    `auth.ts` and `thread-access.ts`.
  - "The evals run without network": the model is scripted, but the weather is
    fetched live unless it is stubbed.
- **What still needs care:** it is a demo, not a flight planning source;
  `fileFlightPlan` writes a file and transmits nothing; the model still writes
  the prose, so a number in a sentence can differ from the sheet.
- **Depends on it:** `opengraph-image.test.ts`, `blog-post.spec.ts`
  (`OTHER_POST`), `layout.spec.ts`, links from the 0.12, 0.14, 0.15 and
  20-questions posts.

## 20-questions-on-ai-engineering: 20 questions on AI Engineering in 2026 and forward

- **Idea:** the engineering around the model, not the choice of model, decides
  whether an agent is ready for real users.
- **Reader:** someone with a working demo who is comparing models to fix
  problems a model change won't fix.
- **Shape:** open on figure 1. Then two questions answered by showing them,
  then all twenty as a list in the post's five groups: the question, a one-line
  answer, and a link to the post or docs page that owns it. The list is the
  reference part, and the title's promise.
- **Figure 1, radio, "You switch to a bigger model. What changes?"** The same
  app and scripted turn with `gpt-5.4-mini` and with a larger gpt-5-family id.
  Shows the recorded model requests and what differs. Opens on the larger model.
  Expected: only the `model` field. Proves: the tools, limits and approvals come
  from the app. It says nothing about answer quality, and the caption says so.
- **Figure 2, before and after, "What happens when a tool returns too much?"**
  (question 8). One tool returns a result over the limit, with offloading off
  and on. Shows the size of the next recorded model request and the stub the
  model got. Proves: what fills the context is a setting.
- **Figure 3, radio, "The provider returns a 500. Then what?"** (question 18).
  `retry.maxAttempts` at 1 and at 3 against the local mock, failing once and
  failing every time. Shows the recorded request count and whether the run
  finished. Opens on 1 attempt and a failed run. Proves: recovery is a setting
  too.
- **Owners for the list:** 1 `app-router`; 2 `/docs/routes`; 3 navlog; 4
  `/docs/state`; 5 and 6 eve; 7 `/docs/memory`; 8 `/docs/context-management`; 9
  and 11 the 0.8 and 0.13 posts; 10 `/docs/subagents`; 12 `/docs/access-control`
  and `/docs/thread-access`; 13 the 0.14 post; 14 `/docs/ag-ui`; 15 the 0.12
  post; 16 the 0.4 post; 17 `/docs/evals`; 18 `/docs/retry`; 19
  `/docs/observability`; 20 `/docs/deployment` and the edge post.
- **Cut, plainly:** every Python and LangGraph listing, because our tests can't
  replay them and they turn the post into a comparison; every B4.run listing
  another post or docs page owns; the Threadplane samples; the recap, which the
  list replaces; most of "How I got here". The Hashbrown sample keeps one or two
  sentences. The description promises LangGraph with Python, so it changes too.
- **Found wrong or stale:**
  - `gpt-5-mini` throughout.
  - The weather subagent listing, "runs the weather and performance subagents
    together", and the file tree (all retired).
  - The eval gate is now `gate.all(gate.passRate(1), gate.perScorer())`.
  - Question 4 cites `src/app/hello/[tenant]/state.ts`, which the starter no
    longer has. Question 8's reason for the offload limit is out of date.
- **To check:** that the larger model's request really differs only in `model`
  (reasoning or token fields may differ; show whatever is recorded). Retry waits
  run at real speed, so record once and replay with a small `baseDelay`.
- **Depends on it:** `opengraph-image.test.ts` only. No post links to it.

## first-class-copilotkit: First-class CopilotKit: how B4.run fills the chat slots

- **Idea:** an agent turn is one block, not one row per tool call, and
  CopilotKit's slots let you draw it that way.
- **Reader:** someone who has put an agent behind CopilotKit, seen a stack of
  tool rows, and tried to fix it by styling each row.
- **Figure 1, before and after, "How many rows is one turn?"** One scripted turn
  with several tool calls and a final answer, recorded as AG-UI events and
  messages. Before: the messages, one row each. After: the same messages through
  the package's `mergeTurnMessages`, with the block drawn from its turn view.
  Opens on the rows. Proves: nothing is lost; the calls move into one message.
  The before view is labelled a drawing of the messages, not CopilotKit's own
  screen.
- **Figure 2, radio, "Take one slot away. What comes back?"** All slots on; then
  without `transformMessages`, without the assistant message slot, without the
  reasoning slot, without the tool renderer. Recorded in jsdom with the real
  `@copilotkit/react-core` and the package's slots, over the same turn. Opens
  without `transformMessages`. Proves: each slot has one job, and the block
  needs all of them. If the real chat won't render in jsdom, the figure becomes
  a static list of what each slot does, checked against the source.
- **Screenshot:** `turn-expanded.webp` after figure 1, dated.
- **Angular:** one paragraph. The same view code and the same markup; the test
  for that is `packages/ag-ui/test/fixtures/activity-contract.snap.json`.
- **Stays out:** the approval card, its wording and reload (the 0.14 post); step
  status (0.15); the structured brief (0.12); sign-in and identity
  (`/docs/access-control`); setup (`/docs/ag-ui`); navlog itself (navlog post).
- **Found wrong or stale:**
  - "Every one of those rows was a full assistant message, toolbar and all"
    isn't in the recorded evidence. The spike (2026-10-04, react-core 1.76.0, in
    `docs/superpowers/plans/2026-10-03-b4-activity-protocol-and-view-core.md`)
    hid the toolbar itself. Record it or cut it.
  - The 19 rows came from the research example, which navlog replaced. Quote the
    number with its date, or use figure 1's own count.
  - The screenshots come from different runs (18 and 21 steps), and
    `navlog-activity.webp` shows two subagents.
  - "Only framework", "July 2026" and the table's rows were true on a day, and
    the other projects have moved. kaboo is at 0.15.1.
- **To check:** the repository pins react-core 1.77.1 and Angular 0.5.3; npm has
  1.93.2 and 0.7.0. Date every sentence about what CopilotKit can't do and name
  the version. Angular 0.7.0's main type file still has no `transformMessages`;
  the rest wasn't checked.
- **Depends on it:** `opengraph-image.test.ts`, `layout.spec.ts` (uses this post
  as its table page; the eve post has one), `PostImage.tsx`, links from the 0.14
  post and two in the 0.15 post.

## Read side by side

- **Code-fixer and factory** share the independent check. Code-fixer owns the
  approval of exact bytes. The factory owns keeping the builder away from the
  check.
- **Code-fixer, 0.8, 0.14 and navlog** all show an approval. 0.8 owns choosing a
  rule, 0.14 owns the card and reload, and code-fixer owns what the yes covers.
  In navlog it is one step, with no explanation of how it works.
- **Navlog and 0.15** both cover the move of weather into code. 0.15 announces
  it; navlog shows the result. Neither retells the other.
- **Navlog and CopilotKit** use the same app. Navlog owns who decides;
  CopilotKit owns how a turn is drawn, and uses its own small scripted turn.
- **CopilotKit and 0.14** both draw a turn. 0.14 owns labels and restore.
  CopilotKit owns the merge and the slots.
- **20 questions** points at everything and owns only offloading, retries and
  the model switch.
- **Order of work:** navlog first, because 20 questions and CopilotKit link to
  it and `diagrams/` goes with it; then code-fixer, CopilotKit, 20 questions.
