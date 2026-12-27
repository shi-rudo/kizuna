---
"@shirudo/kizuna": minor
---

Let `disposeAsync()` stop waiting when an abort signal aborts: `disposeAsync({ signal })`, with the new option type `DisposeAsyncOptions`.

- Before, a factory Promise or a cleanup hook that never settled kept `disposeAsync()` waiting forever, so a shutdown could hang.
- When the signal aborts, `disposeAsync()` gives each cleanup one more task to settle, then stops waiting for each cleanup and factory Promise that has not settled. Each of them becomes a failure with `signal.reason` in the `DisposalError`. A service with nothing left to clean up is no failure. The disposal goes on with the other services, and `maxAsyncDisposalConcurrency` still holds; a cleanup that still waits for a slot never starts and is a failure too.
- After an abort, Kizuna starts no cleanup of a service whose consumer cleanup it stopped waiting for, also not of the services below it; they are failures with `signal.reason`, and Kizuna cleans them up in the background when the consumer cleanup settles. A dependency whose consumers settled still starts its cleanup. A cleanup that the disposal stopped waiting for can still run after `disposeAsync()` settled. The extra task is a 0 ms timer, so tests with fake timers advance the timers.
- A cleanup that fails after the abort goes to the diagnostics listener as `UNAWAITED_CLEANUP_FAILED`.
- A later call while the disposal runs can pass its own signal; it stops only its own wait and rejects with its `signal.reason`. Scopes and the singleton resolver accept the option too. Kizuna adds one abort listener per disposal and removes it at the end. Without a signal, nothing changes.
