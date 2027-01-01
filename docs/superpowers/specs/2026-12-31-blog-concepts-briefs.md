# Blog rewrite, Concepts batch: briefs

Agreed by Brian on 2026-12-31, with the decisions below.
Posts: `why-we-built-b4`, `app-router-for-ai-agents`,
`eve-validates-the-shape`, `b4-at-the-edge`, `what-is-a-software-factory`.
Slugs, titles and dates stay.

## Decisions (Brian, 2026-12-31)

Carried over from the Releases batch: model ids are `gpt-5.4-mini`;
first-person lines stay only where true; limits go under "What still needs
care".

1. **All five are posts about current behaviour.** They are checked against
   the current packages, not `0.8.28`. The edge post keeps one line saying
   when the bug happened.
2. **Other projects** stay where they are a credit or a sourced fact, each
   rechecked against its own page, with the date. Express and Angular leave
   `why-we-built-b4`.
3. **The eve post's figures show only B4.run**, recorded. eve appears as facts
   from its documentation, dated.
4. **The factory post keeps its history, tightened.** The Gartner, METR and
   DORA figures go; the three numbers to ask a vendor for stay.
5. **Two stories need evidence from the repository**: "the second request
   hung" (edge) and the tamper story (factory). Each stays as told only if the
   repository's history, specs or tests support it. Otherwise the post says
   only what can be shown.

## why-we-built-b4: Why we built B4.run

- **Idea:** when a tool is one file beside its route, there is one place to
  change it, and the schema the model sees comes from that file.
- **Reader:** someone with a LangGraph.js agent whose tools have a function in
  one file, a schema in another and a registration in a third.
- **Figure 1, before and after, "Where does one tool live?"** The same
  `greet` tool wired by hand in LangGraph.js (function, schema, registration)
  and as one B4.run file. Both versions are run, and both produce the same
  recorded tool definition in the model request. Proves: the folder removes
  copies, not behaviour.
- **Figure 2, radio, "Rename the input. What notices?"** Rename `name` to
  `fullName` in the tool file. Three results, each recorded: the schema in the
  next model request changes; a typed call in the test stops compiling (the
  real `tsc` error); the system prompt that still says "name" is not caught.
  Opens on the compile error. Proves: the types follow the file, and prose
  doesn't.
- **Stays out:** the walk through `plan.md`, skills and subagents
  (`app-router-for-ai-agents` owns it); threads, runs and the build output
  (link `/docs/deployment`); memory (link `/docs/memory`); the install steps
  shorten to one command and a link to `/docs/getting-started`.
- **Found wrong:** the sample is `(public)/hello/[tenant]`, which is not the
  starter today (`src/app/hello/`). Both agents use `gpt-5-mini`.

## app-router-for-ai-agents: The App Router for AI Agents

- **Idea:** a route folder starts as one file, and each file you add gives the
  model one more thing, without editing the entry.
- **Reader:** someone who knows a filesystem router from web work and hasn't
  built an agent.
- **Figure 1, stepper, "What does the model get as the folder grows?"** Five
  steps: `index.ts` alone, then `tools/lookupOrder.ts`, `plan.md`,
  `skills/refund-policy/SKILL.md`, `subagents/research/`. Each step shows the
  file tree beside the recorded model request: its tool names (`lookupOrder`,
  `writeTodos`, `readSkill`, `task`) and what was added to the prompt. Opens on
  the full folder. Proves: each file adds exactly one thing, and `index.ts`
  never changes.
- **Figure 2, side by side, "The parent's request and the child's."** The two
  recorded model requests from one delegation. Proves: the research child gets
  its own tools and none of the parent's.
- **Stays out:** `state.ts` and the tool-input-versus-state distinction (link
  `/docs/state`); scenario tests (the 0.4 post owns scripted runs; link
  `/docs/testing`); `workflow`, `graph` and `chain` entries shrink to one line
  and a link to `/docs/routes`; the install steps.
- **Found:** this post and `why-we-built-b4` cover the same ground today (both
  walk tools, planning, skills and subagents). After the rewrite the first is
  about one tool file and this one is about the folder growing.
- **Found wrong:** `gpt-5-mini` in both agents.

## eve-validates-the-shape: Eve and B4.run: Choosing an agent framework

- **Idea:** a file layout tells you where things are, not how they behave, so
  judge a framework by a conversation that survives a restart and an approval
  that waits.
- **Reader:** someone choosing between file-based agent frameworks who has
  compared the folder trees and the feature tables.
