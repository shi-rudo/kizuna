---
"@shirudo/kizuna": patch
---

`borrowSingletonFrom()` and the interface registrations check their arguments more strictly.

- A union of registered keys or tokens, such as `'primary' | 'replica'`, no longer compiles in `borrowSingletonFrom()`. The call borrows one key, but the registry type claimed all keys of the union. The error names this rule.
- A union of tokens, or a token with the key type `string`, no longer compiles in `registerSingletonInterface()`, `registerScopedInterface()`, and `registerTransientInterface()`, for the same reason.
- A source that is `null` or `undefined` throws a `SingletonBorrowError` with the reason `INCOMPATIBLE_SOURCE`. Before, it threw a `TypeError` without a code.
