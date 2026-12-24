---
"@shirudo/kizuna": patch
---

Export the types `ServiceLifetime` and `DisposalMode`. A project that emits declarations can now export a function whose inferred type contains `DisposalFailure.lifetime`, the `lifetime` of a diagnostic event, or `ContainerDisposedEvent.mode`.
