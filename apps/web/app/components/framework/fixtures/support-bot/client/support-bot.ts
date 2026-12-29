import { B4HttpAgent } from "@b4run/ag-ui/client"
import { readToolStep } from "@b4run/sdk"
import { z } from "zod"

const Reply = z.strictObject({
  orderId: z.number(),
  refunded: z.string(),
})

export const supportBot = new B4HttpAgent({
  url: "http://localhost:3000/agui/%2Fsupport-bot%23agent",
  responseSchema: z.toJSONSchema(Reply),
})
supportBot.subscribe({
  onCustomEvent({ event }) {
    if (event.name !== "b4.step") return
    console.log(readToolStep(event.value)?.status)
  },
})
