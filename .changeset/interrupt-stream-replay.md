---
"@b4run/cli": patch
---

Let the server process Stop and disconnect requests while replaying a busy Agent Protocol stream. Previously, long conversations could finish before the server handled cancellation.
