---
title: Factories
description: Create services with functions, inject their dependencies, and work with Promise values.
---

## Register a factory

Use a factory for a service that needs its own setup, a condition, or a value
that is not a class instance:

```typescript
const container = new ContainerBuilder()
  .registerSingleton('Logger', Logger)
  
  // Factory returning objects. It receives the Logger service.
  .registerSingletonFactory('Config', ['Logger'], (logger) => {
    logger.log('Loading configuration...'); // logger: Logger ✨
    
    return {
      environment: process.env.NODE_ENV || 'development',
      database: { url: 'postgresql://localhost:5432/app' },
      features: { analytics: true }
    };
  })
  
  // Factory returning primitives
  .registerSingletonFactory('MaxRetries', () => 3)
  .registerSingletonFactory('SupportedLanguages', () => ['en', 'es', 'fr', 'de'])
  
  // Factory returning functions
  .registerSingletonFactory('Validator', () => ({
    email: (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value),
    required: (value: unknown) => value != null && value !== ''
  }))
  
  .build();

const config = container.get('Config');     // Type: inferred from factory return! ✨
const maxRetries = container.get('MaxRetries'); // Type: number ✨
const validator = container.get('Validator');   // Type: validation functions object ✨
```

## Dependencies

Put the dependency keys before the factory. This is the recommended form. The
factory receives the resolved values in the same order. It does not receive
the container.

```typescript
const container = new ContainerBuilder()
  .registerSingleton('bookingRepository', BookingRepository)
  .registerSingleton('paymentGateway', PaymentGateway)
  .registerSingletonFactory(
    'bookingService',
    ['bookingRepository', 'paymentGateway'],
    (repository, gateway) => new BookingService(repository, gateway),
  )
  .build();
```

