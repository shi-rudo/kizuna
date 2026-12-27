---
"@shirudo/kizuna": patch
---

Correct the owner of a value from another scope in three rare cases:

- A transient factory resolved the value and then threw. If a singleton or scoped factory caught that error and returned the value, the container cleaned it up, although it belonged to the other scope or its caller.
- An async factory returned the Promise of an open scope, and a pool gave that scope an object that the factory had already received from a scope that ended. The container cleaned up the object while the open scope used it.
- A factory read one object from the scope that owns it and from another scope that only had it, and then got the same object again from a pool. The container did not clean it up. Now the owner counts, in each order of the reads.
