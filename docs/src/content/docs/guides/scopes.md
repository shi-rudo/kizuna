---
title: Scopes
description: Give each request, transaction, or job its own services, and shut a server down safely.
---

A scope isolates the services of one unit of work, for example a request, a
transaction, or a job.

Two terms appear on this page. To resolve a service means to get it with `get()`. The
root container is the container that `build()` returns.

Resolve each scoped service from a scope that `startScope()` creates. Each
scope keeps one value of the service and cleans it up when you dispose the
scope. A background job or a message handler also needs its own scope.

## Run work in a scope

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

## Start and end a scope yourself

Sometimes one function cannot hold all the work, for example in a middleware. Then
start the scope with `startScope()` and end it with `disposeAsync()`:

```typescript
const scope = container.startScope();
try {
  await scope.get('reports').create('2026-01');
} finally {
  await scope.disposeAsync();
}
```

There is no `stopScope()` method. To dispose a scope means to end it. This does not
stop running work: it closes the services that the work uses.

[When to dispose](/kizuna/guides/disposal/#when-to-dispose) compares all ways to end a
scope or a container.

## Pass values to a scope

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

## When to dispose a scope

Dispose a scope only when nothing can still use its services. Never dispose a
scope from a response event while the handler can still run. Dispose it in
`finally`, after the handler finishes its work. A handler that still awaits an
`async` scoped value can otherwise receive it after its cleanup.

### Streaming responses

A streaming response outlives its handler. The handler returns when the
response object exists, but the stream still runs and uses the services of
the scope. The request wrappers below cover only handlers that finish their work
before they return.

Read all data before the handler returns, or let the stream own its scope. This
example for Express creates the scope inside a generator and sends the generator
with `pipeline()`:

```typescript
import { pipeline } from 'node:stream/promises';

async function* exportUsers(signal: AbortSignal) {
  const scope = container.startScope();
  try {
    for await (const user of scope.get('UserService').readAll({ signal })) {
      yield `${JSON.stringify(user)}\n`;
    }
  } finally {
    await scope.disposeAsync().catch((error: unknown) => {
      console.error('Stream scope cleanup failed', error);
    });
  }
}

app.get('/users/export', async (_req, res) => {
  const abort = new AbortController();
  res.once('close', () => abort.abort());
  try {
    await pipeline(exportUsers(abort.signal), res);
  } catch (error) {
    // The response is already destroyed. The client left, or the export failed.
    console.error('Export stopped', error);
  }
});
```

Three rules make sure that the `finally` block runs when the client leaves:

- Send the generator with `pipeline()`, not with `.pipe(res)`. When the client
  leaves, `.pipe()` does not stop the generator, and the scope stays open.
- Pass a signal to each wait inside the generator, and abort it when the response
  closes. `pipeline()` stops the generator only at a `yield`. Without the signal, a
  generator that waits for a query or an event keeps its scope open.
- Start the scope inside the generator. If the client leaves early, it is possible that
  the generator never starts. Its `finally` block then does not run either.

The Promise of `pipeline()` settles after the `finally` block. At shutdown, wait for
this Promise as you wait for a [running request](#shut-down-a-server).

A web `ReadableStream`, for example in Hono or on an edge runtime, needs more
steps. The skill reference has a
[helper for web
streams](https://github.com/shi-rudo/kizuna/blob/main/skills/kizuna/references/scoping-and-middleware.md#web-streams).

## Scoped services and the root container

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

## HTTP requests

This example uses Express. The same rules apply to other servers.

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

### Requests during the shutdown

`withScope` calls `startScope()` inside `try`. Browsers and proxies keep a connection
open and use it for later requests. This is a keep-alive connection. At shutdown, it
can still send a request while you dispose the root container. Then
`startScope()` throws a `ContainerDisposedError`, and `next(error)` sends it to
the Express error handler, which can answer with 503. Outside `try`, the error
is an unhandled rejection. That rejection ends the Node.js process during the
shutdown, and the request gets no response.

### Do not use response events

Do not dispose a request scope from a response event:

- `res.on('finish')` does not fire when the client aborts the request. Nothing
  then releases the scope and its database connection. After some aborted
  requests, the connection pool is empty, and new requests wait forever or fail.
- `res.on('close')` fires on an abort while the handler can still run. The
  connection goes back to the pool, but the handler still uses it. Another
  request can then get the same connection, and the first handler writes into
  and commits the transaction of the other request.

Use `disposeAsync()` for a request scope and log its rejection. After the
response, no other code reports the error. `dispose()` is suitable only for a
scope whose cleanup hooks are all synchronous. With an asynchronous hook,
`dispose()` throws a `DisposalError`. In an event handler, that error can end the process.

## Shut down a server

A server stops for example at each new deployment. The platform then sends the signal
`SIGTERM` to the process, waits some seconds, and ends it.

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

### Limits of the shutdown

The drain waits for handlers, not for connections. A request that still uploads its body has no running handler, and neither has a response that is still on its way. The exit can therefore cut both, also with exit code 0. Node.js closes a connection as soon as its response ends, also when bytes are still in the queue. `server.close()` can therefore cut a large response to a slow client, however long the deadline is. To avoid this problem, remove the instance from the load balancer before the shutdown, and give running transfers time to finish. As an alternative, use a proxy that receives each request and response completely before it sends it on. A long-lived response, for example an event stream, keeps `drain()` waiting until the deadline: end it when the shutdown starts.

All steps share one deadline. If the deadline passes while requests still run,
the process exits with code 1 and does not dispose the root. The running
handlers can still use its singletons. The deadline uses `setTimeout()`, because
an `AbortSignal.timeout()` timer does not keep the process alive. With such a
timer, a stuck cleanup can end the process before the deadline without an error.

## Database transactions

Each scope gets its own connection, and all repositories of the scope share it:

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

## Do and don't

| Do | Don't |
| --- | --- |
| Start one scope for each request, job, or transaction. | Share one scope between requests. |
| Use [`runInScope()`](#run-work-in-a-scope) when one function does all the work. | Start a scope and forget to dispose it. Its connections then stay open. |
| Dispose the scope in [`finally`](#when-to-dispose-a-scope), after the handler finishes. | Dispose it in a [response event](#do-not-use-response-events) such as `close` or `finish`. |
| Write `return await work(scope)` in a function that disposes the scope. | Return the Promise without `await`. The scope then ends before the work. |
| Dispose the scope of a [streaming response](#streaming-responses) when the stream ends. | Dispose it when the handler returns the response object. |
| At shutdown, [wait for the running requests](#shut-down-a-server), and then dispose the root. | Rely on `server.close()` alone. It waits for connections, not for handlers. |
