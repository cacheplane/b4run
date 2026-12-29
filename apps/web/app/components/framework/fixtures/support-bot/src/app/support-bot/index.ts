import { agent } from "@b4run/sdk"

export default agent({
  model: "gpt-5.4-mini",
  systemPrompt: "Help customers.",
  tools: {
    approve: [{ tool: "refundOrder", allowAlways: false }],
  },
})
