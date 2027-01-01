---
"@b4run/core": patch
---

Read a tool field's JSDoc comment when it shares a line with the opening `{` or with another field, as in `{ /** The person's full name */ fullName: string }`. Typegen dropped these, so `tools.json` had no description for the field and the model never saw it. The comment still has to come before the field.
