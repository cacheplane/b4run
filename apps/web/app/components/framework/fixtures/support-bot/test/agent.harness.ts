import { fileURLToPath } from "node:url"
import { createAgentHarness, script } from "@b4run/testing"
import { afterAll, expect, it } from "vitest"

const appRoot = fileURLToPath(new URL("..", import.meta.url))
const h = await createAgentHarness({
  appRoot,
  route: "/support-bot#agent",
})
afterAll(() => h.close())

it("asks before it refunds", async () => {
  const input = "Refund order 1042"
  const args = { orderId: 1042 }
  const turn = script().user(input)
  const fixtures = turn.callsTool("refundOrder", args)
  const run = await h.run({ input, fixtures })
  expect(run.interrupts).toMatchObject([{ kind: "tool" }])
}, 60_000)
