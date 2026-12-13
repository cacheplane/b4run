---
"@b4run/cli": patch
---

Fix `.env` loading in `@b4run/cli` so single-character quote values (`"` or `'`) are preserved instead of stripped to empty strings, and lines with empty keys (such as `=value`) are skipped without incrementing the loaded variable count.
