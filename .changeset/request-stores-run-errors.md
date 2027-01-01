---
"@b4run/cli": patch
---

Keep the cause of a failed run out of what AG-UI clients see on the Hono and Vercel targets, and on any host that passes `requestStores`. When a route, tool or model call threw there, the client got the error's own message and `code` in `RUN_ERROR`, which can quote a prompt, a connection string or a file path, and the server logged nothing. The client now gets `Run execution failed`, as it already did from `b4 dev` and `b4 start`, and the server writes one `B4.run run failed` line with the cause. If your users relied on seeing those messages, return `reject()` from a middleware `handle` or `after` hook with the text to show: what an app chooses to say still reaches the client. `B4_LOG_ERROR_MESSAGE_DISABLED=1` leaves the message out of the log. A request cut short by a shutdown no longer carries the underlying error's message either, on any target.
