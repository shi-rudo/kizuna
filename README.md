<h1><img src="https://raw.githubusercontent.com/shi-rudo/kizuna/main/docs/src/assets/logo-on-blue.svg" alt="Kizuna" width="269" height="80"></h1>

Kizuna is a dependency injection container for TypeScript and JavaScript. Its
builder infers service keys and values across the registration chain.

Read the [documentation](https://shi-rudo.github.io/kizuna/) for guides, concepts,
and the API reference.

Each pull request runs these
[checks](https://github.com/shi-rudo/kizuna/blob/main/tests/README.md). They do not
certify an application for production use.

## ✨ Features

- **🎯 Registry Type Inference**: The builder infers registered keys and service values
- **🚀 Unified API**: One builder supports constructor, interface, and factory registrations
- **🔄 Multiple Lifecycles**: Singleton, scoped, and transient registrations
- **📦 Multi-Registration**: Multiple implementations can share one key
- **🛡️ Constructor Dependency Checks**: TypeScript checks dependency count, type, and position
- **🔎 Graph Validation**: Build rejects missing, circular, and captive dependencies by default
- **🧹 Owned-Value Cleanup**: Synchronous and asynchronous cleanup with dependency-aware order
- **⚡ No Runtime Dependencies**: The package has no `dependencies` entries
- **🌍 Tested Runtime Coverage**: CI covers listed Node.js versions, Bun, Deno, a Vite build, and workerd

## 🚀 Quick Start

```bash
npm install @shirudo/kizuna
```

TypeScript projects must use TypeScript 5.2 or newer, the first version with `Symbol.dispose` and `using`. Kizuna declares this range as a peer dependency. Its declarations check without `skipLibCheck` from that version on, when `lib` includes `esnext`, or `es2022` and `esnext.disposable`. ES module and CommonJS projects can use `module: "node16"`, `"node18"`, `"node20"`, or `"nodenext"`, if their TypeScript version knows the value.

```typescript
import { ContainerBuilder } from '@shirudo/kizuna';

// Define your services
class Logger {
  log(message: string) { console.log(`[LOG] ${message}`); }
}

class DatabaseService {
  constructor(private logger: Logger) {}
  connect() { this.logger.log('Connected to database'); }
}

class UserService {
  constructor(private db: DatabaseService, private logger: Logger) {}
  getUser(id: string) {
    this.db.connect();
    this.logger.log(`Getting user ${id}`);
    return { id, name: 'John Doe' };
  }
}

// Register services with inferred registry types
const container = new ContainerBuilder()
  .registerSingleton('logger', Logger)                      // Type: Logger ✨
  .registerSingleton('db', DatabaseService, ['logger'])     // Typed dependency key
  .registerScoped('userService', UserService, ['db', 'logger'])
  .build();

// Resolve a scoped service from a scope, for example one scope per request
const scope = container.startScope();
const userService = scope.get('userService'); // Type: UserService
const user = userService.getUser('123');
scope.dispose();
```

A scoped service has one value for each scope. The root container that
`build()` returns rejects it with a `ScopeRequiredError`. Read
[Working with Scopes](#-working-with-scopes) for details.

In production, pass a diagnostics listener to `build()`. Without a listener,
Kizuna drops a cleanup failure that no caller waits for: you get no event, no
log, and no rejection. Read [Diagnostics](#diagnostics) for details.

## 🎨 The Unified API

Kizuna provides one builder API for all registration patterns. Registry
inference continues across the builder chain.

### 🏗️ **Constructor Registration** (Most Common)

For services with constructor dependencies:

Pass the dependency keys as one array after the class. Omit the array when the
constructor needs no argument.

Dependency keys are positional. The first key provides the first constructor
parameter. The second key provides the second constructor parameter.

TypeScript checks the type at each position. Register each dependency before its
consumer. If you register the key further down, or if its value does not fit,
the compilation fails. An example of the message is
`Constructor parameter 0 needs a key registered above this registration with a matching type`.
The message counts parameters from 0. A key array of a factory gets the message
`Key "database" is not registered above this registration`.

```typescript
const container = new ContainerBuilder()
  .registerSingleton('Config', ConfigService)
  .registerScoped('UserService', UserService, ['Config']) // 'Config' must provide the first parameter type
  .registerTransient('EmailService', EmailService, ['Config'])
  .build();

// IDE suggests: 'Config', 'UserService', 'EmailService'
const scope = container.startScope();
const userService = scope.get('UserService'); // Type: UserService ✨
```

Each registration key must be one fixed string literal. Broad strings, unions, and open template patterns fail compilation.

A root builder starts with an empty registry. Do not supply a populated registry type to its constructor.

Kizuna checks each public constructor overload. Kizuna does not set a fixed overload count. TypeScript compiler limits still apply.

Any declared parameter tuple is valid. Different overload result types produce a union.

For a generic class with overloads, Kizuna sees only the last overload. Pass the
class with a type argument, and each overload is valid again:

```typescript
class Repository<T> {
  constructor(db: Database);
  constructor(db: Database, logger: Logger);
  constructor(private db: Database, private logger?: Logger) {}
}

builder.registerSingleton('users', Repository<User>, ['db']);
```

TypeScript 5.2 has one more limit. If a constructor has a rest element before a fixed
one, such as `(...args: [...Plugin[], Logger])`, it does not check the position of the
keys. Newer versions check it.

A key array cannot skip an optional parameter, because `undefined` is not a key.
To skip one, use a factory:

```typescript
class Mailer {
  constructor(private logger?: Logger, private config?: MailConfig) {}
}

builder.registerSingletonFactory('mailer', ['config'], (config) => new Mailer(undefined, config));
```

If you upgrade from 0.0.15, read [Upgrade from 0.0.15](./docs/migrations/from-0.0.15.md). If an existing registration fails compilation, read the [key array migration](./docs/migrations/class-dependency-key-array.md) and the [typed constructor dependency migration](./docs/migrations/typed-constructor-dependencies.md).

### 🎯 **Interface Registration** (For Abstractions)

For implementing abstractions and polymorphism:

```typescript
import { ContainerBuilder, interfaceToken } from '@shirudo/kizuna';

class Logger {
  log(message: string): void { console.log(message); }
}

interface IEmailService {
  send(to: string, subject: string, body: string): Promise<void>;
}

interface ICache {
  get(key: string): unknown;
}

class SMTPEmailService implements IEmailService {
  constructor(private logger: Logger) {}

  send(to: string, subject: string, body: string): Promise<void> {
    this.logger.log(`Sending email to ${to}: ${subject} (${body.length} characters)`);
    return Promise.resolve();
  }
}

class RedisCache implements ICache {
  constructor(private logger: Logger) {}

  get(key: string): unknown {
    this.logger.log(`Reading cache key: ${key}`);
    return undefined;
  }
}

const EmailService = interfaceToken<IEmailService>()('EmailService');
const Cache = interfaceToken<ICache>()('Cache');

const container = new ContainerBuilder()
  .registerSingleton('Logger', Logger)
  .registerSingletonInterface(EmailService, SMTPEmailService, ['Logger'])
  .registerScopedInterface(Cache, RedisCache, ['Logger'])
  .build();

const emailService = container.get(EmailService); // Type: IEmailService ✨

const scope = container.startScope();
const cache = scope.get(Cache);                   // Type: ICache ✨ (scoped)
```

### 🏭 **Factory Registration** (For Complex Creation)

For complex initialization, conditional logic, or primitive values:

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

#### Factory dependencies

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
parameter type does not compile. A multi-registration key gives an array of
its services. A Promise factory dependency gives its Promise. A consumer that
keeps this Promise does not see a later retry. Read
[Promise Factory Values](#promise-factory-values).

If a parameter type does not fit its key, the TypeScript message can be misleading. It
then says that the key array is not a factory that receives the container. The key
array is correct in this case. Compare the type of each parameter with its key.

Keep the key array a tuple, for example an inline array or an `as const` array.
If the array has no fixed length, such as `string[]`, each value can be
`undefined`. The reason is that the array can have fewer keys than the factory
has parameters.

The keys are declared dependencies, the same as constructor dependencies.
`validate()` and `build()` report a missing key, a cycle, and a captive
dependency. Cleanup order also uses the keys. The form works for every
`register*Factory()` and `add*Factory()` method.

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

A factory can return a value that a singleton or scoped registration already
holds. Examples are `registerScopedFactory('db', ['pool'], (pool) => pool)`, a
factory that returns `container.get('pool')`, and an `async` factory that
returns it after an `await`. Such a value is an alias: the registration that
holds it owns it and cleans it up, and the alias cleans up nothing. A scope
therefore never closes a singleton that the root owns, also not a borrowed one.
Kizuna compares the returned object with the values that the singleton, scoped,
and borrowed services of the resolving container hold. A scope also compares it
with the values that its root holds. For an `async` factory, the returned
Promise and its settled value count. A transient value has no other owner, so
the registration that returns it cleans it up. A singleton or scoped value that
the creation resolved through any container of the same root, also through
another scope, is an alias too, except an object that the creation itself passed to
that scope. Any other value belongs to the registration that
returns it. Examples are a module-level object, an element of another value, and
a value from another root. The same applies to a value of another scope that the
factory got after an `await`. Within one container, the first registration that
returns such a value owns it, and the others are aliases.

The owner releases a value when it starts the cleanup of that value. This is important
for an object that a pool hands out again:

- If another scope receives the object, that scope owns it.
- If a pending factory of the same container receives the object, the value stays an alias. The
  container then does not clean it up again, and the pool does not get it back. Such a
  factory must not wait for an object that its own container gives back.

Do not return a value of another scope that has ended, or that ends while a Promise of the
value is pending. For Kizuna, this value looks like an object that a pool handed out again,
so Kizuna cleans it up a second time.

Kizuna cleans up a service that uses an alias before it cleans up the owner of the
value. It cannot do this if a transient registration returns the shared object. Declare
the key of the owner too, for each service that uses such a transient service.

This rule also applies to an object that exists outside the container. Examples
are a module-level pool, a client that the application passes in, and the root
container itself. A singleton or scoped factory that returns such an object owns
its cleanup:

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

#### Optional services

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

### 🔄 **All Lifecycles Supported**

Every registration pattern supports all three lifecycles:

```typescript
const LoggerService = interfaceToken<ILogger>()('Logger');
const Cache = interfaceToken<ICache>()('Cache');
const Validator = interfaceToken<IValidator>()('Validator');

const container = new ContainerBuilder()
  // Singleton services (shared across entire application)
  .registerSingleton('Config', ConfigService)
  .registerSingletonInterface(LoggerService, ConsoleLogger)
  .registerSingletonFactory('Database', () => createConnection())
  
  // Scoped services (shared within scope, new per scope)
  .registerScoped('RequestContext', RequestContext, [LoggerService])
  .registerScopedInterface(Cache, MemoryCache, [LoggerService])
  .registerScopedFactory('RequestId', () => crypto.randomUUID())
  
  // Transient services (new instance every time)
  .registerTransient('EmailService', EmailService, [LoggerService])
  .registerTransientInterface(Validator, DefaultValidator)
  .registerTransientFactory('Timestamp', () => Date.now())
  
  .build();
```

Create each interface token once. The token stores the interface type and one
fixed string key. Registration and resolution infer both types from the token:

```typescript
const EmailService = interfaceToken<IEmailService>()('EmailService');

const container = new ContainerBuilder()
  .registerSingleton('Logger', Logger)
  .registerSingletonInterface(EmailService, SMTPEmailService, ['Logger'])
  .build();

container.get(EmailService); // IEmailService
```

The two calls in `interfaceToken<IEmailService>()('EmailService')` let TypeScript
keep both the explicit interface type and the inferred literal key. Broad strings,
unions, and open template-literal patterns are not valid token keys.

For more information, read the [typed interface dependency migration](./docs/migrations/typed-interface-dependencies.md).

### 📦 **Multi-Registration** (Multiple Implementations per Key)

For registering multiple implementations under the same key — plugin systems, middleware pipelines, event handlers, and validation chains:

```typescript
// Register multiple handlers under one key
const container = new ContainerBuilder()
  .addSingleton('handlers', HandlerA)
  .addSingleton('handlers', HandlerB)
  .addSingleton('handlers', HandlerC)
  .build();

// Resolve all implementations as an array
const handlers = container.getAll('handlers'); // [HandlerA, HandlerB, HandlerC]
handlers.forEach(h => h.handle(event));
```

All lifecycles are supported — use `addSingleton`, `addScoped`, or `addTransient` for constructor-based registration, and `addSingletonFactory`, `addScopedFactory`, or `addTransientFactory` for factory-based registration:

```typescript
const container = new ContainerBuilder()
  .registerSingleton('Logger', Logger)

  // Constructor-based multi-registration with dependencies
  .addSingleton('middleware', AuthMiddleware, ['Logger'])
  .addSingleton('middleware', LoggingMiddleware)

  // Factory-based multi-registration
  .addTransientFactory('validators', () => new EmailValidator())
  .addTransientFactory('validators', () => new PhoneValidator())

  .build();

const middleware = container.getAll('middleware');  // [AuthMiddleware, LoggingMiddleware]
const validators = container.getAll('validators'); // New instances each time
```

**Key rules:**
- You cannot use `add*()` and `register*()` for the same key: each key is either single or multi
- `getAll()` resolves only keys from `add*()`. It returns the services in registration order.
- Each `getAll()` call returns a new array. The caller can change it without an effect on later calls.
- If one entry fails, `getAll()` throws and returns no services. It does not clean up the transient values of the earlier entries (see Disposal).
- `get()` resolves only keys from `register*()` and interface tokens. It rejects a multi-registration key at compile time and at runtime, and names `getAll()` in the error.
- `getAll()` rejects a single registration in the same way and names `get()`.
- A constructor or factory dependency on a multi-registration key receives all services as an array. A factory that receives the container calls `getAll()`.

```typescript
class EventBus {
  constructor(private handlers: Handler[]) {}
}

const container = new ContainerBuilder()
  .addSingleton('handlers', HandlerA)
  .addSingleton('handlers', HandlerB)
  .registerSingleton('bus', EventBus, ['handlers']) // receives [HandlerA, HandlerB]
  .registerSingletonFactory('count', ['handlers'], (handlers) => handlers.length)
  .build();
```

The registry type marks a multi-registration key as `MultiRegistration<T>`. Use
this type when you write a registry type by hand, for example
`ServiceContainer<{ handlers: MultiRegistration<Handler> }>`.

TypeScript checks a consumer against the service types that the key has at that
point of the chain. A later `add*()` with another type widens the key. The
compiler does not check the earlier consumer again, although that consumer also
receives the new service. Add all services of a key before its consumers.

## 🎯 Registry Type Inference

Kizuna provides compile-time checks for registered keys and service values.

### ✅ **Compile-Time Validation**

```typescript
const container = new ContainerBuilder()
  .registerSingleton('Logger', Logger)
  .registerSingleton('UserService', UserService, ['Logger'])
  .build();

// ❌ TypeScript Error: 'NonExistent' doesn't exist in registry
const invalid = container.get('NonExistent');

// Autocompletion suggests only registered services
const service = container.get(''); // IDE suggests: 'Logger', 'UserService'
```

### 🔍 **Runtime Graph Validation**

`validate()` returns immutable issues with stable codes and dependency paths.
`build()` uses the same validation and rejects an invalid graph by default.

TypeScript rejects most invalid registrations during compilation. Runtime
validation also protects JavaScript and code that uses unsafe casts.
A dependency key must be a non-empty string. Registration methods reject all
other values.

```javascript
const builder = new ContainerBuilder()
  .registerSingleton('Service', SomeService, ['MissingDependency']);

const issues = builder.validate();
// [{
//   code: 'MISSING_DEPENDENCY',
//   serviceKey: 'Service',
//   dependencyKey: 'MissingDependency',
//   path: ['Service', 'MissingDependency'],
//   pathSegments: [{ serviceKey: 'Service' }, { serviceKey: 'MissingDependency' }],
//   message: "Service 'Service' depends on unregistered service 'MissingDependency'"
// }]

builder.build(); // Throws ContainerValidationError.
```

`ValidationIssue` is a discriminated union. The `code` property selects the
fields for one error type. Dependency errors have a required `dependencyKey`.
Kizuna derives `path` from `pathSegments`.

Use `build({ validation: 'deferred' })` only for a dynamic graph. This option
disables build-time graph validation. Actual lookup failures then occur during
resolution.

Three rules also hold during resolution, in both validation modes and for
lookups that a factory does not declare:

- A singleton cannot resolve a scoped service. The resolution throws a
  `CaptiveDependencyError`. This rule covers lookups through a Kizuna container. If
  a singleton keeps a scoped value from a variable or a method parameter, Kizuna
  does not see it.
- By default, the root container cannot resolve a scoped service, also not
  through a transient service or `getAll()`. The resolution throws a
  `ScopeRequiredError`. Resolve the service from a scope.
- A service cannot resolve itself again while Kizuna creates it. The resolution
  throws a `CircularDependencyError`. For a singleton, this is also true through
  another container of the same root, and the factory does not run a second
  time. Kizuna does not detect this through another container for a scoped or
  transient service. A factory that opens a new scope and resolves its own
  scoped service there runs again in each scope until the call stack overflows.

Kizuna throws a `CircularDependencyError` only while it creates a value. An
`async` factory returns its Promise when it reaches its first `await`. A lookup
after that `await` is outside the creation, so Kizuna does not detect a cycle
through such lookups. Each factory then waits for the Promise of the other. Both
Promises stay pending forever, and a `disposeAsync()` call without a signal also
waits forever:

```javascript
// Not detected: each lookup runs after an await.
.registerSingletonFactory('a', async (container) => {
  await loadSettings();
  return new A(await container.get('b'));
})
.registerSingletonFactory('b', async (container) => {
  await loadSettings();
  return new B(await container.get('a'));
})
```

Declare each dependency key, preferably in the key-array form. Validation checks
declared keys at `build()` and reports a cycle among them as
`CIRCULAR_DEPENDENCY`. In TypeScript, you must register a key before you declare
it. Declared keys can therefore form a cycle only through a key of `add*()`
methods: a later entry can depend on a service that already depends on the key.

At shutdown, pass a signal to `disposeAsync()`, as [When `disposeAsync()` never
settles](#when-disposeasync-never-settles) shows. The disposal then ends, and
the `DisposalError` names the services that never settled.

### 🎯 **Constructor Dependency Checks**

TypeScript checks the dependency count, type, and position for concrete constructor registrations:

```typescript
class Logger {}
class MailService {}

class EmailService {
  constructor(private logger: Logger, private mailer: MailService) {}
}

const builder = new ContainerBuilder()
  .registerSingleton('logger', Logger)
  .registerSingleton('mailer', MailService)
  .registerScoped('emailService', EmailService, ['logger', 'mailer']);

// TypeScript error: 'mailer' does not provide the Logger parameter.
builder.registerScoped('brokenEmailService', EmailService, ['mailer', 'logger']);
```

This check applies to `registerSingleton`, `registerScoped`,
`registerTransient`, and the constructor-based `add*` methods.

TypeScript compares the members of two types, not their names. If two services have
the same members, TypeScript accepts both keys at both positions, also in the wrong
order. A class with a `private` member does not have this problem, because no unrelated
class fits its type.

Runtime validation uses only the declared dependency keys. Kizuna does not
read constructor source code or parameter names. This behavior is the same in
Node.js, browsers, and edge runtimes.

## 🔄 Working with Scopes

Scopes provide service isolation for request processing, transactions, and multi-tenant scenarios.

Resolve each scoped service from a scope that `startScope()` creates. Each
scope keeps one value of the service and cleans it up when you dispose the
scope. A background job or a message handler also needs its own scope.

`runInScope()` starts a scope, runs your function, and disposes the scope:

```typescript
const report = await container.runInScope((scope) =>
  scope.get('reports').create('2026-01'),
);
```

- It waits until the work is complete, also when you forget an `await` before the
  returned Promise.
- It disposes the scope also when the work fails.
- It returns the result of the work.

The scope ends before you receive the result. Return data, not a scoped service or a
stream that still reads from one.

If the work fails, you get the error of the work. If the cleanup then fails too, the
diagnostics listener receives that second error. If only the cleanup fails,
`runInScope()` rejects with a `DisposalError`, although the work succeeded.

`runInScope()` has no time limit for the cleanup. If the cleanup never settles, you
receive neither the result nor the error of the work. If you need a limit, use
`startScope()` and pass a signal to `disposeAsync()`.

If one function cannot hold all the work, for example in a middleware, start the
scope with `startScope()` and end it with `disposeAsync()` in `finally`. There is no
`stopScope()` method. To dispose a scope means to end it.

Dispose a scope only when nothing can still use its services. Never dispose a
scope from a response event while the handler can still run. Dispose it in
`finally`, after the handler finishes its work. A handler that still awaits an
`async` scoped value can otherwise receive it after its cleanup.

A streaming response outlives its handler. The handler returns when the
response object exists, but the stream still runs and uses the services of
the scope. Create and dispose the scope inside the stream, and make sure that the
stream stops when the client leaves. In Node.js, `.pipe(res)` does not do this. See
[Streaming responses](https://github.com/shi-rudo/kizuna/blob/main/docs/src/content/docs/guides/scopes.md#streaming-responses).
Or read all data before the handler returns. The request wrappers below cover only
handlers that finish their work before they return.

#### Pass values to a scope

A scope often needs data that exists only when the work starts, such as the current
request, the signed-in user, or a tenant. Declare a key for it on the builder, and
pass the value when you start the scope:

```typescript
interface User {
  id: string;
}

class OrderService {
  constructor(private readonly user: User) {}

  owner() {
    return this.user.id;
  }
}

const CurrentUser = interfaceToken<User>()('currentUser');

const container = new ContainerBuilder()
  .declareScopeValue(CurrentUser)
  .registerScoped('orders', OrderService, ['currentUser'])
  .build();

const scope = container.startScope({ values: { currentUser: { id: 'u1' } } });
scope.get('orders').owner(); // 'u1'

await container.runInScope((scope) => scope.get('orders').owner(), {
  values: { currentUser: { id: 'u2' } },
});
```

- **TypeScript checks the values.** A call without a declared value, or with a value of
  another type, does not compile. At runtime, a missing key or a key that is not
  declared throws an `InvalidScopeValuesError`, which lists all of them.
- **Await a Promise first.** `startScope()` rejects a Promise and each other object with a
  `then()` method, such as a lazy database query. Kizuna could not tell who owns the
  result, and awaiting a query would start it.
- **The key is scoped.** Scoped and transient services can depend on it. `build()`
  rejects a singleton that depends on it. The root container has no value, so it throws
  a `ScopeRequiredError`, also with `rootScopedServices: 'allow'`.
- **You own the value.** Kizuna never calls its `dispose()`, also when a scoped factory
  returns the same object. A factory that creates an object, passes it to a scope, and
  returns it still owns it, and Kizuna cleans it up with that service.
- **Each scope needs its own values.** A scope that another scope starts does not
  inherit them.

A function that names only a part of the registry, for example
`ServiceContainer<{ logger: Logger }>`, does not know the declared values. TypeScript
then cannot report a missing value inside the function. The call throws the error at
runtime.

A generic function that starts a scope takes the options as a rest parameter. TypeScript
then checks the values where the function is called:

```typescript
function startLogged<TRegistry extends Record<string, any>>(
  container: ServiceContainer<TRegistry>,
  ...options: ScopeArguments<TRegistry>
) {
  console.log('scope started');
  return container.startScope(...options);
}
```

#### Scoped services and the root container

By default, the root container rejects a scoped service. These calls on the
root throw a `ScopeRequiredError`:

- `root.get(key)` for a scoped key.
- `root.get(key)` for a transient service that depends on a scoped service or
  looks one up.
- `root.getAll(key)` when the key has a scoped registration.

The root then caches no scoped value. A singleton that the resolution created
before it reached the scoped service stays cached. The `path` property of the
error is the resolution chain of the root. It ends with the scoped key, or with the
multi-registration key. Singleton and transient services still resolve from
the root.

```typescript
const root = new ContainerBuilder()
  .registerScoped('Transaction', Transaction)
  .build();

root.get('Transaction'); // Throws ScopeRequiredError

const scope = root.startScope();
const transaction = scope.get('Transaction'); // One value for this scope
await scope.disposeAsync();
```

The build option `rootScopedServices` controls this rule. Its default is
`'reject'`. With `build({ rootScopedServices: 'allow' })`, the root keeps one
value of each scoped service until you dispose the root. Every caller of the
root shares this value. For example, two background jobs that call
`root.get('Transaction')` get the same transaction. Use `'allow'` only when one
value for the whole application is correct. An unsupported value throws an
`InvalidBuildOptionsError` with `option: 'rootScopedServices'`.

### 🌐 **HTTP Request Processing**

```typescript
import express, { type NextFunction, type Request, type Response } from 'express';

const container = new ContainerBuilder()
  .registerSingleton('Logger', Logger)              // Shared across all requests
  .registerScoped('RequestContext', RequestContext) // Unique per request
  .registerScoped('UserService', UserService, ['Logger', 'RequestContext'])
  .build();

type RequestScope = ReturnType<typeof container.startScope>;
type ScopedHandler = (req: Request, res: Response, scope: RequestScope) => Promise<void>;

// The work of the running requests. The shutdown waits for it.
const inFlight = new Set<Promise<void>>();

// Wraps an Express route handler. The scope lives until the handler has finished.
function withScope(handler: ScopedHandler) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const work = (async () => {
      let scope: RequestScope | undefined;
      try {
        // Inside try: during shutdown, startScope() throws a ContainerDisposedError.
        scope = container.startScope(); // Create request scope
        await handler(req, res, scope);
      } catch (error) {
        next(error); // Send the error to the Express error handler
      } finally {
        // The handler has finished, so nothing uses the scope anymore.
        await scope?.disposeAsync().catch((error: unknown) => {
          console.error('Request scope cleanup failed', error);
        });
      }
    })();
    inFlight.add(work);
    // Handle both outcomes, so that the tracked Promise never rejects unhandled.
    const forget = () => {
      inFlight.delete(work);
    };
    work.then(forget, forget);
  };
}

const app = express();

app.get('/users/:id', withScope(async (req, res, scope) => {
  const userService = scope.get('UserService'); // Request-specific instance
  const user = await userService.getUser(String(req.params.id));
  res.json(user);
}));
```

Express does not wait for a route handler when a middleware calls `next()`. A
middleware therefore cannot know when the handler finishes. Wrap each route
handler instead, as `withScope` does.

`withScope` calls `startScope()` inside `try`. At shutdown, a keep-alive
connection can send a request while you dispose the root container. Then
`startScope()` throws a `ContainerDisposedError`, and `next(error)` sends it to
the Express error handler, which can answer with 503. Outside `try`, the error
is an unhandled rejection. That rejection ends the Node.js process during the
shutdown, and the request gets no response.

Do not dispose a request scope from a response event:

- `res.on('finish')` does not fire when the client aborts the request. Nothing
  then releases the scope and its pooled database connection, and the pool runs
  out of connections.
- `res.on('close')` fires on an abort while the handler can still run. The
  connection goes back to the pool, but the handler still uses it. Another
  request can then get the same connection, and the first handler writes into
  and commits the transaction of the other request.

Use `disposeAsync()` for a request scope and log its rejection. After the
response, no other code reports the error. `dispose()` is suitable only for a
scope whose cleanup hooks are all synchronous. With an asynchronous hook,
`dispose()` throws a `DisposalError`. In an event handler, that error can end the process.

#### Shut down a server

At shutdown, stop accepting requests. Then wait for the running requests and
their scope disposals. Then dispose the root container. Otherwise a running
request that awaits an `async` singleton can receive it after its cleanup.
`server.close()`
waits for open connections, not for handlers: an aborted request closes its
connection while its handler can still run. The `drain` helper waits for the
`inFlight` Promises of `withScope`.

```typescript
// Waits until all running requests have finished and disposed their scopes.
// Rejects when the signal aborts.
function drain(signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });
    void (async () => {
      while (inFlight.size > 0) {
        await Promise.allSettled(inFlight);
      }
      signal.removeEventListener('abort', onAbort);
      resolve();
    })();
  });
}

const server = app.listen(3000);

process.once('SIGTERM', async () => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('shutdown timeout')), 5000);
  let exitCode = 0;
  try {
    // 1. Accept no new connections, and end the reuse of the open ones.
    server.prependListener('request', (_req, res) => {
      res.setHeader('Connection', 'close');
    });
    server.close();
    await drain(controller.signal); // 2. Wait for the running requests.
    await container.disposeAsync({ signal: controller.signal }); // 3. Dispose the root.
  } catch (error) {
    console.error('Shutdown failed', error); // The timeout or a DisposalError
    exitCode = 1;
  } finally {
    clearTimeout(timer);
  }
  process.exit(exitCode);
});
```

`server.close()` stops new connections, but clients can still send requests on
connections that are already open. Under constant load, `drain()` would then
wait until the deadline. The header `Connection: close` tells the client not to
use the connection again. Each open connection therefore sends one more request
at most.

The drain waits for handlers, not for connections. A request that still uploads its body has no running handler, and neither has a response that is still on its way. The exit can therefore cut both, also with exit code 0. Node.js closes a connection as soon as its response ends, also when bytes are still in the queue. `server.close()` can therefore cut a large response to a slow client, however long the deadline is. To avoid this, take the instance out of the load balancer before the shutdown, and give running transfers time to finish. As an alternative, put a proxy in front that buffers requests and responses. A long-lived response, for example an event stream, keeps `drain()` waiting until the deadline: end it when the shutdown starts.

All steps share one deadline. If the deadline passes while requests still run,
the process exits with code 1 and does not dispose the root. The running
handlers can still use its singletons. The deadline uses `setTimeout()`, because
an `AbortSignal.timeout()` timer does not keep the process alive. With such a
timer, a stuck cleanup can end the process before the deadline without an error.

### 💾 **Database Transactions**

```typescript
// Register a scoped connection factory — each scope gets its own connection
const container = new ContainerBuilder()
  .registerSingleton('Config', ConfigService)
  .registerScopedFactory('Connection', (container) => {
    const config = container.get('Config');
    return createConnection(config.databaseUrl);
  }, 'Config')
  .registerScoped('UserRepository', UserRepository, ['Connection'])
  .registerScoped('OrderRepository', OrderRepository, ['Connection'])
  .build();

type TransactionScope = ReturnType<typeof container.startScope>;

async function withTransaction<T>(work: (scope: TransactionScope) => Promise<T>): Promise<T> {
  const transactionScope = container.startScope();
  const connection = transactionScope.get('Connection');

  try {
    await connection.beginTransaction();
    const result = await work(transactionScope);
    await connection.commit();
    return result;
  } catch (error) {
    // A failed rollback or release must not replace the outcome of the work.
    await connection.rollback().catch(console.error);
    throw error;
  } finally {
    // Await async cleanup so the connection's dispose (e.g. pool.release())
    // settles before this function resolves.
    await transactionScope.disposeAsync().catch(console.error);
  }
}

// Usage — repositories in the same scope share the same connection
await withTransaction(async (txScope) => {
  const userRepo = txScope.get('UserRepository');
  const orderRepo = txScope.get('OrderRepository');

  const user = await userRepo.create({ name: 'John' });
  await orderRepo.create({ userId: user.id, total: 100 });
});
```

### 🧹 **Disposal**

Kizuna cleans singleton and scoped values that the container owns. It does not
track transient values. A borrower does not clean a borrowed singleton. The
source root container cleans that value.

If a resolution fails, Kizuna does not clean up the transient values that it
already created for it. Examples are the earlier entries of a failed
`getAll()` call and the transient constructor dependencies of a service that
fails. No caller receives these values, and Kizuna does not dispose them: a
transient factory can return a shared value, for example a singleton. Register
a service that needs cleanup as singleton or scoped. Its container then owns
the value and cleans it up, also after a failed resolution. A
[diagnostics listener](#diagnostics) reports transient values with a cleanup
hook as `DISPOSABLE_TRANSIENT`.

Kizuna does not track child scopes. The application must dispose each scope
before its root container. With borrowed singletons, use this shutdown order:

1. Child scopes
2. Borrower root containers
3. The source root container

An abort signal can end the disposal of a borrower before all of its cleanups
ran. The borrower then cleans up the rest later, in the background. That cleanup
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
server](#shut-down-a-server) shows these steps.

#### Choose the disposal API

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

You can also use TC39 resource management for a scope:

```typescript
{
  await using scope = container.startScope();
  // ...use the scope...
} // JavaScript calls scope[Symbol.asyncDispose]() at block exit
```

If the cleanup fails, the block throws the error, also when your work succeeded. If
the caller must get the result of the work, call `disposeAsync()` in `finally`
and handle its error there.

Each value uses at most one cleanup hook. Kizuna selects the hook from this
priority order:

| Container API | Hook priority |
|---|---|
| `disposeAsync()` | `[Symbol.asyncDispose]` → `[Symbol.dispose]` → `dispose()` |
| `dispose()` | `[Symbol.dispose]` → `dispose()` → `[Symbol.asyncDispose]` |

The async API waits for the selected hook. If the sync API receives a Promise,
cleanup starts, but the API cannot wait for it. Kizuna then reports a
`TypeError` in the `DisposalError`.

#### Cleanup order

Kizuna gets cleanup order from the dependencies of each registration. It cleans
a consumer before its dependencies. A dependency is a declared key or a key
that the creation of a value resolved.

For example, `UserService` can depend on `UserRepository`. The repository can
depend on `DatabasePool`. Kizuna cleans these values in this order:

1. `UserService`
2. `UserRepository`
3. `DatabasePool`

The async API runs independent graph branches in parallel. Kizuna does not
define their relative completion order. All services under a multi-registration
key are part of the graph.

The sync API cleans the graph layer by layer. Inside a layer, it cleans the
newest value first.

By default, all independent asynchronous cleanup hooks start at the same time.
You can limit how many run at the same time, also in scopes. For example, use
`build({ maxAsyncDisposalConcurrency: 4 })` to stay below the connection limit
of a database. The limit applies to each disposal call, so two disposals that
run at the same time can each use it. The value must be a positive integer. The
other hooks wait in the order in which their services become ready for cleanup.
A dependency still starts its cleanup only after its consumers. A low limit
makes shutdown take longer when many hooks are slow, so keep it within the time
that your platform allows for a shutdown.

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
Each scope is therefore cleaned in the order of its own lookups. If you dispose
a scope after its root, the scope keeps the plan that the root had at its
release.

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

#### Promise factories

Singleton and scoped factories can return Promises. The async API waits for a
stored Promise and cleans its resolved value. The container does not track
transient values or transient Promises. A caller that still awaits a stored
singleton or scoped Promise can receive its value after the cleanup of that
value. Read [Promise Factory Values](#promise-factory-values).

#### Errors and final state

Both methods attempt all cleanup operations. If one or more operations fail,
`dispose()` throws a `DisposalError`. The `disposeAsync()` method rejects with
the same error type. The `errors` property contains the original errors. Kizuna
does not write these errors to the console.

For errors that a container throws, the `failures` property adds the service
key, lifetime, and cleanup operation. This context identifies the service that
failed.

`DisposalError` extends the JavaScript `AggregateError` class. It reports
multiple cleanup errors and does not represent a domain aggregate.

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

A cleanup hook can call `disposeAsync()` of its own container or scope before
its first `await`. That call resolves immediately. This also applies to the hook
of a Promise value: Kizuna starts that hook after the Promise settles, and the
rule counts from that start. The rule covers the container or scope that owns
the hook, not another container whose disposal waits for this one. After an
`await`, the hook must not wait for `disposeAsync()` of its own container or
scope. Such a hook waits for itself, and the disposal never finishes.

#### When `disposeAsync()` never settles

`disposeAsync()` waits for the Promise of an `async` factory. It also waits for
a cleanup that already runs. If the factory or the cleanup hook waits for this
disposal, no Promise settles. Kizuna cannot detect this after an `await`.
[ADR-014](./docs/adr/014-self-waiting-disposal.md) gives the reasons.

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

If your shutdown needs a time limit, pass a `DisposeAsyncOptions` signal:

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

## 🏗️ Advanced Patterns

### 🌍 **Multiple Containers for Domain Separation**

Borrowing fits applications that use separate containers inside one process.
One root container can own shared infrastructure, such as a logger, metrics
collector, or connection pool. A domain container can import only the instances
that its services need.

Kizuna does not enforce domain boundaries. Separate registries restrict
resolution to registered keys. Application code still controls imports,
cross-domain calls, and data ownership.

This pattern prevents duplicate resources and keeps each domain registry small.
It also creates a lifetime dependency. The shared container must outlive every
borrower.

When the domains share most registrations, use a single container. Do not use
borrowing for request state or communication between processes.

```typescript
// Shared infrastructure
const Config = interfaceToken<IConfig>()('Config');

const sharedContainer = new ContainerBuilder()
  .registerSingleton('Logger', Logger)
  .registerSingleton('EmailService', EmailService, ['Logger'])
  .registerSingletonInterface(Config, DatabaseConfig)
  .build();

// User domain container
const userContainer = new ContainerBuilder()
  .borrowSingletonFrom(sharedContainer, 'Logger')
  .borrowSingletonFrom(sharedContainer, 'EmailService')
  .registerScoped('UserService', UserService, ['Logger'])
  .registerScoped('UserNotificationService', UserNotificationService, ['EmailService'])
  .build();

// Order domain container
const orderContainer = new ContainerBuilder()
  .borrowSingletonFrom(sharedContainer, 'Logger')
  .registerScoped('OrderService', OrderService, ['Logger'])
  .registerScoped('PaymentService', PaymentService, ['Logger'])
  .build();

const userScope = userContainer.startScope();
const orderScope = orderContainer.startScope();

try {
  const userService = userScope.get('UserService');
  const orderService = orderScope.get('OrderService');
} finally {
  userScope.dispose();
  orderScope.dispose();
}

// Dispose borrowers before their source.
userContainer.dispose();
orderContainer.dispose();
sharedContainer.dispose();
```

The source must be a root container. It must directly own the singleton.
You cannot lend scoped, transient, multi-service, or borrowed registrations.
Pass one fixed key or one interface token to each `borrowSingletonFrom()` call. A union
such as `'primary' | 'replica'` does not compile, because the call borrows one singleton.
A scope cannot lend a singleton. The source must outlive all borrowers and
their scopes, including the cleanups that an aborted disposal of a borrower
starts later. A borrower never runs cleanup hooks on the borrowed value.

The borrowed key remains in the domain dependency graph. Validation can see the
dependency. The source container still controls cleanup of the value.

### 🧩 **Builder Modules**

A module is a function that registers the services of one part of an
application. It receives a builder, registers its services on it, and returns
it. `include()` runs the module and keeps all registrations above it:

```typescript
const bookingModule = (
  builder: ContainerBuilder<{ logger: Logger; clock: Clock }>,
) =>
  builder
    .registerSingleton('bookingRepository', BookingRepository, ['logger'])
    .registerScoped('bookingService', BookingService, ['bookingRepository', 'clock']);

const container = new ContainerBuilder()
  .registerSingleton('logger', ConsoleLogger)
  .registerSingleton('clock', SystemClock)
  .registerSingleton('mailer', SmtpMailer)
  .include(bookingModule)
  .build();

container.get('mailer');                      // Type: SmtpMailer
container.startScope().get('bookingService'); // Type: BookingService
```

The parameter type of the module names the keys that it needs. Inside the
module, TypeScript checks each registration form against these keys: constructor
keys, key arrays, and `get()` or `getAll()` in a factory. `include()` checks
that the builder has each of these keys with a type that fits. TypeScript
reports an error at the `include()` call if a key is missing. It reports an
error if the type of a key is not assignable to the type that the module needs.
It also reports an error if a key has one registration where the module needs
multiple, or the reverse. TypeScript cannot see the reverse for a key typed
`unknown`, `object`, `{}`, or an empty class or interface in the registry of a
module. Do not make a key optional in the registry of a module. Kizuna has no
optional dependencies, and `include()` does not add an optional key.

A module can call `include()` for another module. The keys of a module and the
keys above it share one registry. A module can add services to a
multi-registration key above it with an `add*()` method. If the module needs or
adds a service type that the key above does not cover, `getAll()` returns the
union of both types after `include()`. A `register*()` call for a key that is
already registered throws a `RegistrationConflictError`, as in one chain. If
the module is not a function or does not return the builder that it received,
`include()` throws an `InvalidModuleError`. The registrations that a module
made before an error stay on the builder, so do not build it after the error.

Split a large container into modules. In one chain of calls, TypeScript works with the
types of all earlier registrations at each call. With TypeScript 5.2 to 7.0, a chain of
400 services needed about 4 seconds to compile, and eight modules of 50 services needed
less than one second. With 600 services in one chain, the compilers before TypeScript 7
stopped with a crash. We recommend modules from about 200 services on.

Annotate the builder parameter of each module, as the examples do. Without the
annotation, for example `.include((b) => b.register...)`, the compile time can
double with each module: TypeScript 7.0 then needs some seconds for 15 modules,
and more for each next one.

In one chain, each include or `add*()` call can add a service type of its own to
one key. TypeScript accepts a limited number of such calls: about 16 with
TypeScript 5.2 and about 45 with TypeScript 5.9 to 7.0. After that, it reports
error TS2589, "Type instantiation is excessively deep and possibly infinite".
Give the services of such a key one common type, for example
`addSingletonFactory('handlers', (): Handler => new AuditHandler())`, so that
the key keeps that type.

Give a module the exact registry that it needs. Do not make it generic over
its registry, for example
`<TRegistry extends { logger: Logger }>(builder: ContainerBuilder<TRegistry>)`.
TypeScript cannot tell whether a key of a generic registry has one or multiple
registrations, so most registrations in such a module fail to compile.

### 🧪 **Testing with Type-Safe Mocks**

```typescript
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ContainerBuilder } from '@shirudo/kizuna';

interface User {
  id: string;
  name: string;
}

interface UserDatabase {
  createUser(name: string): User;
}

interface UserLogger {
  log(message: string): void;
}

class UserService {
  constructor(
    private database: UserDatabase,
    private logger: UserLogger,
  ) {}

  createUser(input: { name: string }): User {
    this.logger.log(`Creating ${input.name}`);
    return this.database.createUser(input.name);
  }
}

class MockDatabase implements UserDatabase {
  readonly createdNames: string[] = [];

  createUser(name: string): User {
    this.createdNames.push(name);
    return { id: 'test-1', name };
  }
}

class MockLogger implements UserLogger {
  readonly messages: string[] = [];

  log(message: string): void {
    this.messages.push(message);
  }
}

function createTestContainer() {
  return new ContainerBuilder()
    .registerSingleton('Logger', MockLogger)
    .registerSingleton('Database', MockDatabase)
    .registerScoped('UserService', UserService, ['Database', 'Logger'])
    .build();
}

type TestContainer = ReturnType<typeof createTestContainer>;
type TestScope = ReturnType<TestContainer['startScope']>;

describe('UserService', () => {
  let testContainer: TestContainer;
  let scope: TestScope;

  beforeEach(() => {
    testContainer = createTestContainer();
    scope = testContainer.startScope(); // UserService is scoped
  });

  afterEach(() => {
    scope.dispose();
    testContainer.dispose();
  });

  it('creates a user with typed test doubles', () => {
    const userService = scope.get('UserService');
    const user = userService.createUser({ name: 'Test User' });

    expect(user).toEqual({ id: 'test-1', name: 'Test User' });
    expect(testContainer.get('Database').createdNames).toEqual(['Test User']);
  });
});
```

If a function receives the container, pass it a real container with test doubles, as
above. An object that implements `ServiceContainer` by hand needs all methods of the
interface. Write the return type of `runInScope()` in full, because TypeScript does not
accept the inferred type:

```typescript
async runInScope<T>(work: (scope: ServiceContainer<Services>) => T): Promise<Awaited<T>> {
  return await work(this);
}
```

### ⚙️ **Environment-Specific Configuration**

```typescript
const container = new ContainerBuilder()
  .registerSingletonFactory('Config', () => ({
    environment: process.env.NODE_ENV || 'development',
    database: { url: process.env.DATABASE_URL },
    redis: { url: process.env.REDIS_URL },
    smtp: { url: process.env.SMTP_URL }
  }))
  
  .registerSingletonFactory('EmailService', (container) => {
    const config = container.get('Config');
    
    // Environment-specific implementations
    return config.environment === 'production'
      ? new SMTPEmailService(config.smtp)
      : new MockEmailService();
  }, 'Config')
  
  .registerSingletonFactory('Cache', (container) => {
    const config = container.get('Config');
    
    return config.redis.url
      ? new RedisCache(config.redis.url)
      : new InMemoryCache();
  }, 'Config')
  
  .build();
```

### 🔀 **Variants of One Base Configuration**

Each registration method changes the builder and returns the same builder. It
does not return a copy. Two variants that you register on one base builder
are therefore one builder:

- Each variant contains the registrations of both.
- A key that both variants register throws a `RegistrationConflictError`.
- After a successful `build()`, a registration or a second `build()` throws
  a `BuilderAlreadyBuiltError`.

```typescript
// Wrong: `app`, `test`, and `base` are the same builder.
const base = new ContainerBuilder().registerSingleton('logger', Logger);
const app = base.registerSingleton('smtpMailer', SmtpMailer);
const test = base.registerSingleton('fakeMailer', FakeMailer);
app.build();  // This container also contains 'fakeMailer'.
test.build(); // Throws BuilderAlreadyBuiltError.
```

Write a function that creates the base builder, and call it once for each
variant:

```typescript
function createBaseBuilder() {
  return new ContainerBuilder().registerSingleton('logger', Logger);
}

const app = createBaseBuilder().registerSingleton('mailer', SmtpMailer).build();
const test = createBaseBuilder().registerSingleton('mailer', FakeMailer).build();
```

## 📚 Examples

Read the examples in the [`examples/`](./examples) directory:

- **[`unified-container-example.ts`](./examples/unified-container-example.ts)** - Complete unified API demonstration
- **[`multiple-containers-domain-separation.ts`](./examples/multiple-containers-domain-separation.ts)** - E-commerce app with domain separation
- **[`validation-example.ts`](./examples/validation-example.ts)** - Configuration validation patterns

## 📖 API Reference

### Terms

- **Container**: an object that resolves registered services. The
  `ServiceContainer` type describes it.
- **Root container**: the container that `build()` returns. It owns its
  singleton registrations and can lend them. By default, it rejects scoped
  services. Its type is `RootServiceContainer`.
- **Scope**: a container that `startScope()` returns. It creates its own scoped
  instances and uses the singletons of its root container.
- **Factory**: a function that creates a service. With an array of dependency keys, it
  receives the resolved values. Without it, it receives a container: a singleton factory
  gets the singleton resolver of the root, and each other factory gets the container that
  resolves the service.

### Package Exports

The package root exports these runtime values:

- `ContainerBuilder`
- `interfaceToken`
- `ServiceContainerToken`
- `CircularDependencyError`
- `CaptiveDependencyError`
- `ScopeRequiredError`
- `ContainerValidationError`
- `DisposalError`
- `ServiceNotRegisteredError`
- `RegistrationKindError`
- `ServiceResolutionError`
- `ContainerDisposedError`
- `DisposalInProgressError`
- `RegistrationConflictError`
- `BuilderAlreadyBuiltError`
- `InvalidServiceKeyError`
- `InvalidBuildOptionsError`
- `InvalidRegistrationError`
- `InvalidScopeValuesError`
- `InvalidModuleError`
- `SingletonBorrowError`

It also exports these public types:

- `RootServiceContainer`
- `ServiceContainer`
- `ScopeArguments`
- `ScopeOptions`
- `ScopeValueDeclaration`
- `BaseScopeOptions`
- `NoDeclaredScopeValues`
- `MultiRegistration`
- `RegistrationKind`
- `SingletonBorrowFailureReason`
- `InterfaceToken`
- `DisposalFailure`
- `DisposalOperation`
- `ContainerBuildOptions`
- `DiagnosticsOptions`
- `DisposeAsyncOptions`
- `DisposalMode`
- `DisposalSignal`
- `ServiceLifetime`
- `DiagnosticListener`
- `DiagnosticListenerErrorHandler`
- `DiagnosticLevel`
- `DiagnosticEvent`
- `DiagnosticContainerKind`
- `UnawaitedCleanupFailedEvent`
- `ContainerBuiltEvent`
- `ScopeStartedEvent`
- `ContainerDisposedEvent`
- `ServiceCreatedEvent`
- `DisposableTransientEvent`
- `UndeclaredDependencyEvent`
- `ValidationIssue`
- `DisposedRegistrationIssue`
- `MissingDependencyIssue`
- `CaptiveDependencyIssue`
- `CircularDependencyIssue`
- `ValidationIssueCode`
- `ValidationPathSegment`

Concrete providers, lifecycle classes, wrappers, and builder helper types are
internal.

Read the [public API hardening migration](./docs/migrations/public-api-hardening.md)
when you update code that imported an internal symbol.

### Compatibility

Kizuna follows [Semantic Versioning](https://semver.org). From version 1.0.0,
a release that breaks one of these parts gets a new major version:

- the values and types that the package root exports, except as listed below
- the documented behavior of the container and the builder
- the `code` and the fields of each error, validation issue, and diagnostic event

These changes can come in a minor version. Prepare your code for them:

- **New codes.** A new version can add an error class, a validation issue, or a
  diagnostic event. If you use `switch` on a `code`, add a `default` branch. The list
  of codes is open for each other use too. For example, a `Record` type that needs an
  entry for each code does not compile after a new code.
- **New methods and options.** `ServiceContainer` can get new methods. An object
  of your own that implements the whole interface then does not compile until
  you add them. In tests, build a real container with replaced registrations
  instead.
- **New fields and values.** An error, an issue, or an event can get more fields, and
  a field with fixed values, such as `reason`, can get a new value. If you use
  `switch` on such a field, add a `default` branch.
- **End of support for a Node.js version.** A minor version can drop a Node.js release
  line that the Node.js project no longer maintains.
- **A higher minimum version of TypeScript.** A minor version can drop TypeScript
  versions that are more than two years old. The changelog names the new minimum, and
  the peer dependency range changes with it. A patch version never raises the minimum.
- **Corrected types.** A minor version can reject code that compiled before but fails at
  runtime, or whose types did not match the values at runtime.
- **Support for a new version of TypeScript.** A new TypeScript version can reject code
  that compiled before. A minor or patch version of Kizuna can change its types to
  support the new version.

The removal of an API comes only with a new major version. A minor version can mark
the API as deprecated first.

These parts have no guarantee, and any version can change them:

- the text of messages
- the constructors of the error classes; only Kizuna creates these errors
- classes that extend `ContainerBuilder`, and its `protected` members
- everything that the package root does not export, and declarations with the
  tag `@internal`
- the largest number of services in one container that TypeScript can compile. The
  compiler limits the size and the depth of types, and these limits can change with
  each TypeScript version
- the use of two installed copies of Kizuna together. Their types do not match, and
  `instanceof` is `false` for an error of the other copy. Check the `code` of the error
  instead. A library that uses Kizuna in its public API must declare it as a peer
  dependency, so that the application installs one copy

### interfaceToken

Creates a reusable token that carries an interface type and one fixed string key:

```typescript
const EmailService = interfaceToken<IEmailService>()('EmailService');
```

Pass the token to an interface registration method, `container.get()`,
`borrowSingletonFrom()`, or the key array of a constructor or a factory. A token holds
one registration, so `add*()` methods and `container.getAll()` do not accept it. For
several implementations, use a string key.

### ContainerBuilder

The main class for configuring your dependency injection container.

Each registration method returns the same builder, with the registry type
extended. Do not create two variants from one builder. Read
[Variants of One Base Configuration](#-variants-of-one-base-configuration).

#### Constructor Registration Methods

The class and interface methods take the dependency keys as one array after the
class, for example `registerScoped('userService', UserService, ['db', 'logger'])`.

```typescript
// Singleton lifetime
.registerSingleton<K, TCtor>(key: LiteralServiceKey<K>, serviceType: TCtor, ...dependencies: DependencyArguments<TRegistry, ConstructorParameterTuples<TCtor>>)
.registerSingletonInterface<TToken extends InterfaceToken<unknown, string>, TCtor extends ServiceConstructor>(token: TToken, implementationType: InterfaceImplementationConstructor<InterfaceTokenService<TToken>, TCtor>, ...dependencies: DependencyArguments<TRegistry, ConstructorParameterTuples<TCtor>>)
.registerSingletonFactory<K, const TKeys, T>(key: LiteralServiceKey<K>, dependencies: TKeys, factory: (...values: InjectedValues<TRegistry, TKeys>) => T)
.registerSingletonFactory<K, T>(key: LiteralServiceKey<K>, factory: (container: ServiceContainer<TRegistry>) => T, ...dependencies: Array<keyof TRegistry & string>)

// Scoped lifetime (one instance per scope)
.registerScoped<K, TCtor>(key: LiteralServiceKey<K>, serviceType: TCtor, ...dependencies: DependencyArguments<TRegistry, ConstructorParameterTuples<TCtor>>)
.registerScopedInterface<TToken extends InterfaceToken<unknown, string>, TCtor extends ServiceConstructor>(token: TToken, implementationType: InterfaceImplementationConstructor<InterfaceTokenService<TToken>, TCtor>, ...dependencies: DependencyArguments<TRegistry, ConstructorParameterTuples<TCtor>>)
.registerScopedFactory<K, const TKeys, T>(key: LiteralServiceKey<K>, dependencies: TKeys, factory: (...values: InjectedValues<TRegistry, TKeys>) => T)
.registerScopedFactory<K, T>(key: LiteralServiceKey<K>, factory: (container: ServiceContainer<TRegistry>) => T, ...dependencies: Array<keyof TRegistry & string>)

// Transient lifetime (new instance every time)
.registerTransient<K, TCtor>(key: LiteralServiceKey<K>, serviceType: TCtor, ...dependencies: DependencyArguments<TRegistry, ConstructorParameterTuples<TCtor>>)
.registerTransientInterface<TToken extends InterfaceToken<unknown, string>, TCtor extends ServiceConstructor>(token: TToken, implementationType: InterfaceImplementationConstructor<InterfaceTokenService<TToken>, TCtor>, ...dependencies: DependencyArguments<TRegistry, ConstructorParameterTuples<TCtor>>)
.registerTransientFactory<K, const TKeys, T>(key: LiteralServiceKey<K>, dependencies: TKeys, factory: (...values: InjectedValues<TRegistry, TKeys>) => T)
.registerTransientFactory<K, T>(key: LiteralServiceKey<K>, factory: (container: ServiceContainer<TRegistry>) => T, ...dependencies: Array<keyof TRegistry & string>)
```

`LiteralServiceKey`, `InterfaceTokenService`, `InterfaceImplementationConstructor`, `ConstructorParameterTuples`, `DependencyArguments`, and `InjectedValues` are internal types. The builder infers them from each call. `DependencyArguments` is one array of keys, or no argument when the constructor needs none. `InjectedValues` maps each key in `TKeys` to the value that a constructor dependency on that key receives. For a rest element or a key array without a fixed length, the value type also includes `undefined`.

#### Multi-Registration Methods

```typescript
// Append services under a shared key (resolved via getAll())
.addSingleton<K, TCtor>(key: LiteralServiceKey<K>, serviceType: TCtor, ...dependencies: DependencyArguments<TRegistry, ConstructorParameterTuples<TCtor>>)
.addScoped<K, TCtor>(key: LiteralServiceKey<K>, serviceType: TCtor, ...dependencies: DependencyArguments<TRegistry, ConstructorParameterTuples<TCtor>>)
.addTransient<K, TCtor>(key: LiteralServiceKey<K>, serviceType: TCtor, ...dependencies: DependencyArguments<TRegistry, ConstructorParameterTuples<TCtor>>)
.addSingletonFactory<K, const TKeys, T>(key: LiteralServiceKey<K>, dependencies: TKeys, factory: (...values: InjectedValues<TRegistry, TKeys>) => T)
.addSingletonFactory<K, T>(key: LiteralServiceKey<K>, factory: (container: ServiceContainer<TRegistry>) => T, ...dependencies: Array<keyof TRegistry & string>)
.addScopedFactory<K, const TKeys, T>(key: LiteralServiceKey<K>, dependencies: TKeys, factory: (...values: InjectedValues<TRegistry, TKeys>) => T)
.addScopedFactory<K, T>(key: LiteralServiceKey<K>, factory: (container: ServiceContainer<TRegistry>) => T, ...dependencies: Array<keyof TRegistry & string>)
.addTransientFactory<K, const TKeys, T>(key: LiteralServiceKey<K>, dependencies: TKeys, factory: (...values: InjectedValues<TRegistry, TKeys>) => T)
.addTransientFactory<K, T>(key: LiteralServiceKey<K>, factory: (container: ServiceContainer<TRegistry>) => T, ...dependencies: Array<keyof TRegistry & string>)
```

#### Cross-Container Composition

```typescript
.borrowSingletonFrom<TSourceRegistry, K>(source: RootServiceContainer<TSourceRegistry>, key: K)
.borrowSingletonFrom<TSourceRegistry, TToken>(source: RootServiceContainer<TSourceRegistry>, token: TToken)
```

The source must be the root container that registered and owns the singleton.
Scopes and borrowers cannot lend a registration.

#### Modules

```typescript
.include<TModuleRegistry>(module: (builder: ContainerBuilder<TRegistry>) => ContainerBuilder<TModuleRegistry>)
```

The returned builder has the registry above and the new keys of the module.
Read [Builder Modules](#-builder-modules).

#### Scope Values

```typescript
.declareScopeValue<TToken>(token: TToken) // Each scope receives the value in startScope({ values })
```

Read [Pass values to a scope](#pass-values-to-a-scope).

#### Container Management

```typescript
.build(options?: ContainerBuildOptions): RootServiceContainer<TRegistry> // { validation?, diagnostics?, maxAsyncDisposalConcurrency?, rootScopedServices? }
.validate(): readonly ValidationIssue[]                // Validate the dependency graph
.keyCount: number                                      // Number of registered keys (a multi-registration key counts once)
.registrationCount: number                             // Number of registrations (each add*() call counts)
.isRegistered(key: string): boolean                    // Check if service is registered
.getRegisteredKeys(): string[]                 // List all registered keys
```

### RootServiceContainer and ServiceContainer

`build()` returns a `RootServiceContainer`. This type can lend owned singletons.
`startScope()` returns a `ServiceContainer`. A scope cannot lend services.

```typescript
interface RootServiceContainer<TRegistry>
  extends ServiceContainer<TRegistry> {}

interface ServiceContainer<TRegistry> {
  // K: a key from register*() or an interface token
  get<K extends keyof TRegistry>(key: K): TRegistry[K];                  // Resolve one service
  get(token: typeof ServiceContainerToken): ServiceContainer<TRegistry>; // Get the current container
  // K: a key from add*(); TRegistry[K] is MultiRegistration<T>
  getAll<K extends keyof TRegistry>(key: K): T[];                        // Resolve all services of the key
  // options: required when the builder declared scope values
  startScope(options?: ScopeOptions<TRegistry>): ServiceContainer<TRegistry>; // Create new scope
  runInScope<T>(work: (scope: ServiceContainer<TRegistry>) => T, options?: ScopeOptions<TRegistry>): Promise<Awaited<T>>; // Run work in a new scope, then dispose it
  dispose(): void;                                            // Synchronous cleanup
  disposeAsync(options?: DisposeAsyncOptions): Promise<void>; // Await async cleanup; options.signal stops the wait
  [Symbol.dispose](): void;                                   // TC39 `using` syntax
  [Symbol.asyncDispose](): Promise<void>;                     // TC39 `await using` syntax
}
```

Disposal attempts all cleanup operations before it reports failures. The sync
API throws one `DisposalError`. The async API rejects with one `DisposalError`
after all cleanup operations settle. The resource-management symbols use the
same behavior.

`ServiceContainerToken` is an explicit infrastructure token. Calling
`container.get(ServiceContainerToken)` returns the current root container or
scope. This symbol token is separate from string keys such as
`"ServiceContainer"` or `"ServiceProvider"`. Those strings remain available for
normal user registrations. Other constructors are not resolution keys. Resolve
registered services through their string keys.

#### Typing helper functions

Give a helper function the exact registry that it needs. A container with more
registrations is assignable to this type:

```typescript
function useLogger(container: ServiceContainer<{ logger: Logger }>) {
  return container.get('logger');
}

function runPlugins(container: ServiceContainer<{ plugins: MultiRegistration<Plugin> }>) {
  return container.getAll('plugins');
}
```

Do not make the helper generic over its registry, for example
`<TRegistry extends { logger: Logger }>(container: ServiceContainer<TRegistry>)`.
TypeScript cannot tell whether a key of a generic registry has one or multiple
registrations, so `get()` and `getAll()` reject the key. The same applies to
[builder modules](#-builder-modules).

### Error Contracts

Each error that Kizuna throws has an exported class, with one exception: an
argument of the wrong type can give a plain `TypeError`. Examples are a `signal` that
is not an `AbortSignal`, or an unknown option of `startScope()` or `disposeAsync()`.
Each class has a literal `code` and the fields that a caller
needs. Check `instanceof` or `code`. Do not parse the message, because the message
text can change.

| Class | `code` | Fields | Thrown when |
| --- | --- | --- | --- |
| `ServiceNotRegisteredError` | `SERVICE_NOT_REGISTERED` | `serviceKey` | `get()` or `getAll()` receives a key without a registration |
| `RegistrationKindError` | `REGISTRATION_KIND_MISMATCH` | `serviceKey`, `registrationKind` | `get()` receives an `add*()` key, or `getAll()` receives a `register*()` key |
| `ServiceResolutionError` | `SERVICE_RESOLUTION_FAILED` | `serviceKey`, `cause` | a factory, a constructor, or a dependency fails during resolution |
| `CircularDependencyError` | `CIRCULAR_DEPENDENCY` | `path` | resolution enters a key that it is already resolving |
| `CaptiveDependencyError` | `CAPTIVE_DEPENDENCY` | `path` | a singleton resolves a scoped service through its resolver |
| `ScopeRequiredError` | `SCOPE_REQUIRED` | `path` | the root container resolves a scoped service, also through a transient service or `getAll()`, and the build option `rootScopedServices` is `'reject'`. For a declared scope value, also with `'allow'` |
| `ContainerDisposedError` | `CONTAINER_DISPOSED` | — | code uses a container or scope after its disposal started |
| `DisposalError` | `DISPOSAL_FAILED` | `errors`, `failures` | one or more cleanup operations fail |
| `DisposalInProgressError` | `DISPOSAL_IN_PROGRESS` | — | `dispose()` runs while `disposeAsync()` of the same container still cleans up |
| `ContainerValidationError` | `CONTAINER_VALIDATION_FAILED` | `issues` | `build()` finds an invalid graph |
| `RegistrationConflictError` | `REGISTRATION_CONFLICT` | `serviceKey`, `existingKind`, `requestedKind` | a registration reuses a key |
| `BuilderAlreadyBuiltError` | `BUILDER_ALREADY_BUILT` | — | code registers a service or calls `build()` again after `build()` |
| `InvalidServiceKeyError` | `INVALID_SERVICE_KEY` | `serviceKey` | a registration, dependency, or resolution key is not a valid string. Extends `TypeError` |
| `InvalidBuildOptionsError` | `INVALID_BUILD_OPTIONS` | `option`, `value` | `build()` receives invalid options:<br>- options or a `diagnostics` option that is not a plain object<br>- an option that does not exist<br>- a `null` value<br>- an unsupported `validation` mode, `rootScopedServices` value, or `diagnostics.level`<br>- a `maxAsyncDisposalConcurrency` that is not a positive integer<br>- a `diagnostics.listener` or `diagnostics.onListenerError` that is not a function<br>`option` is the path, or `options` for the object itself. Extends `TypeError` |
| `InvalidRegistrationError` | `INVALID_REGISTRATION` | `serviceKey` | a factory registration has no factory function, or a constructor registration has no class. Or the dependency keys of a class are not in one array, or a call has more arguments after its key array than the factory. Extends `TypeError` |
| `InvalidScopeValuesError` | `INVALID_SCOPE_VALUES` | `missing`, `unknown`, `thenable` | `startScope()` or `runInScope()` receives no value for a declared key, a key that is not declared, a Promise or another thenable, or `values` that are not an object. Extends `TypeError` |
| `InvalidModuleError` | `INVALID_MODULE` | — | `include()` receives a module that is not a function, or a module that does not return the builder that it received. Extends `TypeError` |
| `SingletonBorrowError` | `SINGLETON_BORROW_FAILED` | `serviceKey`, `reason` | `borrowSingletonFrom()` cannot borrow the singleton |

`registrationKind`, `existingKind`, and `requestedKind` have the type
`RegistrationKind` (`'single' | 'multi'`). `reason` has the type
`SingletonBorrowFailureReason`: `INCOMPATIBLE_SOURCE`, `INVALID_REFERENCE`,
`SOURCE_IS_SCOPE`, `MULTI_REGISTRATION`, `NOT_REGISTERED`, `NOT_SINGLETON`, or
`NOT_OWNED`.

A `ServiceResolutionError` holds the original error as its `cause`. When a
dependency fails, the `cause` of the requested key is the error of that
dependency. Kizuna does not wrap a `CaptiveDependencyError`, a
`CircularDependencyError`, or a `ScopeRequiredError` in a `ServiceResolutionError`:

```typescript
try {
  scope.get('userService');
} catch (error) {
  if (error instanceof ServiceResolutionError) {
    console.error(`Could not create ${error.serviceKey}`, error.cause);
  }
}
```

A `DisposalError` from `dispose()` contains a `TypeError` for a service whose
cleanup needs a Promise. Use `disposeAsync()` for such services.

`dispose()` and `disposeAsync()` close a container before they run any cleanup.
From then on, the container and all of its registrations reject resolution, also
when a dependency starts the disposal while a service resolves. A call on the
disposed container itself throws `ContainerDisposedError`. A live container or
scope can meet another disposed container. An example is a scope that requests a
singleton of a disposed root container. Then it throws a
`ServiceResolutionError` with the key that it resolved. The `cause` of this
error is the `ContainerDisposedError`.

If a singleton or scoped factory disposes its own container or scope, the
resolution throws a `ContainerDisposedError`. The same applies when a
diagnostics listener disposes the container during `SERVICE_CREATED`. If the
last factory in a `getAll()` call closes the container, Kizuna rejects the whole
group when it contains a cached service. The cleanup of an earlier member can
already be complete.

If `getAll()` throws, its members count as not received. Kizuna handles a
pending cached `Promise` that no other lookup returned, and the next lookup
returns a new one, as described under Promise Factory Values. A retry after
rejection creates a new Promise. Kizuna handles discarded transient
Promises immediately, without starting lazy thenables or cleaning up transient
values. A failed lookup adds no dependency, even if a factory catches the error.

The original owner still cleans up an alias, even if the factory returns it
after shutdown starts or its Promise settles after `dispose()`. A scope
that outlives its root can still clean up its own services. Its cleanup
order includes dependencies that a factory resolved before closing the root
if the factory returned a value. The application must dispose the scope.

A singleton factory that disposes its resolver disposes the root, even when
a scope asked for the singleton. For a new value that the factory owns,
cleanup depends on when shutdown started.

- After `dispose()`, the value uses its synchronous cleanup. A cleanup failure
  becomes the `cause`. An asynchronous cleanup or a Promise value produces the
  same `TypeError` cause that `dispose()` reports for such services.
- After `disposeAsync()`, the value uses its asynchronous cleanup. Its
  registration waits for that cleanup before its declared dependencies start
  their cleanup, as in the normal disposal order. A cleanup failure appears in
  the `DisposalError`.
- If a dependency's `then` getter starts `disposeAsync()` while Kizuna checks
  for aliases, the factory already returned. Disposal waits for the returned
  Promise and its cleanup before releasing the dependency.
- The shutdown can start while the factory runs, or while Kizuna reads the
  `then` property of the result. Then the Promise itself can wait for
  `disposeAsync()`. In this case disposal does not wait for the Promise. Cleanup
  starts when the Promise fulfills. If the cleanup hook fails, a [diagnostics
  listener](#diagnostics) receives `UNAWAITED_CLEANUP_FAILED`. Without a
  listener, Kizuna drops the failure. A rejected factory Promise produces no
  value to clean up.

`dispose()` cleans up all services before the factory can return, so after
`dispose()` Kizuna cleans up the value after its dependencies. A transient
factory that disposes its container still returns its value: Kizuna does not
track transient values, so the caller owns it.

An `async` factory must not wait for the disposal of its own container or
scope after its first `await`. At that point, Kizuna caches the factory's
Promise, and `disposeAsync()` waits for that Promise before it cleans up the
value. A factory that then waits for `disposeAsync()` waits for itself, so
neither Promise settles.

### Diagnostics

Kizuna never writes to the console. Pass a listener to `build()` to receive
diagnostic events, for example in your application logger. Use a listener in
production, at least for `error` events: Kizuna reports some cleanup failures
only through the listener.

```typescript
// The logger exists before the container. pino writes an Error in the field
// `error` as {} unless a serializer is set.
const logger = pino({ serializers: { error: pino.stdSerializers.err } });

const container = builder
  .registerSingletonFactory('logger', () => logger)
  .build({
    diagnostics: {
      level: 'debug', // optional, the default is 'warn'
      listener: ({ level, message, ...fields }) =>
        logger[level](fields, message),
    },
  });
```

The `logger` registration owns `logger`, because its factory returns an
object that exists outside the container. If `logger` has a cleanup hook, the
root container calls it at shutdown.
[Factory dependencies](#factory-dependencies) explains this rule and how to
avoid it.

Each event has a `code`, a `level`, and a `message`. The level names match
common logger methods, so the listener above logs every event without knowing
its code. It passes all other fields of the event as structured fields. It
leaves out `level` and `message`, because the logger writes its own level and
message.

`UNAWAITED_CLEANUP_FAILED` carries the reason of the failure in `error`. Many
JSON loggers write an `Error` as `{}`, because its message and stack are not
enumerable. Configure the logger to write both, as the example does for pino.

| `code` | `level` | Fields |
| --- | --- | --- |
| `UNAWAITED_CLEANUP_FAILED` | `error` | `serviceKey`, `lifetime`, `operation`, `error` |
| `CONTAINER_BUILT` | `debug` | `keyCount`, `registrationCount`, `validation` |
| `SCOPE_STARTED` | `debug` | none |
| `CONTAINER_DISPOSED` | `debug` | `container`, `mode`, `failureCount` |
| `SERVICE_CREATED` | `debug` | `serviceKey`, `lifetime`, `container`, `path` |
| `DISPOSABLE_TRANSIENT` | `warn` | `serviceKey`, `container`, `path` |
| `UNDECLARED_DEPENDENCY` | `warn` | `serviceKey`, `lifetime`, `dependencyKey` |

- `UNAWAITED_CLEANUP_FAILED` reports a cleanup failure when no caller received the error:
  - the Promise value of a factory that disposed its own container with
    `disposeAsync()`
  - an asynchronous cleanup that `dispose()` started but cannot wait for
  - a cleanup that fails after the work of `runInScope()` failed, because the caller
    gets the error of the work
  - a cleanup that fails after the signal of `disposeAsync()` aborts
  - a cleanup that starts after the abort, in the background

  Usually no other channel reports these failures. Without a
  listener, Kizuna drops them: no event, no log, and no rejection.
- The `level` option is a threshold. The default `warn` delivers `error` and
  `warn` events. `error` delivers only `error` events. `debug` delivers all
  events.
- `UNDECLARED_DEPENDENCY` reports a creation that resolved a key with a lookup
  of its own, while its registration does not declare that key. A lookup of its
  own goes through the container that its factory received, or through any
  container of the root that the creation calls. Kizuna does not count the keys
  that it injects for a declared key. `build()` and `validate()` see only
  declared keys, so they cannot check a missing key, a cycle, or a captive
  dependency through this lookup. Declare the key after the factory, or use the
  form with a key array. A factory that chooses its key at runtime reports each
  key that it resolves. Declare every key that it can choose, or ignore the code
  in the listener. Do not declare a scoped key that a singleton creation
  resolves through a scope that it starts itself: `build()` rejects the
  declaration as a captive dependency. Use the value
  only while that scope is open, and ignore the code for this key. A root
  container and its scopes report each registration and
  key once, after a creation returned its value. Only the lookups until then
  count. An `async` factory reports the lookups before its first `await`, also
  when its Promise rejects later. It reports no lookup after that `await`. A
  transient value that a creation resolves reports its own lookups. The creation
  around it does not report them again.
- `DISPOSABLE_TRANSIENT` reports a transient registration that created a value
  with a cleanup hook: `[Symbol.asyncDispose]`, `[Symbol.dispose]`, or
  `dispose()`. Kizuna does not track transient values, so it never invokes that
  hook. A root container and its scopes report each key once, for the first such
  value. `container` and `path` describe that first resolution. Kizuna does not
  wait for a Promise value, so a transient `async` factory produces no event.
  Kizuna returns that Promise unchanged, and a handler on it hides a rejection
  that the caller ignores. Register an `async` resource that needs cleanup as
  scoped or singleton. `disposeAsync()` then waits for the Promise and cleans up
  its value. A factory that returns a shared value, for example a singleton,
  also produces the event. The owner of that value still cleans it up.
- `SERVICE_CREATED` reports each value that a lifecycle created. A cache hit
  reports nothing. `path` is the resolution chain, for example
  `['userService', 'database']`. `container` names the container that
  resolved the value. A singleton always reports `root`, also when a scope
  asks for it first: the root container creates and owns each singleton. The
  `path` of a singleton starts at the first singleton in the chain. It does
  not contain the scoped or transient service that asked for that singleton.
- If `SCOPE_STARTED` events keep outnumbering `CONTAINER_DISPOSED` events
  for `container: 'scope'`, the application does not dispose some scopes. The
  events carry no scope identity, so they show that scopes leak, not which
  ones.
- Scopes report to the listener of their root container.
- Events carry no durations. Some runtimes, such as Cloudflare Workers, do not
  advance the clock during synchronous work.
- Later versions can add event codes. To react to specific events, branch on
  the codes you know and ignore the others:

```typescript
listener: (event) => {
  if (event.code === 'UNAWAITED_CLEANUP_FAILED') {
    alerts.notify(event.serviceKey, event.error);
  }
},
```

The listener runs inside Kizuna calls, for example inside `build()` and
`get()`. Create its logger before `build()`, as above, and do not resolve
services from the container inside the listener. If the listener throws or
returns a Promise that rejects, Kizuna completes its own operation unchanged,
and the error cannot end the process. Kizuna passes the error and its event
to the optional `onListenerError` handler, a
`DiagnosticListenerErrorHandler`. Without it, Kizuna discards the error, so a
listener that fails on every event produces no output and no error. Kizuna
also discards an error or a rejection of the handler. The handler runs inside
Kizuna calls too, with the same limits as the listener.

Kizuna calls both functions as methods of the `diagnostics` object. You can
therefore pass a class instance whose methods use `this`.

```typescript
diagnostics: {
  listener: (event) => transport.send(event),
  onListenerError: (error, event) => fallbackLog.write(event.code, error),
},
```

### Promise Factory Values

Factory methods are synchronous container operations. An `async` factory returns
a `Promise`. Singleton and scoped lifecycles wrap this value in an observer
`Promise` and cache it while it is pending or fulfilled.

All consumers share the stored `Promise`. It has the same result or rejection as
the factory `Promise`, but it can have a different object identity.

For singleton and scoped factories, TypeScript normalizes a `PromiseLike<T>`
result to `Promise<Awaited<T>>`. Custom properties from a Promise subclass or
thenable are not available on the stored Promise. Transient factories return
their exact factory value.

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

If a stored `Promise` rejects before its container starts disposal, the
lifecycle removes it from the cache.
The next `get()` call invokes the factory again. The lifecycle does not retry
automatically. The stored `Promise` rethrows the original rejection. Consumers
must handle it. An ignored rejection remains visible to the runtime.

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
before it throws.

While an `async` dependency is pending, each failed resolution that received it
and each later lookup of it add one `Promise`. Kizuna releases them when the
dependency settles.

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

If disposal starts while a `Promise` is pending, the lifecycle keeps ownership.
`disposeAsync()` reports a later rejection in its `DisposalError`. This also
applies when the rejection arrives while the cleanup still waits for a consumer
or for a free slot.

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
  you dispose the root container. Read [Shut down a server](#shut-down-a-server).

`dispose()` starts the cleanup chain but cannot wait for it. Its `DisposalError`
contains a `TypeError` that tells the caller to use `disposeAsync()`.

Kizuna does not track transient values. The container cannot clean a value from
a transient Promise factory.

### Service Lifecycles

- **Singleton**: One instance per container (application lifetime)
- **Scoped**: One instance per scope (request/transaction lifetime). The root
  container rejects it by default.
- **Transient**: New instance every time requested

## 🌍 Runtime Support

The page [How Kizuna is tested](https://github.com/shi-rudo/kizuna/blob/main/docs/src/content/docs/reference/how-kizuna-is-tested.md)
describes the tests, the last soak test, and what the tests do not show.

Kizuna supports the Node.js release lines that the Node.js project still
maintains, and the current release. `package.json` declares `"node": ">=22.12.0"`.
The CI workflow builds and tests Kizuna on these Node.js versions:

- `22.12.x`, the lowest supported version (Node.js 22, maintenance LTS)
- `24.x` (Node.js 24, LTS)
- `26.x` (Node.js 26, current release)

A test keeps `engines` and the CI matrix in sync.

A second CI job runs the test suite on Bun `1.5.0`, on Linux amd64 and Linux
arm64. Vitest runs its workers on Bun, so the code under test runs on Bun.
The job also runs the built package on Bun. It builds a container, resolves
services, uses scopes, and disposes values with sync and async cleanup hooks.
A test keeps the documented Bun version and the CI version in sync.

A third CI job runs the test suite and the built package on Deno `2.9.8`, on Linux
amd64. Vitest runs its workers on Deno, so the code under test runs on Deno. A test
keeps the documented Deno version and the CI version in sync.

The package test installs the packed tarball in a Vite React TypeScript project.
It checks the ESM, CommonJS, NodeNext, and consumer-build paths. A second
Vite build imports only `interfaceToken` and checks that the bundle keeps none
of the container, resolution, diagnostics, validation, or borrowing code. The test suite runs the same check with the Vite version that
this repository pins.

The edge test runs the built ESM bundle in workerd through Miniflare. It does
not enable `nodejs_compat`.

CI does not run Kizuna in a browser, AWS Lambda, Vercel Edge, Deno Deploy, a Bun
version other than `1.5.0`, a Deno version other than `2.9.8`, or a Node.js version
before 22.12. The Vite gate is
a consumer build, not a browser-runtime test.

The package build target is `esnext`. A consumer must transform this output for
an older JavaScript target.

### 🌐 Cloudflare Workers pattern

```typescript
import { ContainerBuilder } from '@shirudo/kizuna';

// Built once per isolate at module load — cheap (no service is instantiated here)
const container = new ContainerBuilder()
  .registerSingleton('Logger', Logger)
  .registerScoped('RequestContext', RequestContext)
  .registerScoped('UserService', UserService, ['Logger', 'RequestContext'])
  .build();

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const scope = container.startScope();
    try {
      // Use the scope synchronously inside the handler
      return await handle(req, scope);
    } finally {
      // Schedule async cleanup AFTER the scope was used. ctx.waitUntil lets it
      // run after the response is sent, without adding latency to the request.
      // (Calling disposeAsync earlier would mark the scope disposed and break
      // any service resolution still happening in handle().)
      ctx.waitUntil(scope.disposeAsync());
    }
  }
};
```

The workerd test covers this container and scope pattern.

### Vercel Edge integration guidance

Vercel [deprecated](https://vercel.com/docs/fluid-compute) standalone functions on
the Edge runtime and recommends the Node.js runtime. Use this pattern only for an
existing Edge function.

CI does not deploy this pattern to Vercel Edge. Run this pattern in the target
application before production use.

```typescript
import { ContainerBuilder } from '@shirudo/kizuna';

const container = new ContainerBuilder()
  .registerSingleton('Logger', Logger)
  .registerScoped('RequestContext', RequestContext)
  .build();

export const config = { runtime: 'edge' };

export default async function handler(req: Request): Promise<Response> {
  // `await using` ensures disposeAsync runs even on throw
  await using scope = container.startScope();
  // `return await`: without it, the scope is disposed before `handle` finishes.
  return await handle(req, scope);
}
```

#### ⚠️ Isolate reuse: do not put request state in singletons

An edge runtime can reuse one isolate across requests. A `Singleton` lasts for
the isolate lifetime and can serve multiple users.

If a singleton stores request data, a later request can read that data. Use a
scoped registration for request data.

**Rule of thumb:**
- `Singleton`: stateless services, configuration, loggers, KV bindings
- `Scoped`: anything touching the current request (`RequestContext`, database clients and transactions, auth state)
- `Transient`: per-call helpers (UUID generators, timestamps)

On Cloudflare Workers, a request cannot use an I/O object that a different
request created. Register a database client there as scoped, not as singleton.

#### Deterministic graph validation

Kizuna validates declared graph edges. It does not read constructor source code
or environment variables. Minification does not change validation results.

Factory locator calls are dynamic. Declare fixed factory dependencies that
affect validation or cleanup order.

## ⚡ Concurrency Considerations

Kizuna is not thread-safe, and it has no locks. The application
owns concurrency and shared-state rules.

### Safe Patterns ✅
```typescript
// Container-per-worker (recommended)
const worker = new Worker('worker.js');
// Each worker creates its own container

// Request-scoped isolation (web servers): one scope per request.
// withScope disposes the scope after the handler has finished.
app.get('/users/:id', withScope(async (req, res, scope) => {
    res.json(await scope.get('UserService').getUser(String(req.params.id)));
}));
```

[HTTP Request Processing](#-http-request-processing) defines `withScope`.

### Unsafe Patterns ❌
```typescript
// Do not share a container across threads
const sharedContainer = builder.build();
worker.postMessage({ container: sharedContainer }); // ❌ Throws a DataCloneError
```

**📖 For detailed guidance, see our [Concurrency Patterns Guide](./docs/concurrency-patterns.md)**

## 📝 TypeScript

Kizuna uses TypeScript registry inference. TypeScript projects must enable
`strict` mode for the documented type checks. This example fits a project with a
bundler. Without a bundler, set `module` to `nodenext` instead and omit
`moduleResolution`.

```json
{
  "compilerOptions": {
    "target": "es2022",
    "lib": ["es2022", "esnext.disposable", "dom"],
    "module": "esnext",
    "moduleResolution": "bundler",
    "strict": true
  }
}
```

The types of Kizuna use `Symbol.dispose` and `Symbol.asyncDispose`. The `lib`
option must therefore include `esnext.disposable` or `esnext`.

## 🤝 Contributing

Contributions are welcome. Add a changeset when a change affects package users.
See the [release process](./docs/releases.md) for version and changelog rules.

## 📜 License

MIT - see [LICENSE](./LICENSE) file for details.

## 🙏 Credits

This project was inspired by the foundational work of Remi Henache on the [injected-ts](https://github.com/remihenache/injected-ts) library.

---

**Kizuna** (絆) - Creating strong bonds between your application's services through dependency injection. 🤝
