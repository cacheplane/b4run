import { fileURLToPath } from "node:url"
import { createAgentHarness, expectInterrupt, script } from "@b4run/testing"
import { afterAll, it } from "vitest"

const appRoot = fileURLToPath(new URL("..", import.meta.url))
const h = await createAgentHarness({ appRoot, route: "/support-bot#agent" })
afterAll(() => h.close())

it("asks before it refunds", async () => {
  const run = await h.run({
    input: "Refund order 1042",
    fixtures: script().user("Refund order 1042").callsTool("refundOrder", { orderId: 1042 }),
  })
  expectInterrupt(run).ofKind("tool")
}, 60_000)
