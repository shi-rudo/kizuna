---
"@shirudo/kizuna": patch
---

- `ServiceContainerToken` is now the same symbol in all loaded copies of the package, for example the ESM and the CommonJS build. As a registered symbol, it cannot be a `WeakMap` key.
- `getAll()` with a key that is not a string throws an `InvalidServiceKeyError`, as `get()` does. It converted the key before.
- A factory error that cannot be converted to a string is now the `cause` of the `ServiceResolutionError`.
- The `typescript` peer dependency is optional, so a JavaScript project does not install it.
