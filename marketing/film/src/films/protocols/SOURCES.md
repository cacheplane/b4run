# Where the words in this film come from

The run: a scratch copy of `apps/web/app/components/framework/fixtures/support-bot`, the workspace's built CLI, and
the scripted model of `@b4run/testing` in place of a live one, on 2026-12-29.
The server was `npx b4 dev --port 3000`, which printed "B4.run dev ready at http://127.0.0.1:3000".

- Agent Protocol: `POST /threads`, then `POST /runs/stream` with `agent_id`
  "/support-bot#agent" and `stream_mode` "messages". Events in order: `metadata`, `messages`
  (five times; drawn once), `end`.
- AG-UI: `POST /agui/%2Fsupport-bot%23agent` with a RunAgentInput. Event types in order:
  RUN_STARTED, TEXT_MESSAGE_START, TEXT_MESSAGE_CONTENT, TEXT_MESSAGE_END, RUN_FINISHED.
- The question and the answer are scripted: "What can you help with?" and "I can refund an
  order. Send me its number." Both streams returned the same answer. The script delivers it in
  one piece; the film types it out.

Shown on `b4 dev` only. It says nothing of other targets.
