---
"@b4run/langchain": patch
"@b4run/cli": patch
---

Send the comment on a tool's input field to the model, on every provider. When a call's input fails the tool's schema, the AG-UI and Agent Protocol streams now report its result, with the error the model read, instead of leaving the call open.
