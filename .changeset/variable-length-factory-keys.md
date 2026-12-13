---
"@shirudo/kizuna": patch
---

A factory with injected dependencies now types each value as possibly `undefined` when its key array has no fixed length, such as `string[]`. Before, `registerSingletonFactory('report', keys, (value) => value)` with `keys: string[]` typed `value` as present, but an empty array gave `undefined` at runtime. A tuple, an inline array and an `as const` array keep their exact parameter types. A fixed element before a rest element also keeps its type. This applies to every `register*Factory()` and `add*Factory()` method.
