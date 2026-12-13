---
"@shirudo/kizuna": patch
---

Follow-ups for the cleanup with an abort signal and for the factory docs.

- A service without cleanup work, for example one that was never resolved or whose value has no cleanup hook, no longer takes a slot of `maxAsyncDisposalConcurrency`. After an abort, such a service is no failure, also with a concurrency limit.
- The README and the skill reference no longer show a factory that returns the value of another registration. They say that a factory returns a new value: two registrations that own one value clean it up twice.
- The README says that cleanup order sees a lookup that a factory makes before it returns.
- `DisposalSignal`, the type of `DisposeAsyncOptions.signal`, is exported.
