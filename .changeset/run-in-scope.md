---
"@shirudo/kizuna": minor
---

Add `runInScope(work)` to the container and to each scope.

- It starts a scope, awaits the work, disposes the scope, and returns the result. The work can be sync or async.
- If the work fails, the Promise rejects with the error of the work. A cleanup that also fails goes to the diagnostics listener as `UNAWAITED_CLEANUP_FAILED`. If only the cleanup fails, the Promise rejects with a `DisposalError`.
- An object that implements the `ServiceContainer` interface by hand, for example a test double, now needs this method, with the return type `Promise<Awaited<T>>`.
- The documentation explains when to use which way to dispose a scope or a container.
