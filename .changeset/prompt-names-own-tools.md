---
"@b4run/cli": patch
"@b4run/core": patch
---

Stop telling an agent to call tools it doesn't have. The prompt text from planning, skills, long-term memory and `workspace/AGENTS.md` now depends on the agent's own tools. By default a subagent sees its plan as read-only and isn't told about skills it can't load. A route that denies one of these tools gets the same treatment. Add the tool to `tools.allow` to get the full text back in a subagent.
