---
"@shirudo/kizuna": major
---

A scope stops resolving once its root starts its disposal, also for the services that it resolved before.

- Before, such a scope only stopped creating new services. It still returned the scoped and transient values that it had created, although they could hold a singleton that the root had already disposed.
- Now every `get()` and `getAll()` of a key in such a scope fails with a `ServiceResolutionError` whose cause is a `ContainerDisposedError`, as a first resolution already did. `startScope()` and `get(ServiceContainerToken)` of the scope throw the `ContainerDisposedError` itself.
- The scope can still dispose its services with `dispose()` or `disposeAsync()`. At shutdown, let the running requests dispose their scopes before you dispose the root container.
