---
"@b4run/ag-ui": patch
"@b4run/cli": patch
"@b4run/devkit": patch
---

Support CopilotKit 1.82.0 to 1.93.2, which includes the upstream security fixes released up to 1.93.2.

- From 1.82.0, CopilotKit adds a private `__copilotkitRequestId` to every run's `forwardedProps`, and a B4.run route refused the run with `422` `forwarded_props_not_allowed`. `B4HttpAgent` now leaves that key out.
- From 1.83.0, a chat reloaded in the middle of a run could restore its history and then stop updating, because the runner from `createB4AgentRunner` did not pass the run's owner when it checked for a live run. It does now.
- From 1.90.1, a chat reloaded while a resumed run was still going could lose its earlier messages. The runner now leaves out CopilotKit's own copy of the messages, so the history B4.run restored stays.

**If your app has users, pass `identifyUser` to `CopilotRuntime`** and return an id for the signed-in user. CopilotKit's thread list shows that id to the page, so never return a session token or cookie value. CopilotKit's runner keeps its own copy of recent runs, and without `identifyUser` every caller counts as the same anonymous user, so those copies aren't kept apart. This needs CopilotKit 1.83.0 or later. The navlog app from `create-b4-app` now does this; add it to an app you already created.

The navlog app pins `@copilotkit/react-core` and `@copilotkit/runtime` 1.93.2. `@b4run/ag-ui` and `@b4run/cli` move to AG-UI 1.0.5. The optional peer ranges are unchanged.
