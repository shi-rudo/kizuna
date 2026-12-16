---
"@shirudo/kizuna": patch
---

A scope is cleaned up in the order of its own lookups, also when another scope looked up the same registrations in the opposite direction first. Before, the shared plan kept the first direction, and every later scope of the other kind cleaned up a dependency before its consumer. A scope that the shared plan does not fit now builds its own plan at its disposal; other scopes keep using the shared plan.
