---
"@b4run/postgres-storage": patch
---

Reduce PostgreSQL round trips when saving multiple pending checkpoint writes by grouping them into bounded batches within one transaction.
