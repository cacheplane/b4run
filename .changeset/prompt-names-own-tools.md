---
"@b4run/cli": patch
"@b4run/core": patch
"@b4run/langchain": patch
---

Stop telling an agent to call built-in tools it doesn't have. Built-in prompt text, tool descriptions and offloaded-result previews now depend on the agent's own tools, for subagents and for any route that denies a tool. By default a subagent sees its plan as read-only, isn't told about skills it can't load, and is told when the rest of a long result isn't available to it. Add the tool to `tools.allow` in the subagent to get the full behavior back. `b4 check` now warns about `skills/` without `readSkill`, `plan.md` without `writeTodos`, and offloaded results without `readFile`.
