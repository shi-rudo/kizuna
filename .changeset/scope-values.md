---
"@shirudo/kizuna": minor
---

A scope can now receive values when it starts, such as the current request or user.

- `declareScopeValue(token)` on the builder declares the key and the type of the value.
- `startScope({ values })` and `runInScope(work, { values })` pass the values. TypeScript reports a missing value and a value of another type.
- A missing key or a key that is not declared throws the new `InvalidScopeValuesError` (code `INVALID_SCOPE_VALUES`, fields `missing` and `unknown`).
- Kizuna never cleans up a value that a scope received.
