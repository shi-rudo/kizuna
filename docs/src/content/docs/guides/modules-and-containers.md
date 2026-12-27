---
title: Modules and containers
description: Split registrations into modules, create variants, and share singletons between containers.
---

Start with one container. Use modules when the chain of registrations becomes
long. Use several containers only when parts of the application need their own
registry. The registry is the list of keys and service types that a container knows.

## Modules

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

### Rules

A module can call `include()` for another module. The keys of a module and the
keys above it share one registry. A module can add services to a
multi-registration key above it with an `add*()` method. If the module needs or
adds a service type that the key above does not cover, `getAll()` returns the
union of both types after `include()`. A `register*()` call for a key that is
already registered throws a `RegistrationConflictError`, as in one chain. If
the module is not a function or does not return the builder that it received,
`include()` throws an `InvalidModuleError`. The registrations that a module
made before an error stay on the builder, so do not build it after the error.

### Compile time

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

### Do not make a module generic

Give a module the exact registry that it needs. A generic module
leaves the registry open with a type parameter. Do not write a module such as
`<TRegistry extends { logger: Logger }>(builder: ContainerBuilder<TRegistry>)`.
TypeScript cannot tell whether a key of a generic registry has one or multiple
registrations, so most registrations in such a module fail to compile.

## Variants of one base configuration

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

## Environment-specific services

A factory can read the configuration and choose the implementation:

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

## Several containers

Two containers can share one singleton. One container creates and owns it, and the
other container borrows it: it uses the same object but never cleans it up. This page
calls the owner the source and the other container the borrower.

Borrowing fits applications that use separate containers inside one running program.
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
borrowing for request data. It also does not work between two
[processes](/kizuna/guides/concurrency/#which-situation-do-you-have), because they
have separate memory.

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

### Rules for borrowed singletons

The source must be a root container. It must directly own the singleton.
You cannot lend scoped, transient, multi-service, or borrowed registrations.
Pass one fixed key or one interface token to each `borrowSingletonFrom()` call. A union
such as `'primary' | 'replica'` does not compile, because the call borrows one singleton.
A scope cannot lend a singleton. The source must outlive all borrowers and
their scopes, including the cleanups that an aborted disposal of a borrower
starts later. A borrower never runs cleanup hooks on the borrowed value.

The borrowed key remains in the domain dependency graph. Validation can see the
dependency. The source container still controls cleanup of the value.
