# Scoping and Middleware

Request scoping creates a fresh set of scoped service instances per request while sharing singletons across all requests.

**Runtime:** Express, Fastify, and NestJS are Node-only. Hono is multi-runtime (Node, Bun, Deno, Workers, Vercel Edge). On edge runtimes the disposal primitive changes — use `c.executionCtx.waitUntil(scope.disposeAsync())` for fire-and-forget cleanup instead of `await scope.disposeAsync()` in `finally`, to avoid blocking the response with post-request work. See [edge-runtimes.md](edge-runtimes.md).

## The pattern

1. Call `container.startScope()` at request start.
2. Use `scope.get()` / `scope.getAll()` to resolve services within the request.
3. Call `await scope.disposeAsync()` in `finally`, after the work of the handler has finished.

Scoped services share one instance within the scope. Different scopes get different instances. Singletons are shared across all scopes.

Resolve scoped services only from a scope. By default, the root container throws a `ScopeRequiredError` (`code: 'SCOPE_REQUIRED'`) when it resolves a scoped service, also through a transient service or `getAll()`. Code outside a request, such as a background job, a queue consumer, or a script, starts its own scope too. `build({ rootScopedServices: 'allow' })` lets the root keep one value of each scoped service until the root is disposed. Every caller of the root shares that value.

**Dispose only when nothing can still use the scope.** Never dispose a request scope from a response event or a response hook:

- Express `res.on('finish')` and the Fastify `onResponse` hook do not fire when the client aborts the request. The scope and its pooled database connection are never released, and the pool runs out of connections.
- `res.on('close')` fires on an abort while the handler can still run. The connection goes back to the pool, but the handler still uses it. With a pool that reuses connection objects, the handler can then write into and commit the transaction of another request.

Where the middleware can `await next()` (Hono, the NestJS interceptor below), dispose in `finally` after `await next()`. Where `next()` does not wait for the handler (Express), or where only hooks exist (Fastify), wrap each route handler in a `withScope()` helper that disposes in `finally`.

