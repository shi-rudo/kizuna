---
"@shirudo/kizuna": patch
---

A long chain that alternates `register*()` calls and `add*()` calls for one key no longer fails with TS2589 at about 95 pairs, if the services of that key have one common type.
