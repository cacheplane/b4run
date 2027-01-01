import { agent } from "@b4run/sdk"
export default agent({
  model: "gpt-5.4-mini",
  systemPrompt: "You are a test agent. Use the provided tools when asked.",
  tools: {
    constrain: {
      fileReport: () => "Reports are closed for today.",
    },
  },
})