**Streaming responses outlive the handler.** The handler returns, and `await next()` resolves, as soon as the response object exists. The stream still runs and uses the services of the scope, so after a disposal its queries run on a released connection. The wrappers and middleware below cover only handlers that finish their work before they return. A streaming response must dispose its scope in a `finally` block of the stream itself, which runs when the stream ends or is cancelled. Or it reads all data before it returns. See [Streaming responses](#streaming-responses).

**Sync vs async disposal:** use `disposeAsync()` for request scopes, and log its rejection when no caller receives it. `dispose()` is suitable only for a scope whose cleanup hooks are all synchronous. With a Promise-returning `dispose()` or `[Symbol.asyncDispose]` (DB connection pools, file handles, transaction rollback, queue producers), the sync variant starts async cleanup but cannot wait for it, and it throws a `DisposalError` that contains a `TypeError`. In an event handler, that error can end the process.

## Which framework pattern

| Framework | Scope creation | Scope access | Disposal trigger |
| --- | --- | --- | --- |
| Express | `withScope()` route wrapper | `req.scope` | `finally` after the handler |
| Hono | `app.use('*')` middleware | `c.get('scope')` via typed context | `finally` after `await next()` |
| Fastify | `withScope()` route wrapper | `request.scope` via decorator | `finally` after the handler |
| NestJS | Interceptor | `request.kizunaScope` | `finally` after the handler's result |

## Shared container setup

All examples below use this container:

```typescript
// lib/container.ts
import { ContainerBuilder } from '@shirudo/kizuna';

class Logger {
  log(msg: string) { console.log(`[${new Date().toISOString()}] ${msg}`); }
}

class UserRepository {
  constructor(private logger: Logger) {}
  findById(id: string) {
    this.logger.log(`Finding user ${id}`);
    return { id, name: 'Alice' };
  }
}

class AuditTrail {
  constructor(private logger: Logger) {}
  record(action: string) { this.logger.log(`AUDIT: ${action}`); }
}

const builder = new ContainerBuilder()
  // Singletons — shared across all requests
  .registerSingleton('logger', Logger)
  .registerSingletonFactory('config', () => ({
    dbUrl: process.env.DATABASE_URL ?? 'postgres://localhost/dev',
  }))
  // Scoped — one per request
  .registerScoped('userRepository', UserRepository, 'logger')
  .registerScoped('auditTrail', AuditTrail, 'logger')
  .registerScopedFactory('requestId', () => crypto.randomUUID())
  // Multi-registration — all middleware handlers
  .addSingletonFactory('middleware', () => ({ name: 'auth', run: () => {} }))
  .addSingletonFactory('middleware', () => ({ name: 'cors', run: () => {} }));

export const container = builder.build();
```

## Shared shutdown helpers

A graceful shutdown stops accepting requests, waits for the running requests and their scope disposals, and then disposes the root container. Closing the server is not enough: it waits for open connections, not for handlers. An aborted request closes its connection while its handler can still run. The examples below track the work of each request with `track()` and wait for it with `drain()`.

The order also protects `async` values. If a scope or the root container starts its disposal while an `async` creation is still pending, a caller that awaits that Promise receives the value before, during, or after its cleanup. Kizuna does not prevent this. Dispose a scope only after its handler has finished, and dispose the root only after `drain()`.

```typescript
// lib/in-flight.ts
const inFlight = new Set<Promise<unknown>>();

// Tracks the work of one request: the handler and its scope disposal.
// It handles both outcomes, so a tracked Promise never rejects unhandled.
export function track<T>(work: Promise<T>): Promise<T> {
  inFlight.add(work);
  const forget = () => {
    inFlight.delete(work);
  };
  work.then(forget, forget);
  return work;
}

// Waits until all tracked work has settled. Rejects when the signal aborts.
export function drain(signal: AbortSignal): Promise<void> {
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

// Waits until the server has closed every connection. drain() alone is not
// enough: a request can still upload its body, and a response can still be on
// its way. Call close() first, and pass its completion as `closed`.
export function waitForClose(
  server: { keepAliveTimeout: number },
  closed: Promise<unknown>,
  signal: AbortSignal,
): Promise<void> {
  // close() does not close a connection that becomes idle later. A short
  // keep-alive timeout does, after the response has been sent. Do not call
  // closeIdleConnections() in a loop: it cuts a response that is still sent.
  server.keepAliveTimeout = 1;
  return new Promise((resolve, reject) => {
    const settle = (done: () => void) => {
      signal.removeEventListener('abort', onAbort);
      done();
    };
    const onAbort = () => settle(() => reject(signal.reason));
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });
    closed.then(() => settle(resolve), (error) => settle(() => reject(error)));
  });
}

// Runs the shutdown steps with one deadline.
export async function withDeadline(
  ms: number,
  steps: (signal: AbortSignal) => Promise<void>,
): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('shutdown timeout')), ms);
  try {
    await steps(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}
```

`withDeadline()` uses `setTimeout()` because an `AbortSignal.timeout()` timer does not keep the process alive, so a stuck cleanup can end the process before the deadline without an error. If the deadline passes while connections are open or requests still run, `waitForClose()` or `drain()` rejects and the root container stays undisposed: the handlers can still use its singletons. Exit with a failure code in that case. A long-lived response, for example an event stream, keeps its connection open: end it when the shutdown starts.

Node.js treats a connection as idle as soon as its response has ended, also when bytes are still queued, and `server.close()` closes it. A large response to a slow client can therefore be cut at shutdown. A proxy that buffers responses avoids this.

## Express

```typescript
import express, { type NextFunction, type Request, type Response } from 'express';
import { container } from './lib/container';
import { drain, track, waitForClose, withDeadline } from './lib/in-flight';

const app = express();

// Express does not wait for a route handler after a middleware calls next(),
// so a middleware cannot dispose the scope at the right time. Wrap each route
// handler instead. The scope lives until the handler has finished.
function withScope(handler: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response, next: NextFunction): void => {
    void track((async () => {
      let scope: ReturnType<typeof container.startScope> | undefined;
      try {
        // Inside try: a keep-alive request that arrives while the root is
        // disposed makes startScope() throw a ContainerDisposedError. next()
        // sends it to the error handler, which can answer with 503.
        scope = container.startScope();
        req.scope = scope;
        await handler(req, res);
      } catch (err) {
        next(err);
      } finally {
        // Nothing uses the scope anymore. Log the rejection: the response
        // can already be sent, so no other code reports it.
        await scope?.disposeAsync().catch((err: unknown) => {
          console.error('Async scope disposal failed:', err);
        });
      }
    })());
  };
}

app.get('/users/:id', withScope(async (req, res) => {
  const userRepo = req.scope.get('userRepository');
  const audit = req.scope.get('auditTrail');
  const requestId = req.scope.get('requestId');

  const user = userRepo.findById(req.params.id);
  audit.record(`user.read:${req.params.id} [${requestId}]`);

  res.json(user);
}));

// Multi-registration: run all middleware handlers
app.use((req, res, next) => {
  const handlers = container.getAll('middleware');
  handlers.forEach(h => h.run());
  next();
});

// Graceful shutdown: stop accepting requests, wait for the running requests
// and their scope disposals, then dispose the root. Once the root starts its
// disposal, a scope cannot resolve services anymore.
const server = app.listen(3000);
process.once('SIGTERM', async () => {
  try {
    await withDeadline(5000, async (signal) => {
      // Stop accepting new connections.
      const closed = new Promise<void>((resolve) => server.close(() => resolve()));
      await waitForClose(server, closed, signal); // Wait for uploads and responses.
      await drain(signal); // Wait for running handlers and their scope disposals.
      await container.disposeAsync({ signal }); // Awaits async singleton cleanup (DB pools).
    });
    process.exit(0);
  } catch (err) {
    console.error('Shutdown failed:', err); // The timeout or a DisposalError
    process.exit(1);
  }
});

// TypeScript: extend the Request type
declare module 'express' {
  interface Request {
    scope: ReturnType<typeof container.startScope>;
  }
}
```

## Hono

```typescript
import { Hono } from 'hono';
import { container } from './lib/container';

// Type-safe context variables
type Env = {
  Variables: {
    scope: ReturnType<typeof container.startScope>;
  };
};

const app = new Hono<Env>();

// Scope middleware
app.use('*', async (c, next) => {
  const scope = container.startScope();
  c.set('scope', scope);
  try {
    await next();
  } finally {
    // ⚠️ PICK ONE of the two lines below based on your deployment target.
    // Running both, or the wrong one, will either double-dispose or add
    // latency to every response.

    // [Node / Bun / Deno] — await cleanup before the request resolves:
    await scope.disposeAsync();

    // [Workers / Vercel Edge] — fire-and-forget via executionCtx so
    // cleanup runs after the response is sent, without adding latency:
    //   c.executionCtx.waitUntil(scope.disposeAsync());
  }
});

app.get('/users/:id', (c) => {
  const scope = c.get('scope');
  const userRepo = scope.get('userRepository');
  const audit = scope.get('auditTrail');
  const requestId = scope.get('requestId');

  const user = userRepo.findById(c.req.param('id'));
  audit.record(`user.read:${c.req.param('id')} [${requestId}]`);

  return c.json(user);
});

// Multi-registration in middleware
app.use('*', async (c, next) => {
  const handlers = container.getAll('middleware');
  handlers.forEach(h => h.run());
  await next();
});

export default app;
```

**Hono note:** Put `await next()` in `try`/`finally`. Do not call `scope.dispose()` on the line after `next()`. `finally` also disposes the scope when a handler throws. On Node, Bun, and Deno, wrap the middleware body in `track()` if your shutdown drains requests. This middleware fits only handlers that finish their work before they return. For a streaming response (`c.body(stream)`, `streamSSE()`, or a `Response` with a `ReadableStream`), `await next()` resolves while the stream still runs. Use [Streaming responses](#streaming-responses) for such a route.

## Fastify

```typescript
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import { container } from './lib/container';
import { drain, track, waitForClose, withDeadline } from './lib/in-flight';

const fastify = Fastify();

// Decorator for type safety
fastify.decorateRequest('scope', null);

// Wrap each route handler. Fastify sends the return value after the handler
// has finished, and the scope is disposed before that. Do not dispose in an
// onResponse hook: Fastify does not run it for a request that the client aborts.
function withScope<T>(
  handler: (request: FastifyRequest, reply: FastifyReply) => Promise<T>,
) {
  return (request: FastifyRequest, reply: FastifyReply): Promise<T> =>
    track((async () => {
      let scope: ReturnType<typeof container.startScope> | undefined;
      try {
        // Inside try, so that the disposal in finally covers every case.
        scope = container.startScope();
        request.scope = scope;
        return await handler(request, reply);
      } finally {
        await scope?.disposeAsync().catch((err: unknown) => {
          request.log.error({ err }, 'scope dispose failed');
        });
      }
    })());
}

fastify.get('/users/:id', withScope(async (request) => {
  const { id } = request.params as { id: string };
  const userRepo = request.scope.get('userRepository');
  const audit = request.scope.get('auditTrail');
  const requestId = request.scope.get('requestId');

  const user = userRepo.findById(id);
  audit.record(`user.read:${id} [${requestId}]`);

  return user;
}));

// Graceful shutdown. Start the deadline first, then call fastify.close() to
// stop accepting requests. Do not await close() alone: it waits until every
// connection has closed, and an idle keep-alive connection can keep it open
// until keepAliveTimeout. waitForClose() shortens that timeout. While
// Fastify closes, it answers late requests with 503.
process.once('SIGTERM', async () => {
  try {
    await withDeadline(5000, async (signal) => {
      // A failed onClose hook must not skip the disposal of the root.
      const closed = fastify.close().catch((err: unknown) => {
        fastify.log.error({ err }, 'close failed');
      });
      await waitForClose(fastify.server, closed, signal); // Wait for uploads and responses.
      await drain(signal); // Wait for running handlers and their scope disposals.
      await container.disposeAsync({ signal }); // Then dispose the root.
    });
    process.exit(0);
  } catch (err) {
    fastify.log.error({ err }, 'shutdown failed'); // The timeout or a DisposalError
    process.exit(1);
  }
});

// TypeScript: extend request
declare module 'fastify' {
  interface FastifyRequest {
    scope: ReturnType<typeof container.startScope>;
  }
}
```

**Fastify note:** Fastify does not run `onResponse` for a request that the client aborts, so do not dispose a request scope there. Create the scope in the handler, or use a per-route wrapper such as `withScope()`. Do not drain or dispose the root in an `onClose` hook either: Fastify runs `onClose` only after all connections have closed, and an idle keep-alive connection can delay that until `keepAliveTimeout` (72 seconds by default). Run the drain and the root disposal in the `SIGTERM` handler, under a deadline that starts before `fastify.close()`.

## NestJS (hybrid: Kizuna next to the NestJS container)

Kizuna does not replace the NestJS dependency injection container. This pattern uses Kizuna for specific modules next to NestJS.

```typescript
// lib/kizuna-container.ts
import { ContainerBuilder } from '@shirudo/kizuna';

export const kizunaContainer = new ContainerBuilder()
  .registerSingleton('logger', Logger)
  .registerScoped('auditTrail', AuditTrail, 'logger')
  .registerScopedFactory('requestId', () => crypto.randomUUID())
  .addSingletonFactory('validators', () => new LengthValidator())
  .addSingletonFactory('validators', () => new FormatValidator())
  .build();
```

```typescript
// kizuna-scope.interceptor.ts
import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
} from '@nestjs/common';
import { from, lastValueFrom, Observable } from 'rxjs';
import { kizunaContainer } from './lib/kizuna-container';
import { track } from './lib/in-flight';

@Injectable()
export class KizunaScopeInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest();
    return from(track(this.handle(request, next)));
  }

  private async handle(
    request: { kizunaScope?: ReturnType<typeof kizunaContainer.startScope> },
    next: CallHandler,
  ): Promise<unknown> {
    const scope = kizunaContainer.startScope();
    request.kizunaScope = scope;
    try {
      // Wait for the single result of the handler, then dispose.
      // lastValueFrom() keeps only the last value of a stream.
      return await lastValueFrom(next.handle(), { defaultValue: undefined });
    } finally {
      await scope.disposeAsync().catch((err: unknown) => {
        console.error('Async scope disposal failed:', err);
      });
    }
  }
}
```

This interceptor is for handlers that return one value. `lastValueFrom()` drops every value of a stream except the last one, so it breaks a streaming handler, for example one that sends server-sent events. Do not use the interceptor for such a handler. Let the handler start its own scope and dispose it when its stream completes, fails, or is cancelled, as [Streaming responses](#streaming-responses) shows.

```typescript
// users.controller.ts
import { Controller, Get, Param, Req } from '@nestjs/common';
import { UseInterceptors } from '@nestjs/common';
import { KizunaScopeInterceptor } from './kizuna-scope.interceptor';

@Controller('users')
@UseInterceptors(KizunaScopeInterceptor)
export class UsersController {
  @Get(':id')
  findOne(@Param('id') id: string, @Req() req: any) {
    const audit = req.kizunaScope.get('auditTrail');
    const requestId = req.kizunaScope.get('requestId');
    audit.record(`user.read:${id} [${requestId}]`);

    // Multi-registration: validate input with all validators
    const validators = kizunaContainer.getAll('validators');
    const allValid = validators.every(v => v.validate(id));

    return { id, valid: allValid };
  }
}
```

```typescript
// main.ts — graceful shutdown
import { NestFactory } from '@nestjs/core';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  // On SIGTERM, Nest closes the HTTP server and then calls
  // onApplicationShutdown().
  app.enableShutdownHooks(['SIGTERM']);

  // Nest calls onApplicationShutdown() only after every connection has closed,
  // so an open event stream would block it. Start a deadline at the signal. It
  // does not keep the process alive by itself.
  process.once('SIGTERM', () => {
    // Close a connection that becomes idle after the server has closed.
    app.getHttpServer().keepAliveTimeout = 1;
    setTimeout(() => {
      console.error('Shutdown timed out');
      process.exit(1);
    }, 10_000).unref();
  });

  await app.listen(3000);
}
```

```typescript
// kizuna-shutdown.service.ts — register it as a provider in AppModule
import { Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { kizunaContainer } from './lib/kizuna-container';
import { drain, withDeadline } from './lib/in-flight';

@Injectable()
export class KizunaShutdown implements OnApplicationShutdown {
  async onApplicationShutdown(): Promise<void> {
    await withDeadline(5000, async (signal) => {
      // The closed server does not wait for the handler of an aborted
      // request, so wait for the tracked requests first.
      await drain(signal);
      // A scope cannot resolve services once the root starts its disposal.
      await kizunaContainer.disposeAsync({ signal });
    });
  }
}
```

**When NestJS + Kizuna makes sense:**
- Migration: move parts of the NestJS dependency injection to Kizuna step by step
- Multi-registration: NestJS has no `getAll()`, Kizuna has
- Framework-independent modules: services that must also run outside NestJS

**When not:** The whole app is NestJS, and you get no benefit from the Kizuna features. Two dependency injection containers add overhead.

## Streaming responses

A streaming response outlives its handler. The handler returns the response object, and the framework sends the stream later. If a wrapper or middleware disposes the scope when the handler returns, the stream runs its queries on a connection that is already back in the pool. Choose one of these:

- Read all data before the handler returns, and stream only plain values.
- Let the stream own its scope. Dispose the scope in a `finally` block of the stream itself, which runs when the stream ends, fails, or is cancelled.

This helper creates a stream that owns its scope. Do not use the scope of a request wrapper or middleware inside the stream.

The helper waits for the producer before it disposes the scope. A producer that waits for events, for example for server-sent events, must therefore stop that wait when `signal` aborts. If it does not, the scope stays open until the next event arrives.

```typescript
// lib/scoped-stream.ts
import { container } from './container';
import { track } from './in-flight';

type Scope = ReturnType<typeof container.startScope>;

// The scope lives until the stream ends, fails, or is cancelled,
// not until the handler returns.
export function scopedStream<T>(
  produce: (scope: Scope, signal: AbortSignal) => AsyncIterable<T>,
): ReadableStream<T> {
  const scope = container.startScope();
  const abort = new AbortController(); // Aborts when the client cancels.
  let iterator: AsyncIterator<T>;
  try {
    iterator = produce(scope, abort.signal)[Symbol.asyncIterator]();
  } catch (err) {
    void scope.disposeAsync().catch((disposalError) => {
      console.error('Stream scope disposal failed:', disposalError);
    });
    throw err;
  }
  let pending: Promise<unknown> | undefined; // The last read of the producer.
  let release = () => {};
  void track(new Promise<void>((resolve) => { release = resolve; })); // The shutdown waits for the stream.
  let disposed = false;
  const dispose = async () => {
    if (disposed) return;
    disposed = true;
    try {
      await scope.disposeAsync();
    } catch (err) {
      console.error('Stream scope disposal failed:', err);
    } finally {
      release();
    }
  };

  return new ReadableStream<T>({
    async pull(controller) {
      try {
        const next = iterator.next();
        pending = next;
        const result = await next;
        // `cancel()` owns the disposal now: the producer can still clean up.
        if (abort.signal.aborted) return;
        if (result.done) {
          controller.close();
          await dispose();
        } else {
          controller.enqueue(result.value);
        }
      } catch (err) {
        if (abort.signal.aborted) {
          // The cancelled stream takes no error, so report it here.
          if (err !== abort.signal.reason) {
            console.error('Stream producer failed after cancel:', err);
          }
          return;
        }
        controller.error(err);
        await dispose();
      }
    },
    async cancel(reason) {
      // The client went away. Stop the producer, then dispose.
      abort.abort(reason);
      try {
        await iterator.return?.(reason);
        // Not every iterator queues `return()` behind a pending `next()`.
        await pending?.catch(() => {});
      } finally {
        await dispose();
      }
    },
  });
}
```

```typescript
// A Hono route that streams one JSON line per user
import { scopedStream } from './lib/scoped-stream';

const ndjson = { 'content-type': 'application/x-ndjson' };

app.get('/users/export', (c) => {
  // A HEAD request discards the body without reading or cancelling it,
  // so answer it before the stream and its scope exist.
  if (c.req.method === 'HEAD') {
    return new Response(null, { headers: ndjson });
  }
  const lines = scopedStream(async function* (scope) {
    const userRepo = scope.get('userRepository');
    for (const id of ['1', '2', '3']) {
      yield `${JSON.stringify(userRepo.findById(id))}\n`;
    }
  });
  return new Response(lines.pipeThrough(new TextEncoderStream()), {
    headers: ndjson,
  });
});
```

A stream starts to pull as soon as it is created. If the body is then
discarded without being read to the end or cancelled, the stream never
disposes its scope, and the shutdown drain waits for it until the deadline.
Create the stream only for a response that will be sent with its body. Answer
a `HEAD` request, or any request that only needs the headers, without it.

## What lives where

| Lifecycle | Root container | Scope A (Request 1) | Scope B (Request 2) |
| --- | --- | --- | --- |
| Singleton | Instance X | Instance X (same) | Instance X (same) |
| Scoped | Rejected (`ScopeRequiredError`); one shared instance with `rootScopedServices: 'allow'` | Instance A | Instance B (new) |
| Transient | new each get() | new each get() | new each get() |
| Multi (singleton) | [Impl1, Impl2] | [Impl1, Impl2] (same) | [Impl1, Impl2] (same) |
| Multi (scoped) | Rejected (`ScopeRequiredError`); the same shared instances on each call with `rootScopedServices: 'allow'` | [new A1, new A2] | [new B1, new B2] |

## Disposal behavior

- **Scoped instances:** If the instance has a `dispose()` method, it is called when the scope is disposed.
- **Singleton instances:** Disposed only when the **root container** is disposed (not when child scopes are disposed). If the singleton instance has a `[Symbol.dispose]` or `dispose()` method, it is called automatically.
- **Transient instances:** Not tracked. The lifecycle holds no references.
- **Multi-registrations:** Each implementation follows its own lifecycle's disposal rules.
- **Dependency order:** The container cleans consumers before their declared dependencies. Async cleanup starts a dependency after all its consumers complete cleanup.

Always dispose scopes. Undisposed scopes leak whatever resources scoped services hold (connections, file handles, transactions).

After `container.dispose()`, all calls to `get()`, `getAll()`, and `startScope()` throw `"Cannot access services from a disposed container"`.

## Common mistake: scopes are read-only

Do NOT try to add registrations to a scope. Scopes returned by `startScope()` are read-only containers. Methods like `registerInstance()` and `reset()` do not exist.

For per-request values, use scoped factories:

```typescript
.registerScopedFactory('requestId', () => crypto.randomUUID())
```

## Performance: startScope() is O(n)

Every `startScope()` allocates a new container, a new record object, and a new `ServiceWrapper` for every registered service — including singletons. With many services and high request throughput, this creates allocation pressure. There is no scope pooling or `reset()` method.
