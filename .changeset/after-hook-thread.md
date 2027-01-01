---
"@b4run/cli": patch
"@b4run/langchain": patch
"@b4run/sdk": patch
---

The thread now keeps what a middleware `after` hook decided. When the hook replaces an agent's answer, the replacement is what's saved, what `RUN_FINISHED.result` carries and what the model reads on the next turn. When it rejects the answer or throws, the thread keeps the error text the client was shown, and the next turn works. The original answer is no longer saved. Before this, the hook changed only the live stream. Threads saved by earlier versions keep the messages they have.
