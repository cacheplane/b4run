---
"@b4run/cli": patch
---

Fix hosted graph lookup in experimental `b4 pack --target langsmith`. The v2 report keeps B4 route keys such as `/hello#agent` while the generated LangSmith config uses URL-safe graph keys such as `hello`. Update package inspectors to support the v2 report before using the new packer.
