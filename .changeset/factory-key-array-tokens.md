---
"@shirudo/kizuna": patch
---

An interface token in the key array of a factory gives the factory the service type of the token. Before, the value had the type `unknown`. This applies to all `register*Factory()` and `add*Factory()` methods.

```typescript
builder.registerSingletonFactory('report', [Clock], (clock) => clock.now());
```
