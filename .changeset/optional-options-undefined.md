---
"@shirudo/kizuna": patch
---

The options of `build()`, `startScope()`, `runInScope()`, and `disposeAsync()` accept `undefined` in projects with `exactOptionalPropertyTypes`, for example `disposeAsync({ signal: settings.signal })`. At runtime, `undefined` already selected the default.
