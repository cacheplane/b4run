---
"@b4run/cli": patch
---

Keep Vercel functions self-contained when a dependency imports `ws`. The bundle uses the JavaScript fallback for its optional native accelerators.
