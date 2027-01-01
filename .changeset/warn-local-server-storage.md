---
"@b4run/cli": patch
---

Warn when `checkpointer` or `threadsStore` is set without `runtimeStorage`. `b4 dev`, `b4 start`, the built `server.mjs` and `b4 check` now name the setting, show the local SQLite file where the server saves new threads, and point to `runtimeStorage`. It is only a warning: apps keep starting, and `b4 run` does not print it.
