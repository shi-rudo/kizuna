---
"@shirudo/kizuna": patch
---

Correct the cleanup of shared and late values in rare cases.

- An alias of a value that one member of a multi-registration owns is cleaned before that member only. Before, the other members could lose their cleanup order.
- A value whose factory disposes its own scope is cleaned once, also when a pending factory of the same scope returns it too.
- A scope that passes on a pending Promise of its root no longer waits for it at its disposal, and no longer hides an ignored rejection of it.
- A rejection that arrives while `disposeAsync()` waits for a consumer or a free slot goes to the `DisposalError`. Before, it could end the process first.
- When an abort ends the wait for a scope and the root closes, a later rejection of a cached Promise goes to the diagnostics listener.
- A pending singleton Promise also releases the values of ended scopes when a scoped factory returns that Promise.
- The package no longer contains type files that its entry does not use.
