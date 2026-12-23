---
title: Service lifetimes
description: Choose between singleton, scoped, and transient, and see which lifetimes can depend on each other.
---

The lifetime of a service decides how many instances exist, who shares them, and
who cleans them up. You choose it with the name of the registration method.

| | Singleton | Scoped | Transient |
| --- | --- | --- | --- |
| **Instances** | One for each root container | One for each scope | A new one for each `get()` call and for each consumer |
| **Shared by** | The root container and all its scopes | All services of one scope | Nobody |
| **Resolve it from** | The root container or a scope | A scope. The root container [rejects it by default](/kizuna/guides/scopes/#scoped-services-and-the-root-container). | The root container or a scope |
| **Cleaned up** | When you dispose the root container | When you dispose the scope | Never by Kizuna |

`build()` creates no instance. Kizuna creates a service when it is first needed.

## Choose a lifetime

Ask these questions in this order:

1. Does the service hold data of one request, job, or transaction? Use
   **scoped**. Examples are a request context, the current user, and a database
   transaction.
2. Can the whole application share one instance? Use **singleton**. Examples are
   configuration, a logger, a connection pool, and a service without state.
3. Must each consumer get its own instance, and does the instance need no
   cleanup? Use **transient**. An example is a builder that collects values for
   one result.

A service that uses a scoped service cannot be a singleton. In most
applications, the services that handle a request are therefore scoped too.

## See the difference

```typescript
import { ContainerBuilder } from '@shirudo/kizuna';

class ConnectionPool {}
class RequestContext {}
class QueryBuilder {}

const container = new ContainerBuilder()
  .registerSingleton('pool', ConnectionPool)
  .registerScoped('context', RequestContext)
  .registerTransient('query', QueryBuilder)
  .build();

const first = container.startScope();
const second = container.startScope();

first.get('pool') === second.get('pool');       // true: one for the application
first.get('context') === first.get('context');  // true: one for each scope
first.get('context') === second.get('context'); // false: another scope
first.get('query') === first.get('query');      // false: always a new one
```

## Dependencies between lifetimes

A service must not hold a service that ends before it.

| Consumer | Singleton dependency | Scoped dependency | Transient dependency |
| --- | --- | --- | --- |
| **Singleton** | Yes | **No** | Yes, but it keeps the instance |
| **Scoped** | Yes | Yes | Yes, but it keeps the instance |
| **Transient** | Yes | Yes, when you resolve it from a scope | Yes |

### A singleton cannot use a scoped service

The singleton would keep the instance of the first request and use it for all
later requests. This error is called a captive dependency. `build()` rejects it
with a `ContainerValidationError`, also when a transient service is between the
two. For a lookup that a factory does not declare, the resolution throws a
`CaptiveDependencyError`. Read [Validation](/kizuna/guides/validation/).

There are two ways to correct it:

- Register the consumer as scoped.
- Keep the consumer a singleton, and pass the request data as a method argument.

### A transient service can live longer than you expect

A consumer receives its dependencies once, when Kizuna creates it. A transient
dependency of a singleton is therefore one instance that lives as long as the
singleton.

## Registration methods

Classes, interfaces, and factories support all three lifetimes:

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

## Do and don't

| Do | Don't |
| --- | --- |
| Register data of one request as scoped. | Keep request data in a singleton. The next request can read it. |
| Register a service with a cleanup hook as singleton or scoped. | Register it as transient. Kizuna [does not clean up transient values](/kizuna/guides/disposal/#transient-values). |
| Make the consumer scoped when it needs a scoped service. | Look the scoped service up in a singleton factory without declaring it. The resolution then fails instead of `build()`. |
| Resolve a scoped service from a scope. | Set [`rootScopedServices: 'allow'`](/kizuna/guides/scopes/#scoped-services-and-the-root-container) to silence a `ScopeRequiredError`. All callers of the root then share one value. |
