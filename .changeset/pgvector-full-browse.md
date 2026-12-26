---
"@b4run/memory-pgvector": patch
---

Reduce full memory scans from four PostgreSQL statements to one. Paged reads still return the total and records from the same snapshot.
