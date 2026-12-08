---
"@shirudo/kizuna": minor
---

Let `disposeAsync()` stop waiting when an abort signal aborts: `disposeAsync({ signal })`, with the new option type `DisposeAsyncOptions`.

- Before, a factory Promise or a cleanup hook that never settled kept `disposeAsync()` waiting forever, so a shutdown could hang.
- When the signal aborts, `disposeAsync()` stops waiting for each cleanup and factory Promise that has not settled. Each of them becomes a failure with `signal.reason` in the `DisposalError`. The disposal goes on with the other services; their cleanup still starts, but no one waits for it.
- A cleanup that fails after the abort goes to the diagnostics listener as `UNAWAITED_CLEANUP_FAILED`.
- Only the call that starts the disposal passes its signal on. Scopes and the singleton resolver accept the option too. Without a signal, nothing changes.
