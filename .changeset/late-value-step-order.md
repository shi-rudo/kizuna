---
"@shirudo/kizuna": patch
---

Order a late value after its running lookups when a transient starts the disposal. Before, a transient that a singleton or scoped factory resolved could start `disposeAsync()` of its container. The late value of that factory was then cleaned up in parallel with what the transient had looked up, so its cleanup could use a closed pool. A plan that is built while a resolution step runs now counts the step's key and its lookups so far for the creation below it.
