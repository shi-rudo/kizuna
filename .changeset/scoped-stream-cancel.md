---
"@shirudo/kizuna": patch
---

Fix the `scopedStream` recipe. When the client cancelled while a read was pending, the scope was disposed before the producer's `finally` finished, so a cleanup such as a rollback could run on a connection that another request already used.
