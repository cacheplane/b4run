---
"@b4run/cli": patch
"@b4run/langchain": patch
---

Log why a Run failed. When a Run fails with an error, the server writes one `B4.run run failed` line to stderr with the thread, run and route, the error's class and message, the provider's HTTP status, and for a failed model call the model id and the number of attempts. What clients receive is unchanged.
