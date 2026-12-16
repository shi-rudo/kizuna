---
"@shirudo/kizuna": patch
---

Fix two regressions in alias ownership and cleanup order.

- A scope that resolved a value of another scope during a creation no longer keeps it as held. If a pool later handed the same object to the scope's own registration, that registration treated it as an alias and never released it.
- The observed edges of transient registrations now come after those of created values in the disposal plan. Before, a transient edge that was registered earlier could displace an older edge that closed a cycle with it, and reverse the cleanup order.
