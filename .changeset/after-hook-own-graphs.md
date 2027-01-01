---
"@b4run/cli": patch
"@b4run/langchain": patch
"@b4run/sdk": patch
---

A middleware `after` hook now decides the answer of an `agent` route that exports its own compiled LangGraph graph or a plain function, over AG-UI. For a graph without a checkpointer, the thread, its history, `RUN_FINISHED.result` and the graph's next turn all hold what the hook decided, and the original answer is never saved. On the default storage the hook didn't run for these graphs before, so check that yours handles those routes. For a plain function, `RUN_FINISHED.result` follows the hook. A graph with its own checkpointer still keeps its own answer.
