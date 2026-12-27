# Lifecycle Guide

Every registration in Kizuna has one of three lifecycles. The lifecycle controls when instances are created, reused, and disposed.

## Quick reference

| Lifecycle | Instance creation | Sharing | Disposal | Use for |
| --- | --- | --- | --- | --- |
| Singleton | Lazy, on first `get()` | One instance forever | Instance cleanup runs when root container is disposed (see [Disposal behavior](#disposal-behavior) for sync vs async resolution rules) | DB pools, config, loggers |
| Scoped | Lazy, on first `get()` within scope | One per scope; the root container rejects it by default | Instance cleanup runs when scope is disposed (see [Disposal behavior](#disposal-behavior)) | Per-request state, transactions |
| Transient | Every `get()` call | Never shared | Not tracked | Values that no two consumers can share: stopwatches, builders, timestamps, UUIDs |

## Singleton

```typescript
const Cache = interfaceToken<ICache>()('cache');

new ContainerBuilder()
  .registerSingleton('logger', Logger)
  .registerSingletonInterface(Cache, RedisCache, ['logger'])
  .registerSingletonFactory('config', () => loadConfig())
```

- Created on first `get()`, cached forever.
- Shared across all scopes — `container.get('logger') === scope.get('logger')`.
- The disposal of the **root container** runs one cleanup hook of each singleton that it created. `disposeAsync()` takes the first of `[Symbol.asyncDispose]`, `[Symbol.dispose]` and `dispose()`. `dispose()` takes `[Symbol.dispose]`, then `dispose()`, then `[Symbol.asyncDispose]`.
- **Child scope disposal does NOT dispose singletons** — a scope uses the service wrapper of the root for a singleton and does not record it for disposal, so `dispose()` and `disposeAsync()` of a scope cannot clean up a singleton.
- After disposal, `get()` throws a `ContainerDisposedError`.

```typescript
const container = builder.build();
const pool = container.get('dbPool');

container.dispose(); // pool.dispose() is called automatically if it exists
// container.get('dbPool'); // throws: Cannot access services from a disposed container
```

## Scoped

```typescript
const Transaction = interfaceToken<ITransaction>()('tx');

new ContainerBuilder()
  .registerScoped('userService', UserService, ['logger'])
  .registerScopedInterface(Transaction, DbTransaction, ['pool'])
  .registerScopedFactory('requestId', () => crypto.randomUUID())
```

- Created on first `get()` within each scope, cached for that scope.
- Different scopes get different instances.
- Resolve it only from a scope. By default, the root container throws a
  `ScopeRequiredError` for a scoped key, for a transient service that needs a
  scoped service, and for a `getAll()` key with a scoped registration.
  `build({ rootScopedServices: 'allow' })` lets the root keep one value until
  the root is disposed. Every caller of the root shares that value.
- The disposal of a scope runs one cleanup hook of each value that the scope created, chosen as for a singleton. Always dispose scopes when done.
- After disposal, `get()` throws a `ContainerDisposedError`.

## Transient

```typescript
.registerTransient('commandHandler', CommandHandler, ['logger'])
.registerTransientFactory('timestamp', () => Date.now())
```

- Created fresh on every `get()` call. Never cached.
- Instances are not tracked by the lifecycle — the container does not hold references and cannot dispose them.
- After disposal, `get()` throws a `ContainerDisposedError`.

## Choosing the right lifecycle

```
Does it hold data of one request, or use a scoped service? ─── Yes ──→ Scoped
        │
        No
        │
Does each consumer need its own instance? ─── Yes ──→ Transient
        │
        No (shared state or no state)
        │
        Singleton
```

## Captive dependency trap

A **captive dependency** occurs when a long-lived service depends on a short-lived one. The long-lived service captures the first instance and holds it forever.

```typescript
// BUG: singleton captures the first scope's RequestContext
new ContainerBuilder()
  .registerScoped('requestContext', RequestContext)
  .registerSingleton('userService', UserService, ['requestContext'])
  .build();
```

`validate()` reports this as a captive dependency issue (singleton depending on scoped). `build()` runs this validation by default.

Kizuna also rejects the lookup during resolution. A singleton factory receives the singleton resolver of the root container, not the scope that asks for the singleton. That resolver throws a `CaptiveDependencyError` for a scoped key, also for a lookup that the factory does not declare and for a lookup after the creation of the singleton.

**Rule:** A service must not hold a service that ends before it.

| Depending service | Can depend on |
| --- | --- |
| Singleton | Singleton, Transient |
| Scoped | Singleton, Scoped, Transient |
| Transient | Singleton, Scoped, Transient |

A singleton or scoped service keeps the transient instance that it receives. That
instance then lives as long as its consumer.

A transient service that depends on a scoped service must come from a scope.
By default, the root container rejects it with a `ScopeRequiredError`.

## Factory return values

Both `SingletonLifecycle` and `ScopedLifecycle` use a boolean `_initialized` flag to track whether an instance has been created. This means **any return value is cached correctly** — including `null`, `undefined`, `0`, and `false`. There is no "null breaks caching" issue.

```typescript
// All of these work correctly — value is cached after first call
.registerSingletonFactory('maybeNull', () => null)      // cached as null
.registerSingletonFactory('maybeUndef', () => undefined) // cached as undefined
.registerSingletonFactory('zero', () => 0)               // cached as 0
```

## Disposal behavior

### Ownership

Kizuna cleans only values that it owns and tracks.

| Value | Cleanup owner |
|---|---|
| Singleton | The root container that registered it |
| Scoped | The scope that resolved it. With `rootScopedServices: 'allow'`, the root container owns the values that it resolved. |
| Transient | The caller. Kizuna does not track transient values. |
| Scope value | The caller. Kizuna never cleans it up. |
| Borrowed singleton | The source root container |

A child scope does not clean shared singletons. A borrower does not clean
borrowed values.

A singleton or scoped factory that returns an object created outside the
container owns that object's cleanup, for example a module-level pool, a
client that the application passes in, or the root container.
`registerScopedFactory('db', () => pool)` closes the shared pool when the
first scope ends. Register the object once as a singleton and depend on its
key. Or wrap it in an object without cleanup hooks. The holder helps only if
no singleton or scoped factory returns the bare object: a factory such as
`(holder) => holder.pool` owns the pool again and closes it. See
[common-mistakes.md](common-mistakes.md#high-returning-a-shared-object-from-a-singleton-or-scoped-factory).

A failed resolution does not clean up the transient values that it already
created, for example the earlier entries of a failed `getAll()` call or the
transient constructor dependencies of a service that fails. A transient
factory can return a shared value, so Kizuna does not dispose them. Register a
service that needs cleanup as singleton or scoped. A diagnostics listener
reports transient values with a cleanup hook as `DISPOSABLE_TRANSIENT`.

Kizuna does not track child scopes. Dispose each scope before its root
container. Dispose a scope only when nothing can still use its services: in
`finally`, after the work of the request has finished, never from a response
event. At shutdown, wait for the running requests and their scope disposals
before you dispose the root.
[scoping-and-middleware.md](scoping-and-middleware.md#shared-shutdown-helpers)
shows a drain helper. With borrowed singletons, use this shutdown order:

1. Child scopes
2. Borrower root containers
3. The source root container

### Choose the API

`disposeAsync()` is the default for application shutdown. It supports
synchronous hooks and waits for asynchronous hooks.

The `dispose()` method is suitable only when every owned value has synchronous
cleanup. It cannot wait for a Promise.

Call only one disposal API on a container. The first call marks the container
as disposed. A `disposeAsync()` call while the cleanup runs waits for it and
receives the same result or `DisposalError`. Disposal calls after the cleanup
has finished are no-ops. A cleanup hook must not wait for `disposeAsync()` of
its own container after an `await`. Such a hook waits for itself, and the
disposal never finishes.

### Hook selection

Each value uses at most one cleanup hook.

| Container API | Hook priority |
|---|---|
| `disposeAsync()` | `[Symbol.asyncDispose]` → `[Symbol.dispose]` → `dispose()` |
| `dispose()` | `[Symbol.dispose]` → `dispose()` → `[Symbol.asyncDispose]` |

The async API waits for the selected hook. If the sync API receives a Promise,
cleanup starts, but the API cannot wait for it. The `DisposalError` then
contains a `TypeError`.

`[Symbol.dispose]()` calls `dispose()`. `[Symbol.asyncDispose]()` calls
`disposeAsync()`. These symbols support `using` and `await using`:

```typescript
{
  await using scope = container.startScope();
  // ...use scope...
} // scope.disposeAsync() called automatically on block exit
```

`await using` requires TypeScript 5.2 or newer and a compatible runtime. On an
older runtime, use `try` and `finally` with `disposeAsync()`.

### Cleanup order

Kizuna gets cleanup order from declared registration dependencies. It cleans a
consumer before its dependencies.

For example, `UserService` can depend on `UserRepository`. The repository can
depend on `DatabasePool`. Kizuna cleans these values in this order:

1. `UserService`
2. `UserRepository`
3. `DatabasePool`

The async API starts a dependency after all its consumers finish cleanup.
Independent graph branches run in parallel. Their relative completion order is
not defined. By default, every independent asynchronous cleanup hook starts at
once. `build({ maxAsyncDisposalConcurrency: n })` runs at most `n` at once, also
in scopes.

Sync cleanup goes layer by layer. Inside a layer, the value that was created
last goes first. All services under a multi-registration key are part of the
graph.

Factory methods accept dependency keys before or after the factory. These keys
define cleanup order. A lookup that a singleton or scoped factory makes while it
creates its value also adds a graph edge, also through a transient service.
A lookup after an `await` in an `async` factory, or after the creation, adds
no edge. Pass such a key before the factory, or declare it after the factory.

### Promise factory values

Singleton and scoped factories can return Promises. The lifecycle stores an
observer Promise. All consumers share that stored Promise.

The stored Promise has the same result or rejection as the factory Promise. It
can have a different object identity.

Singleton and scoped factories normalize `PromiseLike<T>` to
`Promise<Awaited<T>>`. Transient factories keep their exact return type.

The async API waits for a stored Promise and cleans its resolved value. The
container does not track transient values or transient Promises.

If an active lifecycle stores a rejected Promise, it removes that Promise from
the cache. The next resolution invokes the factory again. Consumers must handle
the original rejection.

The retry creates only the service that rejected. A consumer in the key-array
form or the constructor form keeps the Promise that it received. A singleton
consumer holds a rejected Promise until the application restarts, also when
the dependency succeeds on a later `get()`. Make the consumer an `async`
factory that awaits the dependency, so a failed creation is retried as a
whole. Await several dependencies with `Promise.all()`, or a later rejection
can be unhandled:

```typescript
.registerSingletonFactory('db', async () => connect())
.registerSingletonFactory('repository', ['db'], async (db) => new Repository(await db))
```

Kizuna detects a cycle only while it creates a value. A cycle through lookups
after an `await` stays undetected: both Promises stay pending forever, and
`disposeAsync()` without a signal waits forever. Declare the keys, preferably
in the key-array form, so `build()` checks them, and give `disposeAsync()` a
signal at shutdown.

If the disposal of its container starts before the Promise settles, the
lifecycle keeps ownership. The async API reports a later rejection in its
`DisposalError`, also while the cleanup still waits for a consumer or a slot.

A caller that awaits such a Promise can receive a value that is already
cleaned up. This is a known limitation. The disposal waits for the same
Promise and then runs the cleanup hook. The caller can get the value before
the cleanup starts, while it runs, or after it has finished. This applies to a
scope and its scoped values, and to the root container and its singletons. A
`get()` call after the disposal started throws a `ContainerDisposedError`, but
a Promise from an earlier `get()` still fulfills. Dispose a scope only after
its handler has finished, and at shutdown wait for the running requests and
their scope disposals before you dispose the root
([shared shutdown helpers](scoping-and-middleware.md#shared-shutdown-helpers)).

### Errors and final state

Both APIs attempt every cleanup operation. They report all failures in one
`DisposalError`. Kizuna does not write cleanup errors to the console. A cleanup
failure that no caller waits for reaches a
[diagnostics listener](diagnostics.md).

The `errors` property contains the original errors. The `failures` property
identifies the service key, lifetime, cleanup operation, and original error.

`DisposalError` extends the JavaScript `AggregateError` class. It does not
represent a domain aggregate.

The container clears its internal maps before it reports errors. Later calls to
`get()`, `getAll()`, or `startScope()` throw
`"Cannot access services from a disposed container"`, and `runInScope()` rejects
with that error.

## Cost of startScope()

`startScope()` takes about the same time for every number of registrations. A
scope creates its own values on the first lookup of each key.
