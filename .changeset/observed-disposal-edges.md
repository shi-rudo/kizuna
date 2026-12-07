---
"@shirudo/kizuna": minor
---

Order cleanup by the lookups that a factory makes while it creates its value.

- While a singleton or scoped value is created, each key that its factory or constructor resolves becomes a dependency for the cleanup order, also through a transient service. Before, only declared keys counted. A factory that called `container.get('pool')` without declaring it could have its pool closed first by `dispose()`, and `disposeAsync()` cleaned both at once.
- `disposeAsync()` still cleans independent services in parallel. Only a service that a creation looked up waits for its consumers.
- Inside a layer, `dispose()` now cleans the value that was created last first. Before, registration order decided. A scope uses the creation order of its own values.
- A lookup after an `await` in an `async` factory, or after the creation, adds no edge. Declare such a key after the factory, or inject it through the constructor.
- A cached value resolves nothing, so a warm resolution costs only one more length check.
