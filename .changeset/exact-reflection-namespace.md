---
"@b4run/cli": patch
---

Apply scan limits per namespace in `b4 memory reflect` on stores that support exact namespace filtering. This avoids repeat model calls when sibling records hide a watermark and lets the command process eligible memories that siblings previously crowded out.
