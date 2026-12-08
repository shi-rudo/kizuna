---
"@shirudo/kizuna": minor
---

Order cleanup by the lookups that a factory makes while it creates its value.

- While a singleton or scoped value is created, each key that its factory or constructor resolves becomes a dependency for the cleanup order, also through a transient service. Before, only declared keys counted. A factory that called `container.get('pool')` without declaring it could have its pool closed first by `dispose()`, and `disposeAsync()` cleaned both at once.
- `disposeAsync()` still cleans independent services in parallel. Only a service that a creation looked up waits for its consumers.
- Only a lookup that succeeds adds an edge. A factory can catch a failed lookup, and that lookup adds nothing.
- Declared edges have priority. An observed edge that would close a cycle is dropped, so a lookup cannot undo a declared order.
- Inside a layer, `dispose()` now cleans the value that was created last first. Before, registration order decided. A scope uses the creation order of its own values. The failures in the `DisposalError` of `dispose()` follow this cleanup order. `disposeAsync()` still lists its failures in registration order.
- A lookup after an `await` in an `async` factory, or after the creation, adds no edge. Declare such a key after the factory, or inject it through the constructor.
- A resolution outside a creation costs only one more length check. A resolution inside a creation also collects its keys in a small set.
- A lookup counts for the creation that runs at that moment, also when other code makes it during that creation. When two observed edges would form a cycle, the edge of the registration that comes first in registration order stays.
