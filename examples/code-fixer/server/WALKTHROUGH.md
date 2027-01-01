# Follow a repair

[`src/app/fix/index.ts`](./src/app/fix/index.ts) defines the agent: reproduce,
repair, verify, and request approval. B4 discovers its tools, plan, skill, and eval
from the route directory. The route uses the same workspace tools a user would
use in another B4 application.

[`b4.config.ts`](./b4.config.ts) chooses Docker and declares the
[project workspace](./src/project/workspace.ts). Its source inventory, task,
project identity, and dependency link come from the checked-in sample. B4 captures
those bytes, initializes the workspace, and owns recovery and deletion.

[`prepareReview`](./src/app/fix/tools/prepareReview.ts) shows the review sequence directly:
inspect the candidate, verify it independently, and record the result.

Its shared [`inspectCandidate`](./src/review/inspect.ts) helper reads the original source through
`ctx.workspace.readInitialFile` and the current source through B4's
`inspectWorkspace(ctx.fs, policy)`. It compares the inventories and permits only
listed source edits. Initial captured bytes define the baseline; Git is useful
for diagnostics but cannot replace that authority. Inspection rejects unexpected
links, executable or binary files, and oversized inventories.

[`verifyChanges`](./src/review/verifier.ts) uses `withWorkspace` to create a fresh
workspace from the captured source and immutable image identity. It applies the
candidate, runs visible tests, then installs the independent checks. The
host-owned check policy requires exact named assertions. Inspection before and
after each test suite detects persistent source or test changes. These checks
are a focused repair policy, not a proof of arbitrary code correctness.

[`recordVerified`](./src/review/bundle.ts) then writes the bundle a person reviews:
the candidate, its changed files, a contextual diff, and the verification. The
candidate's digest binds source identity, workspace identity, and changed bytes.
The record lives under `.b4/code-fixer/verified` on the host, where the agent's
container has no path to it. A second small file names the latest bundle for the
workspace.

The agent passes only the digest to
[`exportForReview`](./src/app/fix/tools/exportForReview.ts). B4 pauses before
executing the tool and presents the approval request. The tool's `display.running`
label is that request's sentence, and `describeBundle` writes it from the record.
The route sets `allowAlways: false`, so one answer can't cover a later export.

After approval, `approvedBundle` loads the record and refuses unless it is the
latest bundle verified for this workspace and the workspace still holds exactly its
bytes. Export verifies the recorded changes again and writes an idempotent local
receipt from the record. A later edit needs a new verification and a new approval.
B4 owns the pause/resume lifecycle; this code supplies the review policy and content.

[`repair.eval.ts`](./src/app/fix/evals/repair.eval.ts) uses the same scoring
functions as the [Docker replay test](./test/agent.integration.test.ts). The live
eval measures the model; the replay checks wiring using a known repair. Historical
qualification and batch recording tools live outside the copied application in
[`test/code-fixer`](../../../test/code-fixer/).
