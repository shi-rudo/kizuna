---
"@shirudo/kizuna": patch
---

Align the API summary and the evidence matrix with observed lookups and the abort signal.

- The README API summary shows `disposeAsync(options?: DisposeAsyncOptions)`.
- The evidence matrix separates validation edges, which come only from declared keys, from cleanup order, which also uses the lookups that a creation makes before it returns.
