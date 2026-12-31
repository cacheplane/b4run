---
"@b4run/cli": patch
---

Honor the configured `runtimeStorage` factory at startup and recover pending work from the selected database. An explicit runtime option takes precedence. Invalid or failing factories stop startup. Before upgrading from 0.15.19, check each app root for threads in the default SQLite database. Switching providers does not migrate existing data.
