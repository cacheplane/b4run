---
"@b4run/cli": patch
"@b4run/sqlite-storage": patch
"@b4run/postgres-storage": patch
---

Keep a thread usable after an interrupted tool. When an AG-UI or Agent Protocol client disconnects, someone presses Stop, or the server shuts down in an orderly way, the next message to the same agent starts a fresh turn and the interrupted tool isn't called again. Before, every later message got a `422`. A thread whose server process was killed still refuses new messages, and now it can be deleted. Shutdown also keeps to its documented 30 seconds, and `b4 start` exits afterwards even if a tool is still running.
