---
"@shirudo/kizuna": patch
---

The server shutdown recipes also wait until every connection has closed, so a request that still uploads its body or a response that is still produced is not cut at exit. The NestJS recipe starts a deadline at the signal, because Nest runs its shutdown hook only after the connections have closed.
