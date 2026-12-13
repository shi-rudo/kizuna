---
"@shirudo/kizuna": patch
---

Keep cached services safe when disposal starts during resolution.

- A scope leaves a singleton to its original owner even when an alias factory closes the scope or its Promise settles after synchronous disposal.
- `getAll()` throws `ContainerDisposedError` if a later transient closes the resolving container while the group holds cached services. A failed lookup no longer changes cleanup order in other scopes.
- Kizuna handles Promise rejections from discarded groups and aliases that shutdown prevents it from returning.
- A scope can still run `disposeAsync()` in dependency order after a factory looks up a dependency and closes the root. Previously, cleanup could skip the scope's hooks or release a connection too early.