TypeScript gets each parameter type from its key. An unknown key or a wrong
parameter type does not compile. An [interface
token](/kizuna/guides/service-registration/#interface-tokens) also works as a key. A
multi-registration key gives an array of its services. A Promise factory dependency gives its Promise. A consumer that
keeps this Promise does not see a later retry. Read
[Promise values](/kizuna/guides/factories/#promise-values).

If a parameter type does not fit its key, the TypeScript message can be misleading. It
then says that the key array is not a factory that receives the container. The key
array is correct in this case. Compare the type of each parameter with its key.

Keep the key array a tuple. A tuple is an array for which TypeScript knows each
entry. Write the array directly in the call, or add `as const` to it.
If the array has no fixed length, such as `string[]`, each value can be
`undefined`. The reason is that the array can have fewer keys than the factory
has parameters.

The keys are declared dependencies, the same as constructor dependencies.
`validate()` and `build()` report a missing key, a cycle, and a captive
dependency. In a cycle, services need each other. A captive dependency is a scoped
service that a singleton holds. Cleanup order also uses the keys. The form works for every
`register*Factory()` and `add*Factory()` method.

### Look up dependencies in the container

A factory can also receive the container and look up its dependencies. Use
this form when the factory picks a key at runtime. Kizuna does not inspect the
factory body, so list each fixed lookup key after the factory:

```typescript
.registerSingletonFactory(
  'paymentGateway',
  (container) => {
    const settings = container.get('settings');
    const client = container.get(
      settings.region === 'eu' ? 'euHttpClient' : 'usHttpClient',
    );
    return new PaymentGateway(client);
  },
  'settings',
)
```

Here `settings` is the only fixed key. The client key depends on a value at
runtime, so validation cannot see it. Cleanup order sees a lookup that the
factory makes before it returns, but not one after an `await` or after the
creation.

A lookup that is not in this list stays invisible to graph validation.

## Shared values and ownership

A factory can return a value that a singleton or scoped registration already
holds. Examples are `registerScopedFactory('db', ['pool'], (pool) => pool)`, a
factory that returns `container.get('pool')`, and an `async` factory that
returns it after an `await`. Such a value is an alias: the registration that
holds it owns it and cleans it up, and the alias cleans up nothing. A scope
therefore never closes a singleton that the root owns. The same is true for a
[borrowed](/kizuna/guides/modules-and-containers/#several-containers) singleton,
which belongs to another container.

Kizuna compares the returned object with the values that the singleton,
scoped, and borrowed services of the resolving container hold. A scope also
compares it with the values that its root holds. For an `async` factory, the
returned Promise and its settled value count.

A transient value has no other owner, so the registration that returns it cleans
it up. A singleton or scoped value that the creation resolved through any
container of the same root, also through another scope, is an alias too, except
an object that the creation itself passed to that scope. Any other value belongs to the registration that returns it. Examples are a
module-level object, an element of another value, and a value from another root.
The same applies to a value of another scope that the factory got after an
`await`. Within one container, the first registration that returns such a value
owns it, and the others are aliases.

### When the owner releases a value

The owner releases a value when it starts the cleanup of that value. This is important
for an object that a pool hands out again:

- If another scope receives the object, that scope owns it.
- If a pending factory of the same container receives the object, the value stays an alias. The
  container then does not clean it up again, and the pool does not get it back. Such a
  factory must not wait for an object that its own container gives back.
- A value that the caller passed to a scope stays with the caller, also after the scope
  ended. If a factory read it from that scope and then gets it again from a pool, the
  container does not clean it up. The same applies if the factory read the value only from
  a scope that itself got it from another scope: the container then does not know the
  owner and cannot see that the owner released the value.

Do not return a value of another scope that has ended, or that ends while a Promise of the
value is pending. For Kizuna, this value looks like an object that a pool handed out again,
so Kizuna cleans it up a second time.

### Cleanup order of an alias

Kizuna cleans up a service that uses an alias before it cleans up the owner of the
value. The same applies to a service that gets the shared object from a transient
registration, if the owner already holds the object at that time.

If the transient factory does not look up the key of the owner, Kizuna does not know the
owner in these cases:

- The owner receives the object only after the transient registration returned it. This
  depends on which service the application resolves first.
- The transient factory returns a Promise of the shared object. Kizuna does not wait for a
  transient Promise, because that would hide a rejection that nobody handles.
- The transient factory returns a new object that contains the shared object.

To get the correct order in every case, declare the key of the owner too, for each service
that uses such a transient service.

### Objects from outside the container

The ownership rule also applies to an object that exists outside the container.
Examples are a module-level pool, a client that the application passes in, and
the root container itself. A singleton or scoped factory that returns such an
object owns its cleanup:

```typescript
const pool = createPool(); // created outside the container

// Wrong: each scope owns the shared pool.
.registerScopedFactory('db', () => pool)
```

Here the first scope that ends closes the shared pool. Later scopes receive
the closed pool and close it again. In the same way, a scoped factory that
returns the root container disposes the root when its scope ends.

To avoid this, register the shared object once as a singleton, and let other
registrations depend on its key. The root container then cleans it up once,
at shutdown, and the scoped registration is an alias:

```typescript
.registerSingletonFactory('pool', () => pool)
.registerScopedFactory('db', ['pool'], (pool) => pool)
```

### Keep an object out of the cleanup

If the container must not clean up the object at all, wrap it in an object
without cleanup hooks. An example is
`registerSingletonFactory('poolHolder', () => ({ pool }))`. The holder helps
only if no singleton or scoped factory returns the bare object. Consumers keep
the holder, or keep the object inside their own value. A factory such as
`registerScopedFactory('db', ['poolHolder'], (holder) => holder.pool)` returns
the bare pool again, so that registration owns the pool and closes it. In that
case, register the object once as a singleton and depend on its key, as above.

Kizuna does not look into an object. If a factory reads a value of another scope from a
property, for example `scope.get('repository').connection`, it gets an object without a
known owner. If a singleton or scoped factory returns that object, two registrations
clean it up. Resolve the value with its own key instead: `scope.get('connection')`.

## The container that a factory receives

A factory in the container form receives a container. A scoped or transient
factory receives the container or scope that resolves the service. A singleton
factory receives the singleton resolver of the root container. It receives the
same resolver from the root container and from each scope, whichever of them
resolves the singleton first. A factory with a key array receives values that
the same container resolves.

The singleton resolver resolves singleton and transient services. It rejects a
scoped service with a `CaptiveDependencyError`. This rule also applies when the
singleton keeps the resolver and uses it later, or uses it after an `await`. It
also applies to lookups through `ServiceContainerToken` and through a transient
service that the singleton resolves. Its `startScope()`, `dispose()`, and
`disposeAsync()` methods act on the root container.

```typescript
const container = new ContainerBuilder()
  .registerScopedFactory('RequestContext', () => new RequestContext())
  .registerSingletonFactory('OrderService', (container) =>
    // Throws CaptiveDependencyError: a singleton cannot hold a scoped value.
    new OrderService(container.get('RequestContext')),
  )
  .build();
```

A singleton that needs a scoped value for one operation starts a scope for
that operation, or it receives the value as a method parameter. A lookup through
such a scope is not a dependency of the singleton, so it raises no
`CaptiveDependencyError`. This is the way to write, for example, a job runner.

## Optional services

A registry is one chain of calls, so an `if` cannot wrap one registration.
Register the service always, and let its factory return `undefined` when the
feature is off. `undefined` is a valid value and dependency, and the type of the
key is `Mailer | undefined`, so each consumer handles both cases.

```typescript
const container = new ContainerBuilder()
  .registerSingletonFactory('Mailer', () =>
    process.env.SMTP_URL ? new Mailer(process.env.SMTP_URL) : undefined,
  )
  .build();

container.get('Mailer')?.send(message);
```

## Promise values

Factory methods are synchronous container operations. An `async` factory returns
a `Promise`. For a singleton or scoped service, Kizuna wraps this value in an
observer `Promise` and caches it while it is pending or fulfilled.

All consumers share the stored `Promise`. It has the same result or rejection as
the factory `Promise`, but it can have a different object identity.

For singleton and scoped factories, TypeScript normalizes a `PromiseLike<T>`
result to `Promise<Awaited<T>>`. Custom properties from a Promise subclass or a
thenable are not available on the stored Promise. A thenable is an object
with a `then` method that is not a Promise. Transient factories return their exact
factory value.

### Values with a `then` method

An instance of a registered class is not a Promise, so Kizuna returns it as it
is. This also applies when its class has a `then` method, for example a lazy
query. Kizuna does not call that `then`, also not when another registration
returns the instance, and the caller can still await it. The Promise handling
stays for an instance of a class that extends `Promise`. It also stays when a
constructor returns something other than an instance of its class, for example a
Promise.

The types cannot show one case. A factory that returns such a registered
thenable instance has the type `Promise`, but `get()` returns the instance.
`await` and `then()` work. `catch()`, `finally()`, and `instanceof Promise` do
not.

For singleton and scoped factories, Kizuna treats every other result with a
`then` method as a Promise. If that method is not the one of a `PromiseLike`,
the result keeps its type, although `get()` returns a `Promise`. Do not give a
service that such a factory returns a method with this name.

`get()` does not await the `Promise`. Each consumer must await the returned
value. `disposeAsync()` waits for a stored singleton or scoped `Promise`. It then
cleans the resolved value with the standard cleanup-hook priority.

### Rejections and retries

If a stored `Promise` rejects before its container starts disposal,
Kizuna removes it from the cache.
The next `get()` call invokes the factory again. Kizuna does not retry
automatically. The stored `Promise` rethrows the original rejection. Consumers
must handle it. An ignored rejection remains visible to the runtime.

### Failed resolutions

A resolution can fail after it received the `Promise` of an `async` dependency,
for example when a later factory throws. The caller gets that error. If nothing
received the `Promise` outside failed resolutions, Kizuna handles it, so it does
not end the process. The next `get()` then returns a new `Promise` for the same
value, and an ignored rejection of it is visible. Kizuna cannot see where code
keeps a `Promise`. If a factory stores one and then throws, the stored `Promise`
is handled and differs from the next one. A transient factory that returns a
shared `Promise` gets the same treatment. Kizuna does not look into a value: a
`Promise` inside an array or an object stays yours. All this applies to a
factory that throws synchronously, with declared dependencies or with its own
`get()` calls. An `async` factory never does: it must handle what it looked up
before it throws. A `Promise` that an alias returns too counts as handled. If
only failed resolutions received the alias, an ignored rejection of the first
`Promise` is not visible either.

While an `async` dependency is pending, each failed resolution that received it
and each later lookup of it add one `Promise`. Kizuna releases them when the
dependency settles.

### Consumers of an async service

A retry creates only the service that rejected. A consumer that received the
Promise as a dependency keeps it, in the key-array form and in the constructor
form. A singleton consumer holds the rejected Promise until the application
restarts, also when a later `get()` of the dependency succeeds. A scoped
consumer holds it until its scope ends.

Make the consumer of an `async` dependency an `async` factory that awaits the
dependency. A failed creation then rejects the consumer too, and the next
`get()` of the consumer retries the whole creation. For several dependencies,
await them together with `Promise.all()`. If you await them one after the other,
a later one can reject before the factory handles it. That rejection is
unhandled.

```typescript
// Wrong: the repository keeps the first Promise of 'db', also a rejected one.
class Repository {
  constructor(private readonly db: Promise<Database>) {}
}

.registerSingletonFactory('db', async () => connect())
.registerSingleton('repository', Repository, ['db'])
```

```typescript
// Correct: a failed connection rejects the repository too.
// The next get('repository') calls connect() again.
class Repository {
  constructor(private readonly db: Database) {}
}

.registerSingletonFactory('db', async () => connect())
.registerSingletonFactory('repository', ['db'], async (db) => new Repository(await db))
```

### Disposal while a Promise is pending

If disposal starts while a `Promise` is pending, the container keeps ownership.
`disposeAsync()` reports a later rejection in its `DisposalError`. This also
applies when the rejection arrives while the cleanup still waits for a consumer
or for a free slot. An alias of the `Promise` in another container does not
report it again. If only the container of the alias closes, an ignored rejection
stays visible to the runtime. The `DisposalError` arrives when the disposal
settles. If a cleanup hook never settles, you do not see the rejection, so
[limit the shutdown time](/kizuna/guides/disposal/#limit-the-shutdown-time).

A caller that awaits such a Promise can receive a value that is already cleaned
up. This is a known limitation. The disposal waits for the same Promise as the
caller, and then it runs the cleanup hook of the value. Kizuna does not order
the continuation of the caller against that cleanup. The caller can receive the
value before the cleanup starts, while the cleanup runs, or after it finishes.
This applies to a scope and its scoped values, and to the root container and its
singletons. A `get()` call after the disposal started throws a
`ContainerDisposedError`, but a Promise from an earlier `get()` still fulfills.

Two rules prevent this:

- Dispose a scope only after its handler finishes, in `finally`. Then no caller
  of the scope still waits for a value.
- At shutdown, wait for the running requests and their scope disposals before
  you dispose the root container. Read [Shut down a server](/kizuna/guides/scopes/#shut-down-a-server).

`dispose()` starts the cleanup chain but cannot wait for it. Its `DisposalError`
contains a `TypeError` that tells the caller to use `disposeAsync()`.

Kizuna does not track transient values. The container cannot clean a value from
a transient Promise factory.

## Do and don't

| Do | Don't |
| --- | --- |
| Put the [dependency keys before the factory](#dependencies). | Look up a fixed dependency in the container without declaring its key. |
| Register a [shared object](#objects-from-outside-the-container) once as a singleton, and depend on its key. | Return a shared pool or client from a scoped factory. The first scope that ends closes it. |
| Make the [consumer of an `async` service](#consumers-of-an-async-service) an `async` factory that awaits it. | Keep the Promise in a singleton. A rejected Promise stays there until the application restarts. |
| Start a [scope for one operation](#the-container-that-a-factory-receives) when a singleton needs a scoped service. | Resolve a scoped service in a singleton factory. It throws a `CaptiveDependencyError`. |
