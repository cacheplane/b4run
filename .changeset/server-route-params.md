---
"@b4run/cli": patch
"@b4run/core": patch
"@b4run/langchain": patch
"@b4run/sdk": patch
---

Route params now reach your code on a server. Call a dynamic route with its segments filled in, such as `/support/acme#agent` for `/support/[tenant]#agent`, over the Agent Protocol or AG-UI. Tools, constraints, delegation rules and middleware then see `params.tenant` as `"acme"`, including after an approval or a restart. The values come only from that address, never from the request body. The bracketed id still works and carries no params; the server logs a warning the first time a route is called that way. `b4 run --url` calls the filled-in address when the input has the values. `B4ToolContext` and the middleware `after` hook now include `params`.

On a host without a durable runtime, an AG-UI turn on an existing thread now also needs middleware to admit the caller to every route that wrote to the thread. It returns 404 otherwise, as the durable runtime does.

`b4 check`, `b4 dev` and `b4 build` now reject a route folder whose param name the run config already uses, such as `[thread_id]` or `[checkpoint_id]` (`B4_E1011`).
