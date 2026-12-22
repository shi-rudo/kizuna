---
"@shirudo/kizuna": patch
---

The server shutdown recipes state their limit: an upload or a response that is still in transfer can be cut at shutdown. The Express recipes no longer call `server.closeIdleConnections()` after the drain, because it could cut a response that the drain had just waited for. The NestJS recipe starts a deadline at the signal, because Nest runs its shutdown hook only after the connections have closed.
