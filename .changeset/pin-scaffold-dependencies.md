---
"create-b4-app": patch
"@b4run/devkit": patch
---

Pin B4.run dependencies in new basic and navlog apps to the installed scaffolder version by default. Explicit `--dist-tag` values still take precedence. The devkit test helper now fills the navlog workspace and memory-pgvector dependency specifiers.
