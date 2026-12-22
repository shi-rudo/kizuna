---
"@shirudo/kizuna": patch
---

An ignored rejection of a singleton, scoped, or borrowed factory `Promise` is visible to the runtime again, as the README states. The alias detection no longer attaches a handler to the `Promise` that the caller receives.

A resolution that fails before the factory receives its arguments observes the `Promise` values that it already resolved, so they do not end the process as unhandled rejections.
