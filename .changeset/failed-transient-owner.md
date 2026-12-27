---
"@shirudo/kizuna": patch
---

A value keeps its owner when a transient factory resolves it from another scope and then throws. If a singleton or scoped factory caught that error and returned the value, the container cleaned it up, although the value belonged to the other scope or its caller.
