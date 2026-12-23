---
title: Service lifetimes
description: What singleton, scoped, and transient mean, when to use each one, and which lifetimes can depend on each other.
---

The lifetime of a service decides how many instances exist, who shares them, and
who cleans them up. You choose it with the name of the registration method.

## The three lifetimes

### Singleton

The container creates one instance, and the whole application shares it. All
scopes get this same instance.

The instance lives until you dispose the root container. That is the container that
`build()` returns. Kizuna then cleans it
up. Many requests use it at the same time, so it must not hold the data of one
request.

Register it with `registerSingleton()`.

### Scoped

Each [scope](/kizuna/guides/scopes/) creates its own instance. A scope belongs to
one unit of work, for example a request, a job, or a message from a queue. Inside
the scope, all services share the instance. Another scope gets another instance.

The instance lives until you dispose the scope. Kizuna then cleans it up. By
default, the root container
[rejects a scoped service](/kizuna/guides/scopes/#scoped-services-and-the-root-container),
so resolve it from a scope.

Register it with `registerScoped()`.

### Transient

Kizuna creates a new instance for each `get()` call and for each service that
depends on it. Nobody shares the instance.

The instance lives as long as its consumer keeps it. Kizuna
[does not clean it up](/kizuna/guides/disposal/#transient-values).

Register it with `registerTransient()`.

### Comparison

| | Singleton | Scoped | Transient |
| --- | --- | --- | --- |
| **Instances** | One for each root container | One for each scope | One for each `get()` call and each consumer |
| **Shared by** | The whole application | All services of one scope | Nobody |
| **Resolve it from** | The root container or a scope | A scope | The root container or a scope |
| **Cleaned up** | With the root container | With the scope | Never by Kizuna |

`build()` creates no instance. Kizuna creates each service when it is first
needed.

## Typical use cases

### Use singleton for

| Use case | Why |
| --- | --- |
| Configuration | The values do not change while the program runs. |
| Database connection pool | A pool keeps a few open connections and lends them to the requests, because a new connection takes time. All requests share them. With one pool for each request, the database can run out of connections. Cloudflare Workers is [an exception](#serverless-and-edge-platforms). |
| Logger | All services write to the same output, and the logger holds no data of a request. |
| Client for an external service, for example a payment provider | The client holds the API key of your application, but no data of a user. |
| Cache for shared data, for example a product catalog | All users see the same data. The next request can use the cache only if the cache outlives the first request. |
| Service without state, for example a price calculation | It has no data that can mix, so a second instance has no benefit. |

### Use scoped for

| Use case | Why |
| --- | --- |
| Current user or request context | Each request can come from another user. In a singleton, one user can see the data of another user. |
| Service that collects data during a request, for example messages for an email | The data belongs to one request. In a singleton, one request can send the messages of another request. |
| Database transaction | It groups the changes of one request, so that all of them succeed or all of them fail. Two requests must not share a transaction. |
| Repository that uses the transaction | It must write through the transaction of its own request. |
| Service that handles a request, for example a checkout | It often has no data of its own, but it uses scoped services. |
| Logger that adds the request ID | The ID belongs to one request. This logger can use the singleton logger for the output. |
| Client that stores the token of the user | The token belongs to one user. If each method receives the token as an argument, the client can be a singleton. |

### Use transient for

| Use case | Why |
| --- | --- |
| Stopwatch | Each service measures its own time. A shared stopwatch mixes the measurements. |
| Builder that collects values, for example for an email | Two services must not add values to the same email. |
| Timestamp or random ID from a factory | Each lookup must return a new value. |

A transient service gives each consumer one instance, not each method call. If a
method needs a new object each time, create the object in the method.

### If your case is not in the list

Ask these questions in this order:

1. Does the service hold data of one request, job, or transaction? Use
   **scoped**.
2. Does the service use a scoped service? Use **scoped** too.
3. Can the whole application share one instance? Use **singleton**.
4. Must each consumer get its own instance, and does the instance need no
   cleanup? Use **transient**.

## Example: the checkout of an online shop

A customer sends an order. The shop saves the order in a database and charges
the credit card through a payment provider.

```typescript
const container = new ContainerBuilder()
  // Singleton: the whole shop shares these services
  .registerSingleton('config', Config)
  .registerSingletonFactory(
    'pool',
    ['config'],
    (config) => new DatabasePool(config.databaseUrl),
  )
  .registerSingleton('payments', PaymentClient, ['config'])

  // Transient: each consumer measures its own time
  .registerTransient('stopwatch', Stopwatch)

  // Scoped: each request has its own transaction and its own messages
  .registerScoped('transaction', Transaction, ['pool'])
  .registerScoped('orders', OrderRepository, ['transaction'])
  .registerScoped('notifications', Notifications)
  .registerScoped(
    'checkout',
    CheckoutService,
    ['notifications', 'orders', 'payments', 'stopwatch'],
  )
  .build();
```

`DatabasePool` is a class of the shop. It has a `dispose()` method that closes the
connections. Kizuna calls only a
[cleanup hook](/kizuna/guides/disposal/#cleanup-hooks), not a method such as
`end()` or `close()`.

Two customers send an order at the same time. Each request starts its own scope:

```typescript
const anna = container.startScope();
const ben = container.startScope();

// Singleton: both requests use the same pool
anna.get('pool') === ben.get('pool'); // true

// Scoped: one transaction inside a request, another one in the other request
anna.get('transaction') === anna.get('transaction'); // true
anna.get('transaction') === ben.get('transaction');  // false

// Transient: always a new stopwatch
anna.get('stopwatch') === anna.get('stopwatch'); // false
```

The order of Anna and the order of Ben use the same connection pool, but they
never share a transaction. If the payment of Ben fails, the shop can roll back
that order, and the order of Anna stays.

## Serverless and edge platforms

A serverless platform starts and stops instances of your application when it
needs them. An instance is one running copy of your code with its own memory. Each
instance has its own root container. A singleton is then one object for each
instance, not one for the whole application.

An edge platform is a serverless platform that runs your code in many places, near
the users. The platforms use different names for an instance. Lambda calls it an
execution environment. Cloudflare Workers calls it an isolate, a small separate
JavaScript environment. Many isolates run in one process.

| Platform | One singleton for each | Requests at the same time | Database access |
| --- | --- | --- | --- |
| Server or container | Process | Many | Pool as singleton |
| AWS Lambda | Execution environment | One by default | Small pool as singleton |
| Vercel Functions with Fluid compute | Function instance | Many | Pool as singleton |
| Cloudflare Workers | Isolate | Many | Client as scoped |

These rules follow:

- **Keep request data out of singletons.** This also applies if an instance
  handles only one request at a time. The next request uses the same singleton
  and can read the old data.
- **Do not keep global state in a singleton.** A counter, a lock, or a rate limit
  in a singleton covers only one instance. Use a database or another shared
  store. A cache works, but each instance fills its own.
- **Do not rely on the cleanup of singletons.** The platform can stop an instance
  before you dispose the root container. Save important data before the request
  ends.
- **Dispose the scope of each request.** On AWS Lambda, await the disposal before
  the handler returns. On Cloudflare Workers, pass it to `ctx.waitUntil()`.
- **On Cloudflare Workers, register a database client as scoped.** There,
  a request cannot use an I/O object that a different request created. An I/O object
  reads or writes data outside your code, for example a connection or a stream.

[Runtimes](/kizuna/guides/runtimes/) shows the
code for each platform.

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
  .registerScoped('RequestContext', RequestContext, [LoggerService])
  .registerScopedInterface(Cache, MemoryCache, [LoggerService])
  .registerScopedFactory('RequestId', () => crypto.randomUUID())
  
  // Transient services (new instance every time)
  .registerTransient('EmailService', EmailService, [LoggerService])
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
