---
"@shirudo/kizuna": patch
---

Read a cleanup hook once during `disposeAsync()`.

- To decide whether a cleanup needs a slot of `maxAsyncDisposalConcurrency`, Kizuna read the cleanup hook of a value, and the cleanup read it again. A hook behind a getter that returned it only on the first read was then never called.
- A cached value now selects its cleanup hook once and uses that selection to schedule and to run the cleanup. A hook property that holds no function takes no slot. A hook property that throws when it is read becomes a failure of that service; the others still clean up.
