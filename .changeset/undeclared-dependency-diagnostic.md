---
"@shirudo/kizuna": minor
---

Add the diagnostic event `UNDECLARED_DEPENDENCY` at the `warn` level. It reports a creation that resolved a key with a lookup of its own, while its registration does not declare that key. `build()` and `validate()` cannot check such a dependency. A root container and its scopes report each registration and key once, after a creation returned its value.
