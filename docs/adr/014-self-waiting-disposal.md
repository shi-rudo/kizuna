# ADR-014: Self-Waiting Disposal

## Status

Accepted.

## Context

`disposeAsync()` waits for two kinds of work before it settles:

- The cached Promise of a singleton or scoped factory. `disposeAsync()` needs
  the resolved value to clean it up.
- A cleanup that already runs, when a second call arrives (ADR-012).

Because of this, two patterns wait for themselves:

1. An `async` factory awaits other work, then awaits `disposeAsync()` of its
   own container or scope. The disposal waits for the factory Promise. The
   factory Promise waits for the disposal.
2. A cleanup hook awaits other work, then awaits `disposeAsync()` of its own
   container or scope. The second call waits for the cleanup that runs. That
   cleanup waits for the hook.

In both patterns, no Promise settles, and the disposal never finishes. Before
release `1.0.0-rc.11`, the second pattern returned at once. At that time, a
second call did not wait for the cleanup that runs.

## Decision

Kizuna keeps both patterns as usage rules. It does not detect them, and it
reports no diagnostic event for them.

To detect the patterns, Kizuna must know which asynchronous operation calls
`disposeAsync()`. Only an asynchronous context gives this information, for
example `AsyncLocalStorage` in Node.js. Kizuna supports edge runtimes such as
workerd without `nodejs_compat`, and these runtimes do not provide it.

Without that context, each pattern looks like a correct use. A shutdown can
start while a factory still creates its value. A second caller can wait for a
cleanup that runs. A diagnostic event at these points also occurs for correct
code, so it does not identify the fault.

A timeout can report a disposal that takes a long time. It cannot tell a
disposal that waits for itself from a slow cleanup. Each application also needs
a different time limit. For these reasons, Kizuna does not use a timeout.

Revision 2026-12-08: the caller can pass its own limit as an abort signal,
`disposeAsync({ signal })`. Kizuna still has no built-in timeout. When the
signal aborts, the disposal gives each cleanup one more task to settle. Then
it stops waiting for each cleanup and factory Promise that has not settled,
records it as a failure with `signal.reason`, and goes on with the other
services. A cleanup keeps its slot of `maxAsyncDisposalConcurrency` until it
settles, so the limit still holds; a cleanup that still waits for a slot does
not start with the disposal. After an abort, the disposal starts no cleanup of a service whose
consumer cleanup it stopped waiting for, also not of the services below it: a
slow consumer may still write into them, and a closed pool would cut those
writes off. These services are failures. Revised on 2026-12-16: once that
consumer cleanup settles, the disposal cleans them up in the background, in
dependency order and within the concurrency limit, and reports a failure as
`UNAWAITED_CLEANUP_FAILED`. A cleanup that still waited for a slot at the
abort also starts later, when a slot frees, and its dependencies wait for it.
In a scope, late cleanups do not start once the root started its disposal,
and the root does not wait for a late cleanup that already runs. A borrower
counts its late cleanups to its lifetime, so its source must outlive them.
Before, these services stayed open for good, which leaked a pooled connection
for each request deadline on a scope disposal. A dependency whose
consumers settled still starts its cleanup. A cleanup that the disposal
stopped waiting for can run after the disposal settled. The caller chose to
stop waiting, so the disposal reports these services instead of waiting for
them. A limit around the call could only
stop waiting for the whole disposal. The signal also starts the cleanup of the
remaining services that have a free slot, and it names in the `DisposalError`
each service that did not settle.

Kizuna detects the one form that it can see. A cleanup hook can call
`disposeAsync()` of its own container while Kizuna starts the hook, before the
first `await` of the hook. Kizuna resolves this call at once (ADR-012).

Revision 2026-12-08: two hooks start outside of the start of the lifecycle
cleanup: the hook of a Promise value, after the Promise settles, and the hook
of a value that a factory returned after it disposed its own container.
Before, Kizuna did not detect a call from these hooks, and the disposal never
finished. A lifecycle now remembers its owner when its cleanup starts and
marks that owner again while such a hook starts. The cleanup of a late value
now runs in the turn of its lifecycle, not at once. The call resolves at once,
as for the hook of a plain value.

Only the owner of the lifecycle counts, not an outer container of a nested
disposal. Kizuna cannot tell whether the hook of the outer container waits for
the nested disposal. If it counted the outer container, a hook that only
started the nested disposal would let a call return before the outer cleanup
finished.

## Consequences

- The README describes both patterns and their correction in the section
  "When `disposeAsync()` never settles".
- An application that needs a time limit for its shutdown adds the limit around
  its own `disposeAsync()` call.
- The supported runtimes can get an asynchronous context in the future, for
  example through the TC39 AsyncContext proposal. Then Kizuna can detect both
  patterns, and the project reviews this decision again.
