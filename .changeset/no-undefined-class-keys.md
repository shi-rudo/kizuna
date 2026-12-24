---
"@shirudo/kizuna": patch
---

`undefined` in the key array of a class no longer compiles for an optional constructor parameter. The registration always threw an `InvalidServiceKeyError` for it. To skip an optional parameter, register a factory that passes `undefined` to the constructor. For the same reason, a key array with an optional element, such as `readonly ['log', 'clock'?]`, no longer compiles.
