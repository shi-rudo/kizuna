---
"@shirudo/kizuna": patch
---

A value that a consumer returns from a dependency `Promise` is cleaned up once, also when that `Promise` got its own `then` method after its creation.
