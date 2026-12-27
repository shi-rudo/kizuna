# Scoping and Middleware

Request scoping creates a fresh set of scoped service instances per request while sharing singletons across all requests.

**Runtime:** Express, Fastify, and NestJS are Node-only. Hono is multi-runtime (Node, Bun, Deno, Workers, Vercel Edge). On edge runtimes the disposal primitive changes — use `c.executionCtx.waitUntil(scope.disposeAsync())` for fire-and-forget cleanup instead of `await scope.disposeAsync()` in `finally`, to avoid blocking the response with post-request work. See [edge-runtimes.md](edge-runtimes.md).

## The pattern

1. Call `container.startScope()` at request start.
2. Use `scope.get()` / `scope.getAll()` to resolve services within the request.
3. Call `await scope.disposeAsync()` in `finally`, after the work of the handler has finished.

When one function does all the work, for example a job or a queue message, `runInScope()` does these steps. It awaits the work and always disposes the scope:

```typescript
await container.runInScope((scope) => scope.get('importer').run(file));
```

Do not return a scoped service or a stream from it, because the scope ends before the Promise settles. If the work and the cleanup both fail, the Promise rejects with the error of the work, and the diagnostics listener receives the cleanup failure as `UNAWAITED_CLEANUP_FAILED`.

Scoped services share one instance within the scope. Different scopes get different instances. Singletons are shared across all scopes.

Resolve scoped services only from a scope. By default, the root container throws a `ScopeRequiredError` (`code: 'SCOPE_REQUIRED'`) when it resolves a scoped service, also through a transient service or `getAll()`. Code outside a request, such as a background job, a queue consumer, or a script, starts its own scope too. `build({ rootScopedServices: 'allow' })` lets the root keep one value of each scoped service until the root is disposed. Every caller of the root shares that value.

**Dispose only when nothing can still use the scope.** Never dispose a request scope from a response event or a response hook:

- Express `res.on('finish')` and the Fastify `onResponse` hook do not fire when the client aborts the request. The scope and its pooled database connection are never released, and the pool runs out of connections.
- `res.on('close')` fires on an abort while the handler can still run. The connection goes back to the pool, but the handler still uses it. With a pool that reuses connection objects, the handler can then write into and commit the transaction of another request.

Where the middleware can `await next()` (Hono, the NestJS interceptor below), dispose in `finally` after `await next()`. Where `next()` does not wait for the handler (Express), or where only hooks exist (Fastify), wrap each route handler in a `withScope()` helper that disposes in `finally`.

