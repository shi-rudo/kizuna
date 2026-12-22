---
"@shirudo/kizuna": patch
---

The server shutdown recipes wait for each response instead of each connection. A connection that a client keeps busy, or one without a request, no longer makes the shutdown time out.
