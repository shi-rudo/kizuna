---
"@shirudo/kizuna": patch
---

Correct three rare cases of the cleanup.

- With `rootScopedServices: 'allow'`, the root cleans a singleton that uses an alias before the owner of the value. Before, the order was wrong when another scope looked up the same services in the opposite direction.
- When an abort ends the wait of a scope for a pending Promise and the root closes, the cleanup hook of the late value does not start. Before, it ran and could use a singleton that was already closed.
- A singleton Promise that stays pending no longer keeps the async dependencies and the containers of ended scopes in memory.
