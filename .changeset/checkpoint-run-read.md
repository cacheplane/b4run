---
"@b4run/cli": patch
---

Skip a redundant run lookup when saving pending writes to new or run-owned checkpoints. Writes to safe heads still verify the run's selected checkpoint.
