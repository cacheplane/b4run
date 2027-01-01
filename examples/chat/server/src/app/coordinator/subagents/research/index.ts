import { agent } from "@b4run/sdk"

export default agent({
  model: "gpt-5.4-mini",
  description:
    "Researches a topic in the workspace and returns a concise factual answer with file references when relevant.",
  systemPrompt: `You are a research subagent. Your job is to answer a research question using the workspace tools available to you.

- Use \`listDir\` and \`readFile\` to find relevant content.
- Return a focused, factual answer. No filler.
- If the question can't be answered from workspace content, say so plainly.`,
  // A subagent gets no workspace tools unless it asks for them.
  tools: { allow: ["listDir", "readFile"] },
})
