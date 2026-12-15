---
"@b4run/sdk": patch
"@b4run/cli": patch
"@b4run/sqlite-storage": patch
"@b4run/postgres-storage": patch
---

Enforce Agent Protocol replay and receipt retention in SQLite and Postgres. Preserve recoverable history and outstanding operations, signal expired cursors, and expire temporary Run results seven days after cleanup.
