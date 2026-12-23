# ADR-018: Run Work in a Scope

## Status

Accepted. Adds `runInScope()` to the container of ADR-003.

## Context

`startScope()` returns a scope that the caller must dispose. Two mistakes are easy to
make. A caller forgets the disposal, so connections stay open. Or a caller returns a
Promise without `await` from a block that disposes the scope, so the scope ends before
the work.

`await using` prevents the first mistake but not the second one. It also needs a
compiler or a runtime that supports the syntax.

## Decision

The root container and each scope have one more method:

```typescript
runInScope<T>(work: (scope: ServiceContainer<TRegistry>) => T): Promise<Awaited<T>>;
```

It starts a scope, awaits the work, and disposes the scope with `disposeAsync()`.

- If the work fails, the Promise rejects with the error of the work. A cleanup that
  also fails goes to the diagnostics listener as `UNAWAITED_CLEANUP_FAILED`.
- If only the cleanup fails, the Promise rejects with the `DisposalError`. The caller
  must not take a failed cleanup for a success.

There is no `stopScope()`. `disposeAsync()` already ends a scope, and `await using`
needs the standard names. "Stop" also suggests that running work stops, which is not
the case.

## Alternatives

- **Throw both errors in one `AggregateError`:** the caller then cannot test the type
  of the work error with `instanceof`.
- **Drop the cleanup error when the work fails:** a connection leak then stays hidden.
- **A function outside the container:** the caller needs one more import, and the
  function has no access to the diagnostics listener.

## Consequences

- `startScope()` stays for work that one function cannot hold, such as a middleware or
  a stream.
- The method belongs to the `ServiceContainer` interface. An object that implements the
  interface by hand needs it too. The method is therefore part of 1.0.
