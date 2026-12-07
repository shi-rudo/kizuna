---
"@shirudo/kizuna": patch
---

Resolve `disposeAsync()` at once when the cleanup hook of a Promise value calls it before its first `await`.

- The README promised that a cleanup hook can call `disposeAsync()` of its own container or scope before its first `await`. For the hook of a value that an `async` factory created, the call waited for itself, and the disposal never finished.
- Kizuna starts the hook of a Promise value after the Promise settles. The call from that start now resolves at once, as for the hook of a plain value. After an `await`, a hook still must not wait for `disposeAsync()` of its own container.
