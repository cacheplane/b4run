---
"@b4run/cli": patch
---

Reduce repeated scans of authorization records when reading or replaying threads with many runs. Each read still checks permissions against its own transaction snapshot.
