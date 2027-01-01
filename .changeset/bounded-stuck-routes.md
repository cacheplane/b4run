---
"@b4run/cli": patch
---

Shutdown no longer waits without limit for a route that ignores its abort signal. Five seconds after the 30 second shutdown limit cuts a run off, the runtime stops waiting for its route, records the run as `server_shutdown`, logs the thread, run and route, and `close()` resolves. The generated `server.mjs` then exits even if such code is still running. Rebuild with `b4 build` to get that exit. A run whose route throws an error with a throwing getter, or a revoked Proxy, now ends as failed instead of `execution_lost`.
