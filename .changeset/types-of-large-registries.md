---
"@shirudo/kizuna": patch
---

Correct three types.

- A factory with a key array compiles below more than 315 registered keys. Before, TypeScript 5.4 and newer reported `TS2590: Expression produces a union type that is too complex to represent`.
- A root container fits a parameter of the type `ServiceContainer<Record<string, unknown>>`, as a scope does.
- For a key that is not registered, the error of `get()` in TypeScript 7 names the registered keys.
