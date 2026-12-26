---
"@b4run/memory": patch
---

Reduce memory use during SQLite lookups and searches by skipping stored embeddings when reading memory records. Hybrid search still loads the vectors it needs for scoring.
