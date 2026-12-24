---
"@shirudo/kizuna": patch
---

Export the types `ServiceLifetime` and `DisposalMode`. A project that emits declarations can now export a function whose inferred type contains `DisposalFailure.lifetime`, the `lifetime` of a diagnostic event, or `ContainerDisposedEvent.mode`.

Also export the member types of `ValidationIssue`: `InvalidServiceKeyIssue`, `DisposedRegistrationIssue`, `MissingDependencyIssue`, `CaptiveDependencyIssue`, and `CircularDependencyIssue`. A function that returns only one kind of issue has such a type.