- **Figure 1, stepper, "Stop the server in the middle of a conversation."**
  One recorded B4.run thread: a turn, the process stops, a new process starts,
  the next turn continues with the earlier messages. Shows what was in the
  store at each step. Proves: this is a test you can run in ten minutes, and
  what passing looks like.
- **Figure 2, stepper, "An approval that waits through a restart."** A run
  parks on an approval, the process restarts, the decision arrives, the tool
  runs once. Opens on the resumed run.
- **The comparison table stays**, shorter, with each eve cell rechecked
  against its documentation and dated.
- **Stays out:** tool types (`why-we-built-b4`); sandboxes (the 0.8 post);
  channels and AG-UI (link `/docs/ag-ui`); the chat-reload view of an approval
  (the 0.14 post owns it; this figure is about the server process).
- **Found:** the post carries an "Updated September 2026" note saying it isn't
  a comparison of the June releases. The rewrite replaces it with the date the
  eve facts were checked.

## b4-at-the-edge: B4.run at the edge: The Hono target

- **Idea:** a database connection belongs to the request that opened it, and
  only a second request shows you got that wrong.
- **Reader:** someone moving a Node server to Workers who keeps a connection
  pool at module scope, as a Node server should.
- **Figure 1, radio, "Where is the pool created?"** Four requests through one
  workerd isolate, recorded twice: with the pool at module scope (request one
  answers, request two waits until workerd cancels it) and with a pool per
  request (all four answer). Opens on module scope. Recorded with
  `wrangler dev --local` and local Postgres, as the repository's workerd test
  does.
- **Figure 2, stepper, "When is it safe to close the pool?"** One streaming
  request: the handler returns a `Response`, the body is still streaming, the
  run settles, then the pool is disposed. Proves: "after the handler returns"
  is too early.
- **Stays out, as links:** the generated files and rebuild rules, the
  Node-free import checks, the capability check and its list, the Vercel
  target (all `/docs/deployment/edge`). "What still needs care" keeps what the
  local test doesn't cover: a live deployment, other drivers, tool calls and
  approvals at the edge.
- **Found wrong or stale:** the capability list is as of 0.8.21 with a
  September correction under it; the post predates the `vercel` target and the
  reduced profile (durable Agent Protocol operations answer `503` without a
  coordinated provider; persisted permission grants aren't loaded on the
  generated path). The 0.8.27 line was corrected in the last PR.
- **To check:** that a module-scope pool still hangs on the workerd version we
  test with today. If it doesn't, the figure is recorded on the version where
  it did, and says so.

## what-is-a-software-factory: What is a software factory?

- **Idea:** a software factory is a system whose builders can't influence the
  check on their own work, with a named person accountable for what ships.
- **Reader:** someone who has heard the word all year and wants to know
  whether the thing they run, or are being sold, is one.
- **Figure 1, radio, "Is it a factory?"** Five cases against the four tests
  (similar work, one environment, a check the builders can't influence, a
  named owner): Bemer's 1968 plan, Toshiba, SDC, an agent on a schedule, and
  our example. Opens on SDC, which fails on similar work alone. Labelled as my
  reading of the sources, not a measurement.
- **Figure 2, before and after, "Who chose the verdict?"** The tamper from our
  example: with both suites in one container and the build output excluded
  from the tamper check, a candidate swaps the built file and the independent
  check passes it; with a container per suite and nothing excluded, the same
  candidate is caught. Recorded from the example if the payload can be run at
  both commits.
- **Stays out or shrinks:** the 2004 to 2023 uses of the word become one
  paragraph; the harness, orchestrator and factory tiers stay; the Gartner,
  METR and DORA figures go; the per-thread sandbox details link to the 0.13
  post.
- **Found wrong:** the post says the example is two apps. It is three now
  (controller, builder and a drafter). Every date, percentage and quotation in
  the history needs rechecking against its source before it stays.
- **Depends on it:** `/docs/recipes/software-factory` and the 0.13 post link
  here.

## Read side by side

- One tool file (`why-we-built-b4`) against the whole folder
  (`app-router-for-ai-agents`): the first shows a schema derived from a
  signature, the second shows what each file adds to the request.
- Approvals now appear in five posts. 0.8: whether a call runs. 0.13: where
  Always is saved. 0.14: the chat after a reload. eve: the server process
  after a restart. The eve post links to 0.14 and doesn't redraw the chat.
- Storage across requests appears twice: eve (state survives a restart) and
  the edge post (a connection doesn't survive a request).
- Verification the builder can't reach: the factory post owns it.
  `build-a-code-fixing-agent-you-can-read` (Builds batch) shows one agent
  doing it and links here.
