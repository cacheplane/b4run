# Where the tested film comes from

- The code: lines 6 to 19 of `apps/web/app/components/framework/fixtures/support-bot/test/agent.harness.ts`,
  word for word. The page titles it `test/agent.test.ts`. The tall cut wraps long lines, as an editor does.
- The terminal: `npx vitest run` on a copy of that fixture, 2026-12-29, vitest 4.1.12, with no
  `OPENAI_API_KEY` and every outbound connection but localhost refused (`sandbox-exec`). It passed.
  The lines and times are that run's. Two cuts: the folder's path after `RUN  v4.1.12`, and the
  breakdown in brackets after `Duration  3.13s`.
- The test took 347 ms. The other seconds are vitest loading the packages.