**Streaming responses outlive the handler.** The handler returns, and `await next()` resolves, as soon as the response object exists. The stream still runs and uses the services of the scope, so after a disposal its queries run on a released connection. The wrappers and middleware below cover only handlers that finish their work before they return. The stream must own its scope and must be stopped when the client leaves. Or the handler reads all data before it returns. See [Streaming responses](#streaming-responses).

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
  .registerScoped('userRepository', UserRepository, ['logger'])
  .registerScoped('auditTrail', AuditTrail, ['logger'])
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

`withDeadline()` uses `setTimeout()` because an `AbortSignal.timeout()` timer does not keep the process alive, so a stuck cleanup can end the process before the deadline without an error. If the deadline passes while requests still run, `drain()` rejects and the root container stays undisposed: the running handlers can still use its singletons. Exit with a failure code in that case.

The drain waits for handlers, not for connections. A request that still uploads its body and a response that is still sent have no running handler, so the exit can cut them, also with exit code 0. Node.js closes a connection as soon as its response has ended, also when bytes are still queued, so `server.close()` can cut a large response to a slow client, however long the deadline is. To avoid this, take the instance out of the load balancer before the shutdown, and give running transfers time to finish, or put a proxy in front that buffers requests and responses. A long-lived response, for example an event stream, keeps `drain()` waiting until the deadline: end it when the shutdown starts. `server.close()` does not stop requests on connections that are already open. Under constant load, `drain()` then waits until the deadline. With Express or a plain `node:http` server, set `Connection: close` on each response from the signal on, as the [Express](#express) example does. Fastify answers such requests with 503 by itself. NestJS differs: it waits for every connection before its shutdown hook, so a slow upload runs into the deadline there.

## Express

```typescript
import express, { type NextFunction, type Request, type Response } from 'express';
import { container } from './lib/container';
import { drain, track, withDeadline } from './lib/in-flight';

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

// Multi-registration: run all middleware handlers. Register this before the
// routes: a middleware after a route that answers never runs.
app.use((req, res, next) => {
  const handlers = container.getAll('middleware');
  handlers.forEach(h => h.run());
  next();
});

app.get('/users/:id', withScope(async (req, res) => {
  const userRepo = req.scope.get('userRepository');
  const audit = req.scope.get('auditTrail');
  const requestId = req.scope.get('requestId');

  const id = String(req.params.id);
  const user = userRepo.findById(id);
  audit.record(`user.read:${id} [${requestId}]`);

  res.json(user);
}));

// Graceful shutdown: stop accepting requests, wait for the running requests
// and their scope disposals, then dispose the root. Once the root starts its
// disposal, a scope cannot resolve services anymore.
const server = app.listen(3000);
process.once('SIGTERM', async () => {
  try {
    await withDeadline(5000, async (signal) => {
      // End the reuse of open connections. Otherwise clients keep sending
      // requests on them, and drain() waits until the deadline.
      server.prependListener('request', (_req, res) => {
        res.setHeader('Connection', 'close');
      });
      server.close(); // Stop accepting new connections.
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
declare global {
  namespace Express {
    interface Request {
      scope: ReturnType<typeof container.startScope>;
    }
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

    // Log a failed cleanup: the handler has done its work, so it must not
    // turn the response into an error.
    const report = (err: unknown) =>
      console.error('Async scope disposal failed:', err);

    // [Node / Bun / Deno] — await cleanup before the request resolves:
    await scope.disposeAsync().catch(report);

    // [Workers / Vercel Edge] — fire-and-forget via executionCtx so
    // cleanup runs after the response is sent, without adding latency:
    //   c.executionCtx.waitUntil(scope.disposeAsync().catch(report));
  }
});

// Multi-registration in middleware. Register this before the routes: a
// middleware after a route that answers never runs.
app.use('*', async (c, next) => {
  const handlers = container.getAll('middleware');
  handlers.forEach(h => h.run());
  await next();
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

export default app;
```

**Hono note:** Put `await next()` in `try`/`finally`. Do not call `scope.dispose()` on the line after `next()`. `finally` also disposes the scope when a handler throws. On Node, Bun, and Deno, wrap the middleware body in `track()` if your shutdown drains requests. This middleware fits only handlers that finish their work before they return. For a streaming response (`c.body(stream)`, `streamSSE()`, or a `Response` with a `ReadableStream`), `await next()` resolves while the stream still runs. Use [Streaming responses](#streaming-responses) for such a route.

## Fastify

```typescript
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import { container } from './lib/container';
import { drain, track, withDeadline } from './lib/in-flight';

const fastify = Fastify();

// Decorator for type safety
fastify.decorateRequest('scope');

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
// stop accepting requests. Do not await close(): it waits until every
// connection has closed, and an idle keep-alive connection can keep it open
// until keepAliveTimeout. While Fastify closes, it answers late requests with 503.
process.once('SIGTERM', async () => {
  try {
    await withDeadline(5000, async (signal) => {
      void fastify.close().catch((err: unknown) => {
        fastify.log.error({ err }, 'close failed');
      });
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

**Fastify note:** Fastify does not run `onResponse` for a request that the client aborts, so do not dispose a request scope there. Create the scope in the handler, or use a per-route wrapper such as `withScope()`. Do not drain or dispose the root in an `onClose` hook either: Fastify runs `onClose` only after all connections have closed, and an idle keep-alive connection can delay that until `keepAliveTimeout` (72 seconds by default). Run the drain and the root disposal in the `SIGTERM` handler, under a deadline that starts before `fastify.close()`. The process can exit before `onClose` hooks have run, so do not rely on them for cleanup that must happen: register that resource in the container, and the root disposal releases it.

## NestJS (hybrid: Kizuna next to the NestJS container)

Kizuna does not replace the NestJS dependency injection container. This pattern uses Kizuna for specific modules next to NestJS.

```typescript
// lib/kizuna-container.ts
import { ContainerBuilder } from '@shirudo/kizuna';

export const kizunaContainer = new ContainerBuilder()
  .registerSingleton('logger', Logger)
  .registerScoped('auditTrail', AuditTrail, ['logger'])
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
import { kizunaContainer } from './lib/kizuna-container';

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
- Let the stream own its scope: create and dispose the scope inside the stream. A `finally` block in a generator is not enough on its own. It runs only if the generator has started, and only if the code that sends the stream stops the generator when the client leaves.

### Express and Node.js streams

Create the scope inside the generator, and send the generator with `pipeline()`. Do not wrap this route in `withScope()`:

```typescript
import { pipeline } from 'node:stream/promises';

async function* exportUsers(signal: AbortSignal) {
  // Inside the generator: if it never starts, no scope stays open.
  const scope = container.startScope();
  try {
    const userRepo = scope.get('userRepository');
    for (const id of ['1', '2', '3']) {
      signal.throwIfAborted(); // Also pass the signal to each wait and query.
      yield `${JSON.stringify(userRepo.findById(id))}\n`;
    }
  } finally {
    await scope.disposeAsync().catch((err: unknown) => {
      console.error('Stream scope disposal failed:', err);
    });
  }
}

// Register this route before `/users/:id`, which also matches this path.
app.get('/users/export', async (_req, res) => {
  // Register this before the first `await` of the handler.
  const abort = new AbortController();
  res.once('close', () => abort.abort());
  res.type('application/x-ndjson');
  try {
    // Settles after the `finally` block, so the shutdown waits for the scope.
    await track(pipeline(exportUsers(abort.signal), res));
  } catch (err) {
    // The response is already destroyed, so do not call next(err).
    // Both codes mean that the client left.
    const code = (err as NodeJS.ErrnoException).code ?? '';
    if (!['ERR_STREAM_PREMATURE_CLOSE', 'ABORT_ERR'].includes(code)) {
      console.error('Export failed:', err);
    }
  }
});
```

Do not send it with `Readable.from(exportUsers(signal)).pipe(res)`. When the client leaves, `.pipe()` does not stop the source, so the `finally` block never runs and the scope stays open.

`pipeline()` stops the generator only at a `yield`. It does not interrupt a wait inside the generator, for example for the next event. Pass the signal to each wait, or the scope stays open until the wait ends.

After the client has left, `pipeline()` can hide an error of your cleanup. Catch and log an error of your own cleanup, such as a failed rollback, inside the generator.

### Web streams

This helper creates a stream that owns its scope. Do not use the scope of a request wrapper or middleware inside the stream.

The helper waits for the producer before it disposes the scope. A producer that waits for events, for example for server-sent events, must therefore stop that wait when its `signal` argument aborts. If it does not, the scope stays open until the next event arrives.

```typescript
// lib/scoped-stream.ts
import { container } from './container';
import { track } from './in-flight';

type Scope = ReturnType<typeof container.startScope>;

type StreamOptions = {
  signal?: AbortSignal; // The request signal. It aborts when the client leaves.
  waitUntil?: (work: Promise<void>) => void; // Edge: keeps the cleanup running.
};

// The scope lives until the stream ends, fails, or is cancelled, or until the
// request signal aborts, not until the handler returns.
export function scopedStream<T>(
  produce: (scope: Scope, signal: AbortSignal) => AsyncIterable<T>,
  { signal, waitUntil }: StreamOptions = {},
): ReadableStream<T> {
  if (signal?.aborted) {
    // The client has already left, so return an empty stream without a scope.
    return new ReadableStream<T>({ start: (controller) => controller.close() });
  }
  const scope = container.startScope();
  const abort = new AbortController(); // Aborts when the client leaves.
  let iterator: AsyncIterator<T>;
  let output: ReadableStreamDefaultController<T>;
  let pending: Promise<unknown> | undefined; // The last read of the producer.
  let release = () => {};
  const work = new Promise<void>((resolve) => { release = resolve; });

  const dispose = async () => {
    signal?.removeEventListener('abort', onAbort);
    try {
      await scope.disposeAsync();
    } catch (err) {
      console.error('Stream scope disposal failed:', err);
    } finally {
      release();
    }
  };
  // The stream takes no error after the client has left, so report it here.
  const report = (err: unknown) => {
    // Node.js APIs with a `signal` option throw an AbortError with this cause.
    const { reason } = abort.signal;
    const stopped = err instanceof Error && err.name === 'AbortError' && err.cause === reason;
    if (err !== reason && !stopped) {
      console.error('Stream producer failed after cancel:', err);
    }
  };
  // The client left. Stop the producer, wait for it, then dispose.
  const stop = async (reason: unknown) => {
    if (abort.signal.aborted) return;
    abort.abort(reason);
    try {
      await iterator.return?.(reason);
    } catch (err) {
      report(err);
    }
    // Not every iterator queues `return()` behind a pending `next()`.
    try {
      await pending;
    } catch {
      // pull() reports it.
    }
    await dispose();
  };
  const onAbort = () => {
    output.error(signal?.reason);
    void stop(signal?.reason);
  };

  void track(work); // The shutdown waits for the stream.
  try {
    iterator = produce(scope, abort.signal)[Symbol.asyncIterator]();
    waitUntil?.(work);
  } catch (err) {
    void dispose();
    throw err;
  }

  return new ReadableStream<T>({
    start(controller) {
      output = controller;
      // The producer or `waitUntil` can have aborted the signal.
      if (signal?.aborted) onAbort();
      else signal?.addEventListener('abort', onAbort);
    },
    async pull(controller) {
      try {
        const next = iterator.next();
        pending = next;
        const result = await next;
        // `stop()` owns the disposal now: the producer can still clean up.
        if (abort.signal.aborted) return;
        if (result.done) {
          controller.close();
          await dispose();
        } else {
          controller.enqueue(result.value);
        }
      } catch (err) {
        if (abort.signal.aborted) return report(err);
        controller.error(err);
        await dispose();
      }
    },
    cancel: stop,
  });
}
```

```typescript
// A Hono route that streams one JSON line per user
import { Hono } from 'hono';
import { scopedStream } from './lib/scoped-stream';

const app = new Hono<{ Variables: { requestSignal: AbortSignal } }>();

// Register this before all other middleware. On Node, @hono/node-server 1.x
// aborts the signal only if it was read before the client left.
app.use('*', async (c, next) => {
  c.set('requestSignal', c.req.raw.signal);
  await next();
});

const ndjson = { 'content-type': 'application/x-ndjson' };

app.get('/users/export', (c) => {
  // A HEAD request discards the body without reading or cancelling it,
  // so answer it before the stream and its scope exist.
  if (c.req.method === 'HEAD') {
    return new Response(null, { headers: ndjson });
  }
  const lines = scopedStream(
    async function* (scope) {
      const userRepo = scope.get('userRepository');
      for (const id of ['1', '2', '3']) {
        yield `${JSON.stringify(userRepo.findById(id))}\n`;
      }
    },
    {
      signal: c.get('requestSignal'),
      // [Workers] Add this line, or the cleanup can be cut off when the
      // response ends. See edge-runtimes.md.
      //   waitUntil: (work) => c.executionCtx.waitUntil(work),
    },
  );
  return new Response(lines.pipeThrough(new TextEncoderStream()), {
    headers: ndjson,
  });
});
```

Always pass the request signal. The client can leave while a middleware or the
handler still waits, before the response starts. Versions of
`@hono/node-server` before 2.1.8 then neither read nor cancel the body. Without
the signal, the scope stays open, and the shutdown drain waits for it until the
deadline.

A stream starts to pull as soon as it is created. If the server discards the
body of a completed request without reading or cancelling it, the signal
possibly does not abort either. Create the stream only for a response that will be sent with
its body. Answer a `HEAD` request, or any request that only needs the headers,
without it.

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

After `container.dispose()`, all calls to `get()`, `getAll()`, and `startScope()` throw `"Cannot access services from a disposed container"`, and `runInScope()` rejects with that error.

## Common mistake: scopes are read-only

Do NOT try to add registrations to a scope. Scopes returned by `startScope()` are read-only containers. Methods like `registerInstance()` and `reset()` do not exist.

For data that the caller has, such as the request or the user, declare a scope
value and pass it when the scope starts:

```typescript
const CurrentUser = interfaceToken<User>()('currentUser');

const container = new ContainerBuilder()
  .declareScopeValue(CurrentUser)
  .registerScoped('orders', OrderService, ['currentUser'])
  .build();

const scope = container.startScope({ values: { currentUser: user } });
await container.runInScope(work, { values: { currentUser: user } });
```

Each scope needs every declared value, also a nested scope. A missing or an
undeclared key throws `InvalidScopeValuesError`, and so does a Promise or another
thenable: await it first. The caller owns the value:
Kizuna never disposes it. A singleton cannot depend on it.

For a value that the scope can create itself, use a scoped factory:

```typescript
.registerScopedFactory('requestId', () => crypto.randomUUID())
```

## Performance of startScope()

`startScope()` takes about the same time for every number of registrations. A
scope creates its own values on the first lookup of each key, and it uses the
singletons of the root.
