---
"@shirudo/kizuna": patch
---

Record the lookups of a transient factory for cleanup order.

- Before, a singleton or scoped service that declared a transient key and looked the transient value up only after its own creation could be cleaned up after what the transient value used. For example, a pool that the transient factory looked up without declaring it closed before the outbox that held the transient client.
- A transient factory that receives the container now records the keys that it resolves for its own registration when the creation succeeds, also inside the creation of another value. A consumer of the transient key is then cleaned before those keys.
- A transient that receives its declared dependencies records nothing, because its keys are edges already.
- A transient factory that receives the container takes about 10 to 20 ns longer per resolution.
