---
"@shirudo/kizuna": patch
---

Resolve `disposeAsync()` at once when the cleanup hook of a Promise value calls it before its first `await`.

- The README promised that a cleanup hook can call `disposeAsync()` of its own container or scope before its first `await`. For the hook of a value that an `async` factory created, the call waited for itself, and the disposal never finished.
- Kizuna starts the hook of a Promise value after the Promise settles. The call from that start now resolves at once, as for the hook of a plain value. After an `await`, a hook still must not wait for `disposeAsync()` of its own container.
- The same applies to the hook of a value that a factory returned after it called `disposeAsync()` of its own container. Kizuna now cleans up such a value in the turn of its registration, not at once, also when `maxAsyncDisposalConcurrency` delays that turn.
- A hook still must not wait for `disposeAsync()` of another container whose hook waits for this disposal, for example of the root whose hook disposes the scope of the value. Kizuna cannot tell whether that hook waits, and a call that returned at once would report an unfinished cleanup as done.
