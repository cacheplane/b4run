---
"@b4run/cli": patch
"@b4run/sqlite-storage": patch
"@b4run/postgres-storage": patch
---

Keep a thread usable after an interrupted tool. When an AG-UI or Agent Protocol client disconnects, someone presses Stop, or the server shuts down in an orderly way, the next message to the same agent starts a fresh turn and B4.run never re-executes the interrupted call. The same holds when `b4 dev` restarts after a file change or stops on Ctrl-C. Before, every later message got a `422`. A thread whose server process was killed still refuses new messages, and now it can be deleted. A temporary thread left that way is cleaned up automatically. An AG-UI stream cut off by a shutdown ends as cancelled instead of with an internal error. Shutdown also keeps to its documented 30 seconds, and `b4 start` exits afterwards even if a tool is still running.
