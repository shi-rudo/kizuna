---
"@shirudo/kizuna": patch
---

Correct the owner of a value that a factory gives to a scope with `startScope({ values })`.

- A value that a service of another scope owns is cleaned up once, also when the factory gives it to a scope and then returns it. Before, the cleanup ran twice.
- A factory that creates a value, gives it to a scope, and returns the Promise of an async service that passes the value on, stays the owner. Before, no container cleaned the value up.

A container with a declared scope value now fits a parameter of the type `RootServiceContainer<Record<string, unknown>>`.
