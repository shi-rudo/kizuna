---
title: Registering services
description: Register classes and interfaces, choose a lifecycle, and put several implementations under one key.
---

One builder registers classes, interfaces, and factories. Each call adds its key
and its service type to the registry, and the next call can depend on it. For
services that need a function to create them, read
[Factories](/kizuna/guides/factories/).

## Classes

Dependency keys are positional. The first key provides the first constructor
parameter. The second key provides the second constructor parameter.

TypeScript checks the type at each position. Register each dependency before
its consumer. A key that is registered further down, or a key whose value does
not fit, fails compilation with a message such as `Constructor parameter 0
needs a key registered above this registration with a matching type`. The
message counts parameters from 0. A key array of a factory gets the message
`Key "database" is not registered above this registration`.

Each registration key must be one fixed string literal. Broad strings, unions, and open template patterns fail compilation.

A root builder starts with an empty registry. Do not supply a populated registry type to its constructor.

Kizuna checks each public constructor overload. Kizuna does not set a fixed overload count. TypeScript compiler limits still apply.

Any declared parameter tuple is valid. Different overload result types produce a union.

```typescript
const container = new ContainerBuilder()
  .registerSingleton('Config', ConfigService)
  .registerScoped('UserService', UserService, 'Config')      // 'Config' must provide the first parameter type
  .registerTransient('EmailService', EmailService, 'Config')
  .build();

// IDE suggests: 'Config', 'UserService', 'EmailService'
const scope = container.startScope();
const userService = scope.get('UserService'); // Type: UserService ✨
```

If an existing registration fails compilation, read the [typed constructor dependency migration](https://github.com/shi-rudo/kizuna/blob/main/docs/migrations/typed-constructor-dependencies.md).

## Interfaces

Use an interface token when consumers must depend on an interface, not on a
class:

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
  .registerSingletonInterface(EmailService, SMTPEmailService, 'Logger')
  .registerScopedInterface(Cache, RedisCache, 'Logger')
  .build();

const emailService = container.get(EmailService); // Type: IEmailService ✨

const scope = container.startScope();
const cache = scope.get(Cache);                   // Type: ICache ✨ (scoped)
```

### Interface tokens

Create each interface token once. The token stores the interface type and one
fixed string key. Registration and resolution infer both types from the token:

```typescript
const EmailService = interfaceToken<IEmailService>()('EmailService');

const container = new ContainerBuilder()
  .registerSingleton('Logger', Logger)
  .registerSingletonInterface(EmailService, SMTPEmailService, 'Logger')
  .build();

container.get(EmailService); // IEmailService
```

The two calls in `interfaceToken<IEmailService>()('EmailService')` let TypeScript
keep both the explicit interface type and the inferred literal key. Broad strings,
unions, and open template-literal patterns are not valid token keys.

For more information, read the [typed interface dependency migration](https://github.com/shi-rudo/kizuna/blob/main/docs/migrations/typed-interface-dependencies.md).

## Lifecycles

- **Singleton**: One instance per container (application lifetime)
- **Scoped**: One instance per scope (request/transaction lifetime). The root
  container rejects it by default.
- **Transient**: New instance every time requested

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
  .registerScoped('RequestContext', RequestContext, LoggerService)
  .registerScopedInterface(Cache, MemoryCache, LoggerService)
  .registerScopedFactory('RequestId', () => crypto.randomUUID())
  
  // Transient services (new instance every time)
  .registerTransient('EmailService', EmailService, LoggerService)
  .registerTransientInterface(Validator, DefaultValidator)
  .registerTransientFactory('Timestamp', () => Date.now())
  
  .build();
```

## Several implementations under one key

Use the `add*()` methods for plugins, middleware, event handlers, or validators:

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

Each lifecycle has its methods: use `addSingleton`, `addScoped`, or `addTransient` for constructor-based registration, and `addSingletonFactory`, `addScopedFactory`, or `addTransientFactory` for factory-based registration:

```typescript
const container = new ContainerBuilder()
  .registerSingleton('Logger', Logger)

  // Constructor-based multi-registration with dependencies
  .addSingleton('middleware', AuthMiddleware, 'Logger')
  .addSingleton('middleware', LoggingMiddleware)

  // Factory-based multi-registration
  .addTransientFactory('validators', () => new EmailValidator())
  .addTransientFactory('validators', () => new PhoneValidator())

  .build();

const middleware = container.getAll('middleware');  // [AuthMiddleware, LoggingMiddleware]
const validators = container.getAll('validators'); // New instances each time
```

### Rules

- `add*()` and `register*()` cannot be mixed for the same key: each key is either single or multi
- `getAll()` resolves only keys from `add*()`. It returns the services in registration order.
- Each `getAll()` call returns a new array. The caller can change it without an effect on later calls.
- If one entry fails, `getAll()` throws and returns no services. It does not clean up the transient values of the earlier entries (see [Disposal](/kizuna/guides/disposal/)).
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
  .registerSingleton('bus', EventBus, 'handlers') // receives [HandlerA, HandlerB]
  .registerSingletonFactory('count', ['handlers'], (handlers) => handlers.length)
  .build();
```

### Types of a shared key

The registry type marks a multi-registration key as `MultiRegistration<T>`. Use
this type when you write a registry type by hand, for example
`ServiceContainer<{ handlers: MultiRegistration<Handler> }>`.

TypeScript checks a consumer against the service types that the key has at that
point of the chain. A later `add*()` with another type widens the key, and the
compiler does not check the earlier consumer again, although that consumer also
receives the new service. Add all services of a key before its consumers.
