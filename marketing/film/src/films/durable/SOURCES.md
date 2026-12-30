# Where the words in this film come from

The run: a scratch copy of `apps/web/app/components/framework/fixtures/support-bot`, the workspace's built CLI, and
the scripted model of `@b4run/testing` in place of a live one, on 2026-12-29.
One process was started with `npx b4 start`, stopped with SIGINT (exit code 0), and a second
process was started on the same folder.

- Terminal: the output of `b4 start`, whole and in order. `^C` is the terminal's echo of the
  key; the server prints nothing as it stops.
- `POST /runs/stream` with "Refund order 1042": the run stopped for approval.
- `GET /threads/{thread_id}`: `status` "interrupted", and in `metadata.b4.pending[0].data`
  the `interruptId` "perm-1798587483514-qrz1rt" and `payload.request.detail.toolName`. Both
  processes returned the same values. The film shows these three fields only.
- `POST /threads/{thread_id}/commands`: `params.response.decision` "once".
- `GET /runs/{run_id}/wait`: `run.status` "success", and the last message, "Refunded $48.00
  for order 1042." Those words are the scripted model's; the amount is from the tool's result.
- `.b4/agent-protocol/v1/runtime.sqlite`: the file in which the interrupt id was found.

Shown: a run waiting for approval outlives a restart. Never extend it to a run stopped in the
middle of a model or tool call (it is marked lost), or to saved decisions (they are not kept
in this file).
