---
"@shirudo/kizuna": patch
---

A dependency key array with a hole, such as `[, 'config']`, throws an `InvalidServiceKeyError` at the registration, as an `undefined` key does. Before, `build()` reported a missing service `undefined`.
