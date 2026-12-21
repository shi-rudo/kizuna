---
"@shirudo/kizuna": patch
---

Fix the `scopedStream` recipe. When the client cancelled while a read was pending, the scope was disposed before the producer's `finally` finished, so a cleanup such as a rollback could run on a connection that another request already used.

The helper also passes an `AbortSignal` to the producer, waits for a pending read of an iterator that does not queue `return()`, logs a producer failure that happens after the cancellation, and disposes the scope when `produce` throws.
