---
title: Service registration
description: Register classes and interfaces under typed keys.
---

One builder registers classes, interfaces, and factories. Each call adds its key
and its service type to the registry, and the next call can depend on it. For
services that need a function to create them, read
[Factories](/kizuna/guides/factories/).

The method name also sets how long an instance lives, for example
`registerSingleton`, `registerScoped`, or `registerTransient`. Read
[Service lifetimes](/kizuna/concepts/service-lifetimes/) to choose one.

## Classes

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

Each registration key must be one fixed string literal. Broad strings, unions, and open template patterns fail compilation.

A root builder starts with an empty registry. Do not supply a populated registry type to its constructor.

Kizuna checks each public constructor overload. Kizuna does not set a fixed overload count. TypeScript compiler limits still apply.

Any declared parameter tuple is valid. Different overload result types produce a union.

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

If an existing registration fails compilation, read the [key array migration](https://github.com/shi-rudo/kizuna/blob/main/docs/migrations/class-dependency-key-array.md) and the [typed constructor dependency migration](https://github.com/shi-rudo/kizuna/blob/main/docs/migrations/typed-constructor-dependencies.md).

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
  .registerSingletonInterface(EmailService, SMTPEmailService, ['Logger'])
  .registerScopedInterface(Cache, RedisCache, ['Logger'])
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
  .registerSingletonInterface(EmailService, SMTPEmailService, ['Logger'])
  .build();

container.get(EmailService); // IEmailService
```

The two calls in `interfaceToken<IEmailService>()('EmailService')` let TypeScript
keep both the explicit interface type and the inferred literal key. Broad strings,
unions, and open template-literal patterns are not valid token keys.

For more information, read the [typed interface dependency migration](https://github.com/shi-rudo/kizuna/blob/main/docs/migrations/typed-interface-dependencies.md).

## Lists of services

Each key above has one service. For a list of services under one key, for
example plugins or event handlers, read
[Multiple implementations](/kizuna/guides/multiple-implementations/).

## Do and don't

| Do | Don't |
| --- | --- |
| Register each dependency [before its consumer](#classes). | Silence a key error with a cast. The error then moves to `build()` or to the first resolution. |
| Create each [interface token](#interface-tokens) once, and import it. | Create a second token with the same key and another interface. |
