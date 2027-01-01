---
"@b4run/ag-ui": patch
"@b4run/devkit": patch
---

Work with CopilotKit 1.82.0 to 1.84.1. From 1.82.0, CopilotKit adds a private `__copilotkitRequestId` to every run's `forwardedProps`, and a B4.run route refused the run with `422` `forwarded_props_not_allowed`. `B4HttpAgent` now leaves that key out. From 1.83.0, a chat reloaded in the middle of a run could restore its history and then stop updating, because the runner from `createB4AgentRunner` did not pass the run's owner when it checked for a live run. It does now. The navlog app from `create-b4-app` pins `@copilotkit/react-core` and `@copilotkit/runtime` 1.84.1.

CopilotKit 1.85.0 and later are not supported yet, because they bring in a package that needs Zod 3 and B4.run tests on Zod 4. From 1.90.1, reloading a chat while a resumed run is still going can also lose its earlier messages. The optional peer ranges are unchanged, so these versions still install.
