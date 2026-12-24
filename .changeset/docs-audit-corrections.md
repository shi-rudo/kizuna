---
"@shirudo/kizuna": patch
---

Documentation corrections:

- The logging example for diagnostics keeps the reason of a failed cleanup. Before, pino wrote the `error` field as `{}`.
- An interface token works with `get()`, not with `getAll()`.
- The advice for `UNDECLARED_DEPENDENCY` names the case in which you must not declare the key: a singleton that reads a scoped value through its own scope.
- The error reference lists all build options that `InvalidBuildOptionsError` reports.
- The validation guide says that keys of `add*()` methods can form a cycle.
- The skill describes one scope for each server function call in TanStack Start, and its lifetime, migration, and testing references are correct.
- The `library_version` of the skill follows the package version.
