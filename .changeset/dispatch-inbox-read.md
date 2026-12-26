---
"@b4run/cli": patch
---

Avoid a second inbox read when dispatching a new run without remembered rules. Permission continuations still check the inbox again after preparation.
