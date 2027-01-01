---
"@b4run/langchain": patch
---

When a model calls a tool with arguments that fail its input schema, the error sent to the model and the client now says which argument was wrong and no longer includes a stack trace with file paths from your server.
