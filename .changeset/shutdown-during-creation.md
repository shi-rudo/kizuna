---
"@shirudo/kizuna": patch
---

Return no value when a shutdown starts while the value is created.

- A scoped factory that started the disposal of the root, for example with `root.dispose()` after it resolved a pool, still returned its value with the closed pool. The scope now throws a `ServiceResolutionError` whose cause is a `ContainerDisposedError`, for `get()` and `getAll()`. It keeps the value for its own cleanup.
- A diagnostics listener that disposed the container while it received `SERVICE_CREATED` made the resolution return `undefined` or an object that was already cleaned up. The resolution now throws a `ContainerDisposedError`, and the disposal cleans the value up once.
- A transient factory that disposes its own container or the root still gets its value, in a scope too: the caller owns a transient value.
