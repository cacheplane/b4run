---
"@b4run/ag-ui": patch
"@b4run/langchain": patch
"@b4run/cli": patch
---

Send the comment on a tool's input field to the model, on every provider. A call whose input fails the tool's schema now finishes as failed, with the error the model read, instead of staying open on the AG-UI stream. After an Agent Protocol Run, a rejected call and a tool that threw are marked failed in the stream, the thread's activity and the AG-UI snapshot. When one call waits for approval, AG-UI sends the results of the calls beside it right away. A restored thread shows a client tool under the client's own name.
