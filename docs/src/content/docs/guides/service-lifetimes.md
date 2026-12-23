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
   **scoped**.
2. Does the service use a scoped service? Use **scoped** too.
3. Can the whole application share one instance? Use **singleton**.
4. Must each consumer get its own instance, and does the instance need no
   cleanup? Use **transient**.

### Example: the checkout of an online shop

A customer sends an order. The shop saves the order in a database and charges
the credit card through a payment provider.

```typescript
const container = new ContainerBuilder()
  // One for the application
  .registerSingleton('config', Config)
  .registerSingletonFactory(
    'pool',
    ['config'],
    (config) => new Pool(config.databaseUrl),
  )
  .registerSingleton('payments', PaymentClient, 'config')

  // One for each request
  .registerScoped('currentUser', CurrentUser)
  .registerScoped('transaction', Transaction, 'pool')
  .registerScoped('orders', OrderRepository, 'transaction')

  // One for each consumer
  .registerTransient('stopwatch', Stopwatch)

  // Uses scoped services, so it is scoped too
  .registerScoped(
    'checkout',
    CheckoutService,
    'currentUser',
    'orders',
    'payments',
    'stopwatch',
  )
  .build();
```

| Service | Lifetime | Reason |
| --- | --- | --- |
| `config` | Singleton | The values do not change while the program runs. |
| `pool` | Singleton | Requests share the connections of the pool. With one pool for each request, the database can run out of connections. |
| `payments` | Singleton | The client holds the API key of the shop, but no data of a customer. |
| `currentUser` | Scoped | Each request can come from another user. In a singleton, one customer can see the orders of another customer. |
| `transaction` | Scoped | All changes of one request succeed or fail together. Two requests must not share a transaction. |
| `orders` | Scoped | The repository writes through the transaction of the request. |
| `checkout` | Scoped | The service has no data of its own, but it uses scoped services. |
| `stopwatch` | Transient | Each service measures its own time. A shared stopwatch mixes the measurements. |

### Cases that are easy to get wrong

- **A cache.** A cache for the product catalog is a singleton, because all
  customers see the same products. A cache for data of the current user is
  scoped. If a singleton cache stores data of users, the user ID must be part of
  each cache key.
- **A logger with a request ID.** Keep the logger that writes the output a
  singleton. Register a second, scoped logger that adds the request ID and uses
  the first one.
- **A client with the token of the user.** If the client stores the token, it is
  scoped. If each method receives the token as an argument, the client can be a
  singleton.
- **A queue worker.** A message is one unit of work, like a request. Start one
  scope for each message. Then you can use the same scoped services as in the web
  server.
- **A new object for each call.** A transient service gives each consumer one
  instance, not each method call. If a method needs a new object each time, create
  the object in the method.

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

Without this rule, the singleton keeps the instance of the first request and
uses it for all later requests. The name of this error is captive dependency.
`build()` rejects it with a `ContainerValidationError`, also when a transient
service is between the two. For a lookup that a factory does not declare, the
resolution throws a `CaptiveDependencyError`. Read
[Validation](/kizuna/guides/validation/).

There are two ways to correct it:

- Register the consumer as scoped.
- Keep the consumer a singleton, and pass the request data as a method argument.

### A transient service can live longer than you expect

A consumer receives its dependencies one time, when Kizuna creates it. A transient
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
