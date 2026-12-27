# Common Mistakes

Each entry shows code that agents often generate and the Kizuna form that
replaces it. The entries are sorted by impact: CRITICAL first, then HIGH.

## Contents

- [CRITICAL Omitting the mandatory string key](#critical-omitting-the-mandatory-string-key)
- [CRITICAL Deferring validation without a dynamic graph](#critical-deferring-validation-without-a-dynamic-graph)
- [CRITICAL Captive dependency — singleton holds scoped service](#critical-captive-dependency--singleton-holds-scoped-service)
- [HIGH Resolving a scoped service from the root container](#high-resolving-a-scoped-service-from-the-root-container)
- [HIGH Using factories when constructor registration works](#high-using-factories-when-constructor-registration-works)
- [HIGH Re-registering a shared singleton in another container](#high-re-registering-a-shared-singleton-in-another-container)
- [HIGH Mixing add* and register* on the same key](#high-mixing-add-and-register-on-the-same-key)
- [HIGH Using registerSingletonInterface unnecessarily](#high-using-registersingletoninterface-unnecessarily)
- [HIGH Adding decorators that do not exist](#high-adding-decorators-that-do-not-exist)
- [HIGH Factory dependency is not declared](#high-factory-dependency-is-not-declared)
- [HIGH Importing internal factory types](#high-importing-internal-factory-types)
- [HIGH Using non-existent APIs from examples](#high-using-non-existent-apis-from-examples)
- [HIGH Using get() instead of getAll() for multi-registration keys](#high-using-get-instead-of-getall-for-multi-registration-keys)
- [HIGH Waiting for disposeAsync() of the same container](#high-waiting-for-disposeasync-of-the-same-container)
- [HIGH Disposing a request scope from a response event](#high-disposing-a-request-scope-from-a-response-event)
- [HIGH Returning a shared object from a singleton or scoped factory](#high-returning-a-shared-object-from-a-singleton-or-scoped-factory)
- [HIGH Creating two variants from one builder](#high-creating-two-variants-from-one-builder)
- [HIGH Keeping the Promise of an async dependency](#high-keeping-the-promise-of-an-async-dependency)
- [HIGH Creating a cycle through lookups after an await](#high-creating-a-cycle-through-lookups-after-an-await)

## CRITICAL Omitting the mandatory string key

Wrong:

```typescript
new ContainerBuilder()
  .registerSingleton(UserService)
  .build();
```

Correct:

```typescript
new ContainerBuilder()
  .registerSingleton('userService', UserService)
  .build();
```

Every registration method (including `add*`) requires a string key as the first argument. There is no overload that accepts only a class. Agents trained on tsyringe, inversify, or NestJS generate the keyless form.

Source: container-builder.ts method signatures

## CRITICAL Deferring validation without a dynamic graph

Wrong:

```typescript
const container = new ContainerBuilder()
  .registerSingleton('userService', UserService, ['database' as never])
  .build({ validation: 'deferred' });
```

Correct:

```typescript
const container = new ContainerBuilder()
  .registerSingleton('database', Database)
  .registerSingleton('userService', UserService, ['database'])
  .build();
```

`build()` validates the graph by default. It throws `ContainerValidationError`
for missing, circular, and captive dependencies.

An undeclared factory cycle stays dynamic. If its lookups run while Kizuna
creates the value, before the first `await` of an `async` factory, the first
resolution throws `CircularDependencyError` with the full path. Kizuna does not
detect a cycle through lookups after an `await`. See
[Creating a cycle through lookups after an await](#high-creating-a-cycle-through-lookups-after-an-await).

Source: container-builder.ts, container.ts

## CRITICAL Captive dependency — singleton holds scoped service

Wrong:

```typescript
new ContainerBuilder()
  .registerScoped('requestContext', RequestContext)
  .registerSingleton('userService', UserService, ['requestContext'])
  .build();
```

Correct:

```typescript
new ContainerBuilder()
  .registerScoped('requestContext', RequestContext)
  .registerScoped('userService', UserService, ['requestContext'])
  .build();
```

A singleton can retain the first scoped instance after its scope ends. Eager
build validation rejects this declared captive dependency. An undeclared
lookup in a singleton factory fails during resolution with a
`CaptiveDependencyError`.

Source: base-container-builder.ts validate()

## HIGH Resolving a scoped service from the root container

Wrong:

```typescript
const container = new ContainerBuilder()
  .registerSingleton('pool', DatabasePool)
  .registerScopedFactory('transaction', ['pool'], (pool) => pool.begin())
  .build();

async function runJob() {
  const transaction = container.get('transaction'); // throws ScopeRequiredError
  await transaction.commit();
}
```

Correct:

```typescript
async function runJob() {
  const scope = container.startScope();
  try {
    const transaction = scope.get('transaction');
    await transaction.commit();
  } finally {
    await scope.disposeAsync();
  }
}
```

By default, the root container throws a `ScopeRequiredError` for a scoped key.
It also throws for a transient service that needs a scoped service, and for a
`getAll()` key with a scoped registration. Start a scope for each request, job,
or other unit of work.

Do not add `build({ rootScopedServices: 'allow' })` only to stop the error.
With this option, the root keeps one value of each scoped service until
shutdown. Two jobs that call `container.get('transaction')` then share one
transaction.

Source: container.ts (`ScopeRequiredError`), build-options.ts

## HIGH Using factories when constructor registration works

Wrong:

```typescript
.registerSingletonFactory('userService', (container) => {
  const db = container.get('database');
  const logger = container.get('logger');
  return new UserService(db, logger);
})
```

Correct:

```typescript
.registerSingleton('userService', UserService, ['database', 'logger'])
```

Constructor registration is shorter and gives Kizuna the dependency list.
Kizuna does not inspect a factory body. Only the declared keys of a factory
add its dependencies to `validate()`.

Source: maintainer interview

## HIGH Re-registering a shared singleton in another container

Wrong:

```typescript
const domainContainer = new ContainerBuilder()
  .registerSingletonFactory('logger', () => sharedContainer.get('logger'))
  .build();
```

Correct:

```typescript
const domainContainer = new ContainerBuilder()
  .borrowSingletonFrom(sharedContainer, 'logger')
  .build();
```

The factory registration gives the domain container disposal ownership over
the returned value. This can run the same cleanup hook more than once. Borrowing
keeps ownership in the source container.

## HIGH Mixing add* and register* on the same key

Wrong:

```typescript
new ContainerBuilder()
  .registerSingleton('handler', DefaultHandler)
  .addSingleton('handler', ExtraHandler) // throws RegistrationConflictError here
  .build();
```

Correct:

```typescript
// Use ONLY add* for multi-registration keys
new ContainerBuilder()
  .addSingleton('handlers', DefaultHandler)
  .addSingleton('handlers', ExtraHandler)
  .build();

// Use register* for single-registration keys
new ContainerBuilder()
  .registerSingleton('handler', DefaultHandler)
  .build();
```

A key must be either single-registration (`register*`) or multi-registration (`add*`). The second registration method throws `RegistrationConflictError` when it is called, before `build()`.

Source: base-container-builder.ts

## HIGH Using registerSingletonInterface unnecessarily

Wrong:

```typescript
const LoggerService = interfaceToken<Logger>()('logger');
new ContainerBuilder()
  .registerSingletonInterface(LoggerService, ConsoleLogger)
```

Correct:

```typescript
// Use plain registerSingleton when resolved type = concrete class
new ContainerBuilder()
  .registerSingleton('logger', ConsoleLogger)

// Use Interface ONLY to widen the resolved type to an abstraction
const LoggerService = interfaceToken<ILogger>()('logger');
new ContainerBuilder()
  .registerSingletonInterface(LoggerService, ConsoleLogger)
```

The interface variant stores the interface type in a token. Both variants use the same registration process at runtime.

Source: `registerSingleton()` and `registerSingletonInterface()` in container-builder.ts

## HIGH Adding decorators that do not exist

Wrong:

```typescript
import { Injectable, Inject } from '@shirudo/kizuna';

@Injectable()
class UserService {
  constructor(@Inject('database') private db: Database) {}
}
```

Correct:

```typescript
class UserService {
  constructor(private db: Database) {}
}

new ContainerBuilder()
  .registerSingleton('database', Database)
  .registerSingleton('userService', UserService, ['database'])
  .build();
```

Kizuna does not use decorators. Services are plain classes. The `@Injectable` and `@Inject` imports do not exist.

Source: package exports — no decorator exports

## HIGH Factory dependency is not declared

Wrong:

```typescript
new ContainerBuilder()
  .registerSingleton('database', DatabaseConnection)
  .registerSingletonFactory('userService', (container) =>
    new UserService(container.get('database')),
  )
```

Correct:

```typescript
new ContainerBuilder()
  .registerSingleton('database', DatabaseConnection)
  .registerSingletonFactory(
    'userService',
    ['database'],
    (database) => new UserService(database),
  )
```

The key array adds the dependency to graph validation and cleanup order. The
factory receives the value, not the container. Kizuna does not inspect the
factory body. A factory that receives the container must list each lookup key
after the factory.

Cleanup order also records a lookup that the factory makes while it creates
its value. It does not see a lookup after an `await` in an `async` factory, or
a lookup after the creation, for example through a container that the service
keeps. Such a dependency can be closed before its consumer. Declare the key, or
inject the dependency through the constructor:

```typescript
new ContainerBuilder()
  .registerSingleton('pool', DatabasePool)
  .registerSingletonFactory(
    'outbox',
    async (container) => {
      await loadSettings();
      return new Outbox(container.get('pool')); // after an await
    },
    'pool', // keeps the pool open until the outbox is cleaned
  )
```

Source: factory registration methods in `container-builder.ts`, ADR-011

## HIGH Importing internal factory types

Wrong:

```typescript
import { Factory } from '@shirudo/kizuna';
const myFactory: Factory<UserService> = (container) => {
  return new UserService(container.get('database'));
};
```

Correct:

```typescript
// Let TypeScript infer the factory type from the registration method
.registerSingletonFactory('userService', (container) => {
  const db = container.get('database'); // Type-safe!
  return new UserService(db);
}, 'database')
```

The package root does not export `Factory`. Let TypeScript infer the type from
the registration method. The inferred container uses the current typed registry.

Source: types.ts vs container-builder.ts factory signatures

## HIGH Using non-existent APIs from examples

Wrong:

```text
// These methods do not exist on ContainerBuilder
.registerInterface<IDatabase>('db', PostgresDatabase, 'logger')
.registerFactory('config', () => ({ port: 3000 }))

// These methods do not exist on ServiceContainer
scope.registerInstance('requestId', id);
scope.reset();
```

Correct:

```typescript
// All registration methods require a lifecycle prefix
const Database = interfaceToken<IDatabase>()('db');
new ContainerBuilder()
  .registerSingleton('logger', ConsoleLogger)
  .registerSingletonInterface(Database, PostgresDatabase, ['logger'])
  .registerSingletonFactory('config', () => ({ port: 3000 }))

// Scopes are read-only: use a scoped factory for a value that the scope creates,
// and declareScopeValue() for a value that the caller passes to startScope()
new ContainerBuilder()
  .registerScopedFactory('requestId', () => crypto.randomUUID())
```

Old examples used `registerInterface()`, `registerFactory()`,
`registerInstance()`, and `scope.reset()`. These methods are not public APIs.

## HIGH Using get() instead of getAll() for multi-registration keys

Wrong:

```typescript
const container = new ContainerBuilder()
  .addSingleton('validators', LengthValidator)
  .addSingleton('validators', FormatValidator)
  .build();

const validator = container.get('validators');
// Compile-time error; at runtime: "Key 'validators' has multiple registrations. Use getAll('validators') to resolve them."
```

Correct:

```typescript
const validators = container.getAll('validators');
// Type: (LengthValidator | FormatValidator)[]
```

`get()` rejects a multi-registration key, and `getAll()` rejects a single registration. Each error names the correct method. A constructor dependency on a multi-registration key still receives the array.

Source: container.ts (`get()` and `getAll()`)

## HIGH Waiting for disposeAsync() of the same container

Wrong:

```typescript
.registerSingletonFactory('connection', async (container) => {
  const connection = await connect();
  if (!connection.ready) {
    await container.disposeAsync(); // waits for this factory Promise
  }
  return connection;
})
.registerScopedFactory('session', (container) => ({
  async [Symbol.asyncDispose]() {
    await flushSession();
    await container.disposeAsync(); // waits for this cleanup hook
  },
}))
```

Correct:

```typescript
.registerSingletonFactory('connection', async () => {
  const connection = await connect();
  if (!connection.ready) {
    throw new Error('The connection is not ready.');
  }
  return connection;
})
.registerScopedFactory('session', () => ({
  async [Symbol.asyncDispose]() {
    await flushSession();
  },
}))
```

`disposeAsync()` waits for the Promise of an `async` factory and for a cleanup that already runs. A factory or cleanup hook that awaits `disposeAsync()` of its own container after an `await` waits for itself. The disposal never finishes, and Kizuna cannot detect this. The caller of `get()` disposes the container. The disposal that runs a hook already disposes its container.

Source: ADR-014 (`docs/adr/014-self-waiting-disposal.md`)

## HIGH Disposing a request scope from a response event

Wrong:

```typescript
app.use((req, res, next) => {
  req.scope = container.startScope();
  res.on('finish', () => req.scope.dispose()); // or res.on('close', ...)
  next();
});
```

Correct:

```typescript
type Scope = ReturnType<typeof container.startScope>;
type ScopedHandler = (req: Request, res: Response, scope: Scope) => Promise<void>;

// Wrap each route handler. Dispose after the handler has finished.
function withScope(handler: ScopedHandler) {
  return (req: Request, res: Response, next: NextFunction): void => {
    void track((async () => {
      let scope: Scope | undefined;
      try {
        scope = container.startScope(); // Throws at shutdown, so inside try
        await handler(req, res, scope);
      } catch (error) {
        next(error);
      } finally {
        await scope?.disposeAsync().catch((error: unknown) => {
          console.error('Request scope cleanup failed', error);
        });
      }
    })());
  };
}
```

A `finish` event or a response hook does not fire when the client aborts the request. The scope and its pooled database connection are never released, and the pool runs out. A `close` event fires on an abort while the handler can still run. The connection goes back to the pool while the handler still uses it, and the handler can write into and commit the transaction of another request. A handler that still awaits an `async` scoped value can also receive it after the scope has cleaned it up. A sync `dispose()` in an event handler throws a `DisposalError` for an async cleanup hook and can end the process. Dispose in `finally` after the handler with `await scope.disposeAsync()`, and log its rejection. Where the middleware can `await next()`, dispose in `finally` after `await next()`. Call `startScope()` inside `try`: at shutdown it throws a `ContainerDisposedError`. Outside `try`, that error skips `next()`, so the request gets no response, and an unhandled rejection ends the process. A streaming response outlives its handler, so these wrappers do not fit it. Let the stream own its scope and stop it when the client leaves, as in [Streaming responses](scoping-and-middleware.md#streaming-responses), or read all data before the handler returns. `track()` from [scoping-and-middleware.md](scoping-and-middleware.md#shared-shutdown-helpers) lets the shutdown wait for the request.

Source: docs/src/content/docs/guides/scopes.md, [scoping-and-middleware.md](scoping-and-middleware.md)

## HIGH Returning a shared object from a singleton or scoped factory

Wrong:

```typescript
const pool = createPool(); // created outside the container

new ContainerBuilder()
  .registerScopedFactory('db', () => pool)
```

Correct:

```typescript
const pool = createPool();

new ContainerBuilder()
  .registerSingletonFactory('pool', () => pool)
  .registerScopedFactory('db', ['pool'], (pool) => pool)
```

A singleton or scoped factory that returns an object created outside the container owns its cleanup. This applies to a module-level pool, a client that the application passes in, and the root container itself. In the wrong code, each scope owns the shared pool: the first scope that ends closes it, and later scopes receive the closed pool. A scoped factory that returns the root container disposes the root when the scope ends. Register the shared object once as a singleton and let other registrations depend on its key. The scoped registration is then an alias, and the root container cleans up the pool once, at shutdown. If the container must not clean up the object at all, wrap it in an object without cleanup hooks, for example `registerSingletonFactory('poolHolder', () => ({ pool }))`. The holder helps only if no singleton or scoped factory returns the bare object. Consumers keep the holder, or keep the object inside their own value. A factory such as `registerScopedFactory('db', ['poolHolder'], (holder) => holder.pool)` returns the bare pool again, so that registration owns the pool and closes it. In that case, use the singleton key from the correct code.

Source: docs/src/content/docs/guides/factories.md (Dependencies)

## HIGH Creating two variants from one builder

Wrong:

```typescript
const base = new ContainerBuilder().registerSingleton('logger', Logger);
const app = base.registerSingleton('smtpMailer', SmtpMailer);
const test = base.registerSingleton('fakeMailer', FakeMailer);
app.build();
test.build(); // Throws BuilderAlreadyBuiltError.
```

Correct:

```typescript
function createBaseBuilder() {
  return new ContainerBuilder().registerSingleton('logger', Logger);
}

const app = createBaseBuilder().registerSingleton('mailer', SmtpMailer).build();
const test = createBaseBuilder().registerSingleton('mailer', FakeMailer).build();
```

Each registration method changes the builder and returns the same builder, not a copy. In the wrong code, `base`, `app`, and `test` are one builder. Both variants contain all registrations, a key that both variants register throws a `RegistrationConflictError`, and after a successful `build()` each registration and the second `build()` throw a `BuilderAlreadyBuiltError`. A `build()` that fails validation does not seal the builder. A function that creates the base builder gives each variant its own builder.

Source: docs/src/content/docs/guides/modules-and-containers.md (Variants of one base configuration)

## HIGH Keeping the Promise of an async dependency

Wrong:

```typescript
class Repository {
  constructor(private readonly db: Promise<Database>) {}
}

new ContainerBuilder()
  .registerSingletonFactory('db', async () => connect())
  .registerSingleton('repository', Repository, ['db'])
```

Correct:

```typescript
class Repository {
  constructor(private readonly db: Database) {}
}

new ContainerBuilder()
  .registerSingletonFactory('db', async () => connect())
  .registerSingletonFactory('repository', ['db'], async (db) => new Repository(await db))
```

A consumer in the key-array form or the constructor form receives the Promise of an `async` dependency and keeps it. If `connect()` rejects at startup, Kizuna removes the rejected Promise of `db` from the cache, and a later `get('db')` calls `connect()` again. The cached repository still holds the rejected Promise until the application restarts. A scoped consumer holds it until its scope ends. An `async` consumer factory that awaits the dependency rejects too, so the next `get('repository')` retries the whole creation.

Source: docs/src/content/docs/guides/factories.md (Promise values)

## HIGH Creating a cycle through lookups after an await

Wrong:

```javascript
new ContainerBuilder()
  .registerSingletonFactory('a', async (container) => {
    await loadSettings();
    return new A(await container.get('b'));
  })
  .registerSingletonFactory('b', async (container) => {
    await loadSettings();
    return new B(await container.get('a'));
  })
```

Correct:

```typescript
new ContainerBuilder()
  .registerSingletonFactory('b', async () => new B(await loadSettings()))
  .registerSingletonFactory('a', ['b'], async (b) => new A(await b))
```

Kizuna throws a `CircularDependencyError` only while it creates a value. A lookup after an `await` runs after the factory has returned its Promise, so Kizuna does not see the cycle. Each factory waits for the Promise of the other, both Promises stay pending forever, and `disposeAsync()` without a signal waits forever too. Declare the dependency keys, preferably in the key-array form. `build()` validates declared keys and reports a cycle as `CIRCULAR_DEPENDENCY`, and TypeScript accepts only keys that are already registered. A declared cycle therefore fails early, and you break it, as the correct code does. At shutdown, give `disposeAsync()` a signal with a `setTimeout()` deadline, so the disposal ends and its `DisposalError` names the services that never settled.

Source: docs/src/content/docs/guides/validation.md, docs/src/content/docs/guides/disposal.md (When `disposeAsync()` never settles)
