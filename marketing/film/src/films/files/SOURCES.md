# Where the words in this film come from

- Folder, file names and the file's code: `apps/web/app/components/framework/fixtures/support-bot`, `src/app/support-bot`. The code
  leaves out the import above the comment, and the tall cut breaks the long line once more.
- `/support-bot`: the route in `routes/support-bot` of the generated `.b4` folder, and in
  the agent id `/support-bot#agent` of the run.
- The definition: `tools[0].function` in the body the runtime posted to
  `/v1/chat/completions`, captured by a proxy in front of the scripted model. Exact values:
  `name` "refundOrder", `description` "Refund an order through billing.",
  `parameters.properties.orderId` { "type": "number" }. The film's two ellipses stand for
  `$schema` and `type`, and for `required` and `additionalProperties`.
- "What the model sees" is a label of the film. "TypeScript" and "Folder" are Finder-style kinds.

The run: a scratch copy of `apps/web/app/components/framework/fixtures/support-bot`, the workspace's built CLI, and
the scripted model of `@b4run/testing` in place of a live one, on 2026-12-29.
