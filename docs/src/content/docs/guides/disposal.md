---
title: Disposal
description: Clean up the values that a container owns, in the right order and within a time limit.
---

Disposal closes the services that a container owns, for example a connection pool. For
this, a service needs a [cleanup hook](#cleanup-hooks), for example a `dispose()` method.

Kizuna cleans singleton and scoped values that the container owns. It does not
track transient values.

A container can [borrow](/kizuna/guides/modules-and-containers/#several-containers) a
singleton from another container. This page calls the first one the borrower and the
second one the source. Only the source cleans the borrowed singleton.

## When to dispose

You dispose a scope or a container, never a single service from it. Other services can
still use that service.

- **Dispose a scope** when its work is complete. This closes the scoped services of
  this scope. The singletons stay open.
- **Dispose the root container** once, when the application stops. This closes the
  singletons.

The situation decides which way is the best:

| Situation | Use |
| --- | --- |
| One function does all the work, for example a job, a message, or a script. | [`runInScope()`](/kizuna/guides/scopes/#run-work-in-a-scope) |
| A block of code needs a scope, and you do not want an extra function. | [`await using`](#await-using) |
| A request handler or a middleware needs its own handling of cleanup errors. | [`disposeAsync()` in `finally`](/kizuna/guides/scopes/#http-requests) |
| A response is a stream. | [`disposeAsync()` in `finally` of the stream](/kizuna/guides/scopes/#streaming-responses) |
| The application stops. | [`disposeAsync()` on the root container](/kizuna/guides/scopes/#shut-down-a-server), after all scopes |
| All cleanup hooks are synchronous, and the code cannot wait. | [`dispose()`](#choose-the-disposal-api) |
| A test is complete. | `disposeAsync()` in `afterEach`, or `dispose()` when all cleanup hooks are synchronous |

A short script also needs the disposal of its root container. An open database
connection can keep the process alive, and data in a buffer can get lost.

You dispose nothing in these cases:

- **Transient services:** the container does not track them. The code that gets the
  service closes it.
- **[Borrowed singletons](/kizuna/guides/modules-and-containers/#several-containers):**
  only the container that owns the singleton closes it.

## Transient values

If a resolution fails, Kizuna does not clean up the transient values that it
already created for it. Examples are the earlier entries of a failed
`getAll()` call and the transient constructor dependencies of a service that
fails. No caller receives these values, and Kizuna does not dispose them: a
transient factory can return a shared value, for example a singleton. Register
a service that needs cleanup as singleton or scoped. Its container then owns
the value and cleans it up, also after a failed resolution. A
[diagnostics listener](/kizuna/reference/diagnostics/) reports transient values with a cleanup
hook as `DISPOSABLE_TRANSIENT`.

## Shutdown order

Kizuna does not track the scopes that you start. The application must dispose each
scope before its root container. With borrowed singletons, use this shutdown order:

1. Scopes
2. Borrower root containers
3. The source root container

A [time limit](#limit-the-shutdown-time) can end the disposal of a borrower before
all of its cleanups ran. The borrower then cleans up the rest later, in the background. That cleanup
can still use the borrowed singletons. `disposeAsync()` does not wait for it, so
give it time before you dispose the source, or accept that these late cleanups
find the source closed.

Dispose the root container only after the running requests finish. After the
root starts its disposal, a scope cannot resolve a service anymore. It also
cannot resolve a service that it resolved before. Such a service can hold a
singleton that the root disposes. The scope then throws a
`ServiceResolutionError` whose cause is a `ContainerDisposedError`. The root can
also start its disposal while the scope creates a singleton or scoped value, for
example from a factory. Then the scope keeps the value for its own cleanup but
does not return it. A transient value still goes to the caller, who owns it.
`startScope()` and `ServiceContainerToken` of the scope throw the
`ContainerDisposedError` itself. The scope can still dispose its services. At
shutdown, stop accepting new requests and wait until the running requests
dispose their scopes. Then dispose the root container. [Shut down a
server](/kizuna/guides/scopes/#shut-down-a-server) shows these steps.

## Choose the disposal API

Choose one disposal API for each container.

`disposeAsync()` is the default for application shutdown. It supports
synchronous hooks and waits for asynchronous hooks.

The `dispose()` method is suitable only when every owned service has
synchronous cleanup. It cannot wait for a Promise.

```typescript
class DatabasePool {
  async dispose() {
    await this.pool.end(); // async cleanup
  }
}

const container = new ContainerBuilder()
  .registerSingleton('Pool', DatabasePool)
  .build();

try {
  // ...use the container...
} finally {
  await container.disposeAsync();
}
```

### `await using`

With `await using`, JavaScript disposes the scope at the end of the block, also
after an error:

```typescript
{
  await using scope = container.startScope();
  // ...use the scope...
} // JavaScript calls scope[Symbol.asyncDispose]() at block exit
```

If the cleanup fails, the block throws the error, also when your work succeeded. If
the caller must get the result of the work, call `disposeAsync()` in `finally`
and handle its error there.

### Cleanup hooks

Each value uses at most one cleanup hook. Kizuna selects the hook from this
priority order:

| Container API | Hook priority |
|---|---|
| `disposeAsync()` | `[Symbol.asyncDispose]` → `[Symbol.dispose]` → `dispose()` |
| `dispose()` | `[Symbol.dispose]` → `dispose()` → `[Symbol.asyncDispose]` |

The async API waits for the selected hook. If the sync API receives a Promise,
cleanup starts, but the API cannot wait for it. Kizuna then reports a
`TypeError` in the `DisposalError`.

## Cleanup order

Kizuna gets cleanup order from the dependencies of each registration. It cleans
a consumer before its dependencies. A dependency is a declared key or a key
that the creation of a value resolved.

For example, `UserService` can depend on `UserRepository`. The repository can
depend on `DatabasePool`. Kizuna cleans these values in this order:

1. `UserService`
2. `UserRepository`
3. `DatabasePool`

The dependencies form a graph: each service points to the services that it needs.
`disposeAsync()` cleans services that do not depend on each other at the same time.
Kizuna does not define which of them finishes first. All services under a multi-registration
key are part of the graph.

`dispose()` cleans the graph layer by layer. The first layer has the services that no
other service needs. Inside a layer, it cleans the newest value first.

### Limit parallel cleanups

By default, all independent asynchronous cleanup hooks start at the same time.
You can limit how many run at the same time, also in scopes. For example, use
`build({ maxAsyncDisposalConcurrency: 4 })` to stay below the connection limit
of a database. The limit applies to each disposal call, so two disposals that
run at the same time can each use it. The value must be a positive integer. The
other hooks wait in the order in which their services become ready for cleanup.
A dependency still starts its cleanup only after its consumers. A low limit
makes shutdown take longer when many hooks are slow, so keep it within the time
that your platform allows for a shutdown.

### Dependencies of factories

The dependency keys of a factory registration define validation edges and
cleanup order. Put them before a factory that receives the values, or after a
factory that receives the container.

Kizuna also records each key that a singleton or scoped factory resolves while
it creates its value, also through a transient service. A factory that calls
`container.get('DatabasePool')` before it returns therefore gets the same
cleanup order as a declared dependency. Kizuna records a key only when it
creates a value, so a resolution outside a creation costs a length check and
a field read more. A lookup counts for the creation that runs at that moment, also when
other code makes it during that creation.

A transient factory that receives the container records its lookups too, for its
own registration, whenever it creates a value. The keys become dependencies of
the transient registration. Kizuna then cleans a consumer that declares the
transient key before the services that the transient value uses. This also
applies to a consumer that looks the value up only after its own creation. The
exceptions are cycles. The plan drops an edge of the transient if that edge
closes a cycle with a declared edge. It also drops the edge if it closes a cycle
with an observed edge of a singleton or scoped registration.

All scopes share the edges. Two scopes can look up in opposite directions. For
example, `uow` looks up `auditLog` in one scope, and `auditLog` looks up `uow`
in another. The shared plan then keeps the edge of the registration that comes
first. A scope that the shared plan does not fit builds its own plan at its
disposal. Its own lookups, also those of a creation that still runs, come right
after the declared edges, in registration order, so declared edges still win.
Each scope is therefore cleaned in the order of its own lookups. The root does
the same for the values that it created. If you dispose
a scope after its root, the scope keeps the plan that the root had at its
release.

### Lookups that Kizuna cannot see

Kizuna cannot see two kinds of lookup:

- A lookup after an `await` in an `async` factory.
- A lookup after the creation, for example by a singleton that keeps the
  container and resolves a service later.

For these lookups, pass the key before the factory, or declare it after the
factory. Declared keys also define validation edges, and they have priority:
Kizuna drops an observed edge that closes a cycle with them. A lookup that fails
adds no edge, also when the factory catches its error.

```typescript
.registerSingletonFactory(
  'UserRepository',
  ['DatabasePool'],
  (pool) => new UserRepository(pool),
)
```

An undeclared locator lookup stays invisible to graph validation. Declare each
fixed lookup that affects lifetimes.

## Promise factories

Singleton and scoped factories can return Promises. The async API waits for a
stored Promise and cleans its resolved value. The container does not track
transient values or transient Promises. A caller that still awaits a stored
singleton or scoped Promise can receive its value after the cleanup of that
value. Read [Promise values](/kizuna/guides/factories/#promise-values).

## Errors and final state

Both methods attempt all cleanup operations. If one or more operations fail,
`dispose()` throws a `DisposalError`. The `disposeAsync()` method rejects with
the same error type. The `errors` property contains the original errors. Kizuna
does not write these errors to the console.

For errors that a container throws, the `failures` property adds the service
key, lifetime, and cleanup operation. This context identifies the service that
failed.

`DisposalError` extends the JavaScript `AggregateError` class. It reports
multiple cleanup errors and does not represent a domain aggregate.

### Calls after the disposal started

The container clears its internal state before it reports errors. Later calls to
`get()`, `getAll()`, or `startScope()` fail, and `runInScope()` rejects. A
`disposeAsync()` call while the cleanup still runs waits for it and receives the same result: it resolves, or it
rejects with the same `DisposalError`. A disposal call after the end of the
cleanup has no effect. A `dispose()` call while `disposeAsync()` still runs
throws a `DisposalInProgressError`: the synchronous call cannot wait for that
cleanup, so it cannot report it as finished. Await the running `disposeAsync()`
call instead. A cleanup hook that calls `dispose()` before its first `await`
gets no error. After that `await`, the call fails the disposal with this error
in its `DisposalError`. A cleanup hook of the same container belongs to the
running cleanup and needs no disposal call. Do not await `disposeAsync()` there
either: the hook then waits for itself.

### Calls from a cleanup hook

A cleanup hook can call `disposeAsync()` of its own container or scope before
its first `await`. That call resolves immediately. This also applies to the hook
of a Promise value: Kizuna starts that hook after the Promise settles, and the
rule counts from that start. The rule covers the container or scope that owns
the hook, not another container whose disposal waits for this one. After an
`await`, the hook must not wait for `disposeAsync()` of its own container or
scope. Such a hook waits for itself, and the disposal never finishes.

## When `disposeAsync()` never settles

`disposeAsync()` waits for the Promise of an `async` factory. It also waits for
a cleanup that already runs. If the factory or the cleanup hook waits for this
disposal, no Promise settles. Kizuna cannot detect this after an `await`.
[ADR-014](https://github.com/shi-rudo/kizuna/blob/main/docs/adr/014-self-waiting-disposal.md) gives the reasons.

Look for these two patterns:

1. An `async` factory awaits other work. Then it awaits `disposeAsync()` of its
   own container or scope.
2. A cleanup hook awaits other work. Then it awaits `disposeAsync()` of its own
   container or scope.

```typescript
// Pattern 1: the factory waits for the disposal,
// and the disposal waits for the factory Promise.
.registerSingletonFactory('connection', async (container) => {
  const connection = await connect();
  if (!connection.ready) {
    await container.disposeAsync();
  }
  return connection;
})

// Pattern 2: the hook waits for the disposal,
// and the disposal waits for the hook.
.registerScopedFactory('session', (container) => ({
  async [Symbol.asyncDispose]() {
    await flushSession();
    await container.disposeAsync();
  },
}))
```

To correct pattern 1, throw an error from the factory. Then let the caller of
`get()` dispose the container.

To correct pattern 2, remove the `disposeAsync()` call from the hook. The
disposal that runs the hook already disposes the container or scope.

## Limit the shutdown time

Most platforms give a process only some seconds for its shutdown. To set a time
limit, pass an `AbortSignal`. This is a standard object that tells running work to
stop. It aborts when you call `abort()` on its `AbortController`:

```typescript
const controller = new AbortController();
const timer = setTimeout(() => controller.abort(new Error('shutdown timeout')), 10_000);
try {
  await container.disposeAsync({ signal: controller.signal });
} finally {
  clearTimeout(timer);
}
```

Use a `setTimeout()` timer for the deadline, and clear it in `finally`. An
`AbortSignal.timeout()` timer does not keep the process alive, so a stuck
cleanup can end the process before the deadline without an error.

When the signal aborts, `disposeAsync()` gives each cleanup one more task to
settle. Then it stops waiting for each cleanup and factory Promise that is not
settled. Each of them becomes a failure with `signal.reason` in the
`DisposalError`. A service with nothing left to clean up is no failure. The
disposal goes on with the other services and starts their cleanup, and
`maxAsyncDisposalConcurrency` still holds: a cleanup keeps its slot until it
settles. A cleanup that still waits for a slot when the wait for it ends is a
failure too. It starts later, in the background, when a slot becomes free. A
cleanup that fails after the abort goes to the diagnostics listener as
`UNAWAITED_CLEANUP_FAILED`. Without a listener, Kizuna drops that failure.

### Cleanups after an abort

After an abort, Kizuna stops waiting for a running consumer cleanup. While that
cleanup still runs, Kizuna does not start the cleanup of the services that the
consumer uses, nor of the services below them. The consumer can still use them,
for example to flush data into a pool. Each of them with cleanup work is a
failure with `signal.reason`. When the consumer cleanup settles, Kizuna cleans
them up in the background, in dependency order and within
`maxAsyncDisposalConcurrency`. `disposeAsync()` does not wait for this, and a
failure goes to the diagnostics listener as `UNAWAITED_CLEANUP_FAILED`. The same
holds below a consumer cleanup that still waited for a slot at the abort: it
starts later, so its dependencies wait for it. A consumer cleanup that never
settles keeps them open, and a late cleanup that never settles keeps its slot,
like any other cleanup. After the root starts its disposal, late cleanups in a
scope do not start, because the singletons below them can already be closed. The
root does not wait for a late cleanup that already runs. The late cleanups of a
borrower count to its lifetime, so the source must outlive them too. A
dependency whose consumers settled still starts its cleanup. A cleanup that
Kizuna stopped waiting for can still run after `disposeAsync()` settled, and a
later `dispose()` or `disposeAsync()` call does not wait for it. The extra task
is a timer of 0 milliseconds, so a test with fake timers advances the timers to
let the disposal settle. If a later `disposeAsync()` call has its own signal and
that signal aborts, the call stops its own wait. It rejects with its
`signal.reason`, and the running disposal continues. The signal does not tell a
disposal that waits for itself from a slow cleanup, but the shutdown ends, and
the error names the services.

## Do and don't

| Do | Don't |
| --- | --- |
| Use [`disposeAsync()`](#choose-the-disposal-api) by default. | Use `dispose()` when a service has asynchronous cleanup. It throws a `DisposalError`. |
| Dispose [scopes first, then the root](#shutdown-order). | Dispose the root while requests still run. |
| [Declare the keys](#lookups-that-kizuna-cannot-see) that a factory looks up after an `await`. | Expect the right cleanup order for a lookup that Kizuna cannot see. |
| Throw an error when an `async` factory fails. | Await `disposeAsync()` of the same container [in its factory or cleanup hook](#when-disposeasync-never-settles). It never settles. |
| Pass a signal to [limit the shutdown time](#limit-the-shutdown-time). | Use `AbortSignal.timeout()` for the limit. Its timer does not keep the process alive. |
