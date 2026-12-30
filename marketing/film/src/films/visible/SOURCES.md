# Where the visible film comes from

A real run, 2026-12-29, over AG-UI against `b4 dev` from this repository's packages, with the
model scripted by `@b4run/testing` (`script()` and `createAimock`). Sent and read by the page's own
client, `apps/web/app/components/framework/fixtures/support-bot/client/support-bot.ts`.

- The app: the `support-bot` fixture with the `support-bot-plain` agent, which asks for no approval,
  so one run goes from start to end. It adds one tool, `lookupOrder`, that returns order 1042.
- Request line: `POST /agui/%2Fsupport-bot%23agent`. Message: `Refund order 1042`.
- Events: four `CUSTOM` events named `b4.step`, then `TEXT_MESSAGE_CONTENT`. The film draws each
  event's `type` and `name` as a heading and all of its `value` (or its other fields) as they came:
  field order, ids and times included. The run's other events are not drawn.
- Tool names: `toolCallName` in the `TOOL_CALL_START` of the same `toolCallId`.
- Reply: `forwardedProps.responseSchema` in the request, made from the fixture's `Reply`, asks for a
  number `orderId` and a string `refunded`. The model call carried it as a strict `json_schema`. The
  scripted reply was `{"orderId":1042,"refunded":"$48.00"}`.
- Slowed down: the whole run took under a second.

The list of tools and the reply beside the events stand for a client. They are not a B4 interface.
