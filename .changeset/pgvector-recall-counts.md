---
"@b4run/memory-pgvector": patch
---

Save one PostgreSQL round trip when keyword or hybrid recall finds keyword matches by fetching the corpus size and per-term document counts in one query.
