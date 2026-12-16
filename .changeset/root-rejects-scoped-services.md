---
"@shirudo/kizuna": major
---

The root container rejects a scoped service by default.

- Before, `root.get(scopedKey)`, a transient that the root resolved and that depended on a scoped service, and `root.getAll(key)` with a scoped member kept one scoped value in the root for its whole lifetime. Every caller of the root shared it, for example two background jobs shared one transaction, and the root released it only at shutdown.
- These resolutions now throw a `ScopeRequiredError` (`code: "SCOPE_REQUIRED"`; `chain` ends with the scoped key, or with the multi-registration key for `getAll()`). The root caches nothing. Resolve scoped services from a scope that `startScope()` creates.
- `build({ rootScopedServices: "allow" })` keeps the old behaviour. The default is `"reject"`.
