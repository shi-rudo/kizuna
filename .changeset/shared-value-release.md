---
"@shirudo/kizuna": patch
---

Fix the ownership and the cleanup order of shared values, and some errors at shutdown.

- A service that uses an alias is cleaned up before the owner of the value. Before, the order was wrong when the creation of the alias did not look up the key of the owner.
- The owner releases a value when its cleanup starts. If a creation used an object through a scope that ended, and then receives the same object from a pool again, it cleans the object up. Before, it counted as an alias, and nothing returned the object to the pool.
- A singleton Promise that stays pending no longer keeps the values of ended scopes in memory.
- An ignored rejection of a pending async service stays visible to the runtime after `dispose()`, as documented. Before, only a generic error of `dispose()` was visible.
- `disposeAsync({ signal })` rejects with a `TypeError` for a value that is not an `AbortSignal`, before it closes the container. A second call can then still clean up.
- `getAll()` returns transient values also when one of their factories closes the root, as `get()` does.
- A root container with `rootScopedServices: 'allow'` orders its scoped values by its own lookups, as a scope does.
- `get()` for a borrowed singleton throws a `ContainerDisposedError` when the borrower closes during the creation. Before, it returned the value.
- `disposeAsync()` plans its cleanup faster for a scope with many services in a container with many singletons.
