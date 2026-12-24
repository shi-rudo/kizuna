---
"@shirudo/kizuna": patch
---

`borrowSingletonFrom()` checks its arguments more strictly.

- A union of registered keys or tokens, such as `'primary' | 'replica'`, no longer compiles. The call borrows one key, but the registry type claimed all keys of the union.
- A source that is `null` or `undefined` throws a `SingletonBorrowError` with the reason `INCOMPATIBLE_SOURCE`. Before, it threw a `TypeError` without a code.
