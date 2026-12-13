---
"@shirudo/kizuna": patch
---

Keep the observed cleanup order when a factory starts `disposeAsync()` of its own container.

- A factory that looked up a pool and then started `disposeAsync()` of its container returned a late value, and the pool was cleaned up before that value. The disposal plan was built before the lookups of the running creation counted.
- The plan now takes the lookups that running creations made so far, for that plan only. The late value is cleaned up before the pool, for singletons and scoped services. Failed lookups still add nothing, and a creation that fails keeps no edge for later scopes.
