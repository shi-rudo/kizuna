---
"@shirudo/kizuna": patch
---

A key that is not registered above its registration now gives a type error that names it. A factory reports `Key "database" is not registered above this registration`, also in the form with a key array, where TypeScript reported an overload that did not fit before. A constructor key reports `Constructor parameter 0 needs a key registered above this registration with a matching type`. Valid registrations keep their inferred types, and the runtime code does not change.
