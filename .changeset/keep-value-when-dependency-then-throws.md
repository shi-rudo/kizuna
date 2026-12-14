---
"@shirudo/kizuna": patch
---

Keep the value of an async factory when a `then` method of a Promise throws.

- A singleton or scoped factory that returned a Promise could lose it when a `then` method threw while Kizuna inspected the Promise or one of the resolved dependencies. The resolution failed, a later rejection of the returned Promise reached the process as an unhandled rejection, and a fulfilled value was never cleaned up.
- The returned Promise now goes to the caller as usual, and `dispose()` or `disposeAsync()` cleans up its value.
- A factory Promise that settles to the value of such a dependency leaves that value to the dependency, which cleans it up once.
- If the `then` method of the returned Promise itself throws, Kizuna cannot watch it for a rejection. A rejected Promise then stays cached: later requests get the same rejected Promise instead of calling the factory again, and `disposeAsync()` reports the rejection.
