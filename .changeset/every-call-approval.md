---
"@b4run/cli": patch
---

Honor `allowAlways: false` on a `tools.approve` entry over Agent Protocol and AG-UI. The Agent Protocol prompt now offers only `once` and `deny`, and an `always` answer sent anyway counts as `once`. Before, that answer stored an allow rule for the tool name, which could approve a tool with the same name on another route. If you answered "Always" to such a prompt, remove the tool from `allow.tool` in `.b4/permissions.json`, or from your configured permissions store.
