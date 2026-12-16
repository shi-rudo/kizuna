---
"@shirudo/kizuna": patch
---

A new lookup during a warm-up no longer makes the next disposal plan search the graph once for every lookup that creations made before. Only a lookup that lies on a cycle of the declared keys and all lookups together still needs that search, and the search stays inside that cycle. With 1,000 singletons that make 10 lookups each, the slowest scope disposal of the warm-up drops from about 320 ms to under 3 ms.
