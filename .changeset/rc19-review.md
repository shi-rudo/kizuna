---
"@shirudo/kizuna": patch
---

Correct a rejection that was reported twice, and three rare cases of the cleanup.

- When a container closes and its pending Promise rejects, only its `DisposalError` reports the rejection. Before, a scope or a borrower that returned the same Promise from a factory reported it to the runtime too, which could end the process during the shutdown.
- A rejection just before `disposeAsync()` is no longer lost when an alias passes the Promise on.
- With `rootScopedServices: 'allow'`, the root cleans a singleton that uses an alias before the owner of the value. Before, the order was wrong when another scope looked up the same services in the opposite direction.
- When an abort ends the wait of a scope for a pending Promise and the root closes, the cleanup hook of the late value does not start. Before, it ran and could use a singleton that was already closed.
- A singleton Promise that stays pending no longer keeps the async dependencies and the containers of scopes in memory that ended with `dispose()`.
