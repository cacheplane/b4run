---
"@b4run/cli": patch
"@b4run/langchain": patch
---

Log why a Run failed. When a Run fails with an error, the server writes one `B4.run run failed` line to stderr with the thread, run and route, the error's class and message, the provider's HTTP status, error code and request id, and for a failed model call the model id and the number of attempts. A Run found lost after a crash is logged with `reason=execution_lost`. Set `B4_LOG_ERROR_MESSAGE_DISABLED=1` to leave the error's message out. What clients receive is unchanged.
