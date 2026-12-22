---
"@shirudo/kizuna": patch
---

A failed resolution no longer hides a later rejection: when nothing else holds a cached `Promise` that the resolution received, the next `get()` returns a new one. A synchronous factory that looks up an `async` dependency with `get()` and then throws no longer leaves that `Promise` as an unhandled rejection.
