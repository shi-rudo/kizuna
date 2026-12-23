---
title: Multiple implementations
description: Register a list of services under one key, for example plugins, event handlers, or middleware.
---

Most services need one implementation for each key. Use this feature only when a
consumer needs all implementations at once.

## When to use it

It fits when the consumer runs through a list and does not know its entries:

- event handlers that all receive an event;
- plugins or middleware that run in order;
- validators that all check the same input.

A new entry is then one more registration, and the consumer does not change.

Do not use it to choose one of several implementations, for example a real or a
fake mailer. Register one key, and let a
[factory choose the implementation](/kizuna/guides/modules-and-containers/#environment-specific-services).
If a consumer needs two known services, for example a primary and a replica
database, give each its own key.

## Register and resolve a list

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

## Inject a list

A consumer that depends on the key receives all services as an array:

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

## Rules

- `add*()` and `register*()` cannot be mixed for the same key: each key is either single or multi
- `getAll()` resolves only keys from `add*()`. It returns the services in registration order.
- Each `getAll()` call returns a new array. The caller can change it without an effect on later calls.
- If one entry fails, `getAll()` throws and returns no services. It does not clean up the transient values of the earlier entries (see [Disposal](/kizuna/guides/disposal/)).
- `get()` resolves only keys from `register*()` and interface tokens. It rejects a multi-registration key at compile time and at runtime, and names `getAll()` in the error.
- `getAll()` rejects a single registration in the same way and names `get()`.
- A constructor or factory dependency on a multi-registration key receives all services as an array. A factory that receives the container calls `getAll()`.

## Types of a shared key

The registry type marks a multi-registration key as `MultiRegistration<T>`. Use
this type when you write a registry type by hand, for example
`ServiceContainer<{ handlers: MultiRegistration<Handler> }>`.

TypeScript checks a consumer against the service types that the key has at that
point of the chain. A later `add*()` with another type widens the key, and the
compiler does not check the earlier consumer again, although that consumer also
receives the new service. Add all services of a key before its consumers.
