---
"@shirudo/kizuna": patch
---

Keep cached services safe when disposal starts during resolution.

- A scope leaves a singleton to its original owner even when an alias factory closes the scope or its Promise settles after synchronous disposal.
- `getAll()` throws `ContainerDisposedError` if a later transient closes the resolving container while the group holds cached services.
- A scope can still run `disposeAsync()` after a factory looks up a dependency and closes the root. Previously, cleanup could fail with an internal `TypeError` and skip the scope's hooks.
