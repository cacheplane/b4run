---
"@b4run/cli": patch
"@b4run/langchain": patch
"@b4run/sdk": patch
---

A middleware `after` hook now decides the answer of an `agent` route that exports its own compiled LangGraph graph or a plain function, over AG-UI. For a graph without a checkpointer, the thread, its history, `RUN_FINISHED.result` and the graph's next turn all hold what the hook decided, and the original answer is never saved. On the default storage the hook didn't run for these graphs before, so check that yours handles those routes. An `after` hook, whatever it decides for a route, now also holds these graphs' steps in memory from the first assistant text that calls no tools until the run ends, so thread reads and `/threads/:thread_id/stream` show nothing new until then, and a killed process loses those steps, including the record of tools that already ran. To exempt a route, leave it out of `after.routes`. For a plain function, `RUN_FINISHED.result` follows the hook. A graph with its own checkpointer still keeps its own answer.
