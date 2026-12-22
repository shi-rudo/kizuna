---
"@shirudo/kizuna": patch
---

The README states two limits of the type checks: a later `add*()` that widens a key is not checked against earlier consumers, and a factory alias of a registered thenable instance is typed `Promise` but returns the instance.
