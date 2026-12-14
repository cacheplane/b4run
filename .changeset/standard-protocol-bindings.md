---
"@b4run/cli": patch
"@b4run/langchain": patch
"@b4run/ag-ui": patch
"@b4run/sdk": patch
"@b4run/devkit": patch
"@b4run/testing": patch
"@b4run/sqlite-storage": patch
"@b4run/postgres-storage": patch
---

Replace the previous thread-scoped HTTP dialect with standard Agent, Thread and Run resources, commands and durable SSE observation. Update consumers to discover native capabilities through Agent resources and control individual Runs by ID. Durable operations require a coordinated storage provider.
