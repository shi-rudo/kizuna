---
"@shirudo/kizuna": patch
---

Fix the ownership and the cleanup order of shared values, and some errors at shutdown.

- A service that uses an alias is cleaned up before the owner of the value. Before, the order was wrong when the creation of the alias did not look up the key of the owner.
- The owner releases a value when its cleanup starts. If a pool hands out the same object again, the registration that receives it next cleans it up. Before, that registration could count as an alias, and nothing returned the object to the pool.
- A singleton Promise that stays pending no longer keeps the values of ended scopes in memory.
- An ignored rejection of a pending async service stays visible to the runtime after `dispose()`, as documented. Before, only a generic error of `dispose()` was visible.
- `disposeAsync({ signal })` rejects with a `TypeError` for a value that is not an `AbortSignal`, before it closes the container. A second call can then still clean up.
- `getAll()` returns transient values also when one of their factories closes the root, as `get()` does.
- `disposeAsync()` of a scope plans its cleanup faster in a container with many registrations.
