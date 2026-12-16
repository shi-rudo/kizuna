---
"@shirudo/kizuna": patch
---

A new lookup during a warm-up no longer makes the next disposal plan search the graph once for every lookup that creations made before. Only a lookup inside a cycle of the graph needs that search now. With 1,000 singletons that make 10 lookups each, the slowest scope disposal of the warm-up drops from about 320 ms to under 3 ms.
