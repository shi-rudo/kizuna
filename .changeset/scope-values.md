---
"@shirudo/kizuna": minor
---

A scope can now receive values when it starts, such as the current request or user.

- `declareScopeValue(token)` on the builder declares the key and the type of the value.
- `startScope({ values })` and `runInScope(work, { values })` pass the values. TypeScript reports a missing value and a value of another type.
- A missing key or a key that is not declared throws the new `InvalidScopeValuesError` (code `INVALID_SCOPE_VALUES`, fields `missing`, `unknown`, and `thenable`). So does a Promise or another thenable: await it first.
- The scope never cleans up a value that it received. A factory that creates a value, gives it to a scope, and returns it stays the owner.

A generic function that starts a scope needs a change, because its registry can declare values. Pass the options on:

```typescript
function start<TRegistry extends Record<string, any>>(
  container: ServiceContainer<TRegistry>,
  ...options: ScopeArguments<TRegistry>
) {
  return container.startScope(...options);
}
```
