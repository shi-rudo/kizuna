---
"@shirudo/kizuna": patch
---

A scope is cleaned up in the order of its own lookups, also when another scope looked up the same registrations in the opposite direction. Before, the shared plan kept the edge of the registration that comes first, and a scope with the other direction cleaned up a dependency before its consumer. A scope that the shared plan does not fit now builds its own plan at its disposal, with its own lookups right after the declared edges; other scopes keep using the shared plan. A scope that is disposed after its root keeps the plan that the root had at its release.
