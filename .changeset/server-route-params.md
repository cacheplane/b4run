---
"@b4run/cli": patch
"@b4run/langchain": patch
"@b4run/sdk": patch
---

Route params now reach your code on a server. Call a dynamic route with its segments filled in, such as `/support/acme#agent` for `/support/[tenant]#agent`, over the Agent Protocol or AG-UI. Tools, constraints, delegation rules and middleware then see `params.tenant` as `"acme"`, including after an approval or a restart. The values come only from that address, never from the request body. The bracketed id still works and carries no params. The middleware `after` hook also receives `params`.
