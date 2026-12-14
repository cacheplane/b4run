---
"@b4run/sdk": patch
"@b4run/sqlite-storage": patch
"@b4run/postgres-storage": patch
"@b4run/memory": patch
"@b4run/memory-pgvector": patch
---

Add generic SQLite and PostgreSQL Store adapters with conditional writes. Serialize managed memory approvals, preserve superseded history and recover committed review results after retries. Custom memory stores need transactional support for approval.
