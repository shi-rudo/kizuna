---
"@shirudo/kizuna": patch
---

The server shutdown recipes state their limit: an upload or a response that is still in transfer is cut at exit. The NestJS recipe starts a deadline at the signal, because Nest runs its shutdown hook only after the connections have closed.
