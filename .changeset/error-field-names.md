---
"@shirudo/kizuna": major
---

Errors, validation issues, and diagnostic events now use the same field names.

- `chain` is now `path` on `CircularDependencyError`, `CaptiveDependencyError`, and `ScopeRequiredError`.
- `key` is now `serviceKey` on `ServiceNotRegisteredError`, `RegistrationKindError`, `ServiceResolutionError`, `RegistrationConflictError`, `InvalidRegistrationError`, `SingletonBorrowError`, and `InvalidServiceKeyError`.
- `key` is now `serviceKey` on each entry of `pathSegments` in a validation issue.
- The `serviceKey` of `InvalidServiceKeyError` is the rejected value, which can have any type.

TypeScript reports each old name. In JavaScript, an old name is `undefined`. If your logs contain the fields of an error, their names change too.

The documentation now has a Compatibility section. It says what stays stable between versions and which changes a minor version can contain.
