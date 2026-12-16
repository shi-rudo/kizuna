---
"@shirudo/kizuna": patch
---

A key array of a factory that names a key that is not registered above the registration now gives a type error that names it: `Key "database" is not registered above this registration`. Before, TypeScript reported an overload that did not fit, printed over the whole registry type. A constructor key that no registration above provides reports `Constructor parameter 0 needs a key registered above this registration with a matching type`. Valid registrations keep their inferred types and their key completions, and the runtime code does not change.
