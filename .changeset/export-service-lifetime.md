---
"@shirudo/kizuna": patch
---

Export the type `ServiceLifetime`. A project that emits declarations can now export a function whose inferred type contains `DisposalFailure.lifetime` or the `lifetime` of a diagnostic event.
