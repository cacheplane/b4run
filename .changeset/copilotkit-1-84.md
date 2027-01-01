---
"@b4run/ag-ui": patch
"@b4run/devkit": patch
"create-b4-app": patch
---

Rejoin a live run after a reload with `@copilotkit/runtime` 1.83.0 or later. Those versions record an owner for each run, and the runner from `createB4AgentRunner` did not pass the owner when it checked for a live run, so a chat reloaded in the middle of a run could restore its history and then stop updating. The navlog app from `create-b4-app` now pins `@copilotkit/react-core` and `@copilotkit/runtime` 1.84.1. The optional peer ranges are unchanged.
