---
"@shirudo/kizuna": patch
---

Correct rare failures.

- If the application catches a call stack overflow during a resolution, the container stays usable. Before, a service could report a cycle with itself from then on, and with a diagnostics listener, a list of lookups could grow without a limit.
- If a factory throws a value that rejects `instanceof`, such as a revoked `Proxy`, the error is a `ServiceResolutionError` with that value as its cause.
- The message of a `ContainerValidationError` lists at most 20 issues. `issues` still has all of them. Before, one wrong lifetime below a long chain could give a message of several megabytes.
