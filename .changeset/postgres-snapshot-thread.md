---
"@b4run/postgres-storage": patch
---

Reduce database round trips for runtime snapshots and read leases by fetching the thread and its journal cursors together.
