---
"@shirudo/kizuna": major
---

Errors, validation issues, and diagnostic events now use the same field names.

- `chain` is now `path` on `CircularDependencyError`, `CaptiveDependencyError`, and `ScopeRequiredError`.
- `key` is now `serviceKey` on `ServiceNotRegisteredError`, `RegistrationKindError`, `ServiceResolutionError`, `RegistrationConflictError`, `InvalidRegistrationError`, and `SingletonBorrowError`.
- `InvalidServiceKeyError` keeps `key`, because it holds the rejected value, which can be any type.

The documentation now has a Compatibility section. It says what stays stable between versions and which changes a minor version can contain.
