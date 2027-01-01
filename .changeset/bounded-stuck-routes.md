---
"@b4run/ag-ui": patch
"@b4run/cli": patch
"@b4run/sdk": patch
---

Shutdown no longer waits without limit for a route that ignores its abort signal. Five seconds after the 30 second shutdown limit cuts a run off, the runtime stops waiting for its route, records the run as `server_shutdown`, logs the thread, run and route, and refuses anything the route still writes to the thread. The generated `server.mjs` then exits even if such code is still running. Rebuild with `b4 build` to get that exit.

A thrown value that can't be read, such as an error with a throwing `code` or `message` getter or a revoked Proxy, now ends its run like any other failure. Before, such a run could end as `execution_lost`, and an AG-UI response on the Hono and Vercel targets broke off without a `RUN_ERROR`.
