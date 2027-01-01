---
"@b4run/cli": patch
"@b4run/langchain": patch
"@b4run/sdk": patch
---

The thread now keeps what a middleware `after` hook decided. When the hook replaces an agent's answer, the replacement is what's saved, what `RUN_FINISHED.result` carries and what the model reads on the next turn. When it rejects the answer, the thread keeps the rejection text the client was shown. When it throws, the thread keeps an empty message, and the server logs the failure. The next turn works after both. The original answer is no longer saved. Before this, the hook changed only the live stream. This covers `agent()` routes over AG-UI. Agent Protocol runs don't call the hook. Threads saved by earlier versions keep the messages they have.
