---
"@shirudo/kizuna": patch
---

Keep the value of an async factory when a dependency's `then` method throws.

- A singleton or scoped factory that returned a Promise could lose it when one of its resolved dependencies was a Promise whose own `then` method threw. The resolution failed, a later rejection of the returned Promise reached the process as an unhandled rejection, and a fulfilled value was never cleaned up.
- The returned Promise now goes to the caller as usual, and `dispose()` or `disposeAsync()` cleans up its value.
