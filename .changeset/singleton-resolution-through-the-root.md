---
"@shirudo/kizuna": major
---

Resolve each singleton through the root container, and reject a scoped service in a singleton.

- A singleton factory now receives the singleton resolver of the root container. Before, it received the container or scope that asked for the singleton first. A scope that resolved a singleton first then gave its own scoped values to the singleton, and the singleton kept them for all later scopes.
- The singleton resolver rejects a scoped service with the new `CaptiveDependencyError` (code `CAPTIVE_DEPENDENCY`, field `chain`). The rule applies in both validation modes, for lookups that a factory does not declare, for a lookup after an `await`, through `ServiceContainerToken`, through a transient service that the singleton resolves, and when the singleton keeps the resolver and uses it later.
- A singleton can start a scope for one operation with `startScope()` of its resolver, or it can receive the scoped value as a method parameter.
- A factory that resolves its own singleton again, also through another container of the same root, now gets a `CircularDependencyError` before the factory runs a second time. Before, the factory could run twice, and the root kept only one of the two values.
- `dispose()` and `disposeAsync()` on the parameter of a singleton factory now dispose the root container. Before, they disposed the scope that asked for the singleton first.
- A scope no longer holds a service wrapper for a singleton. The disposal of a scope cannot close or clean a singleton.
- `SERVICE_CREATED` reports `container: 'root'` for each singleton.
