# Scoping and Middleware

Request scoping creates a fresh set of scoped service instances per request while sharing singletons across all requests.

**Runtime:** Express, Fastify, and NestJS are Node-only. Hono is multi-runtime (Node, Bun, Deno, Workers, Vercel Edge). On edge runtimes the disposal primitive changes — use `c.executionCtx.waitUntil(scope.disposeAsync())` for fire-and-forget cleanup instead of `await scope.disposeAsync()` in `finally`, to avoid blocking the response with post-request work. See [edge-runtimes.md](edge-runtimes.md).

## The pattern

1. Call `container.startScope()` at request start.
2. Use `scope.get()` / `scope.getAll()` to resolve services within the request.
3. Call `scope.dispose()` (sync) or `await scope.disposeAsync()` (async) when the request completes.

Scoped services share one instance within the scope. Different scopes get different instances. Singletons are shared across all scopes.

Resolve scoped services only from a scope. By default, the root container throws a `ScopeRequiredError` (`code: 'SCOPE_REQUIRED'`) when it resolves a scoped service, also through a transient service or `getAll()`. Code outside a request, such as a background job, a queue consumer, or a script, starts its own scope too. `build({ rootScopedServices: 'allow' })` lets the root keep one value of each scoped service until the root is disposed. Every caller of the root shares that value.

**Sync vs async disposal:** use `disposeAsync()` whenever any registered service has Promise-returning `dispose()` or implements `[Symbol.asyncDispose]` (DB connection pools, file handles, transaction rollback, queue producers). The sync variant starts async cleanup but cannot wait for it, and its `DisposalError` then contains a `TypeError`. Some framework hooks (Express `res.on('finish')`, Fastify `done`-callback hooks) cannot `await` directly; those are noted inline.

## Which framework pattern

| Framework | Scope creation | Scope access | Disposal trigger |
| --- | --- | --- | --- |
| Express | `app.use()` middleware | `req.scope` | `res.on('finish')` |
| Hono | `app.use('*')` middleware | `c.get('scope')` via typed context | After `await next()` |
| Fastify | `onRequest` hook | `request.scope` via decorator | `onResponse` hook |
| NestJS | Interceptor or guard | `request.scope` | Interceptor `finalize()` |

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

## Express

```typescript
import express from 'express';
import { container } from './lib/container';

const app = express();

// Scope middleware — creates and disposes scope per request.
// res.on('finish') is a sync callback that cannot await; if services have
// async cleanup, fire-and-forget disposeAsync(). Handle the rejection here.
app.use((req, res, next) => {
  req.scope = container.startScope();
  res.on('finish', () => {
    void req.scope.disposeAsync().catch((err) => {
      console.error('Async scope disposal failed:', err);
    });
  });
  next();
});

app.get('/users/:id', (req, res) => {
  const userRepo = req.scope.get('userRepository');
  const audit = req.scope.get('auditTrail');
  const requestId = req.scope.get('requestId');

  const user = userRepo.findById(req.params.id);
  audit.record(`user.read:${req.params.id} [${requestId}]`);

  res.json(user);
});

// Multi-registration: run all middleware handlers
app.use((req, res, next) => {
  const handlers = container.getAll('middleware');
  handlers.forEach(h => h.run());
  next();
});

// Graceful shutdown: stop accepting requests, let the running requests
// finish and dispose their scopes, then dispose the root. Once the root starts
// its disposal, a scope cannot resolve services anymore.
const server = app.listen(3000);
process.on('SIGTERM', () => {
  server.close(async () => {
    await container.disposeAsync(); // Awaits async singleton cleanup (DB pools).
    process.exit(0);
  });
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

**Hono-Besonderheit:** `try/finally` um `await next()` ist sicherer als `scope.dispose()` nach `next()` — garantiert Disposal auch bei Fehlern.

## Fastify

```typescript
import Fastify from 'fastify';
import { container } from './lib/container';

const fastify = Fastify();

// Decorator for type safety
fastify.decorateRequest('scope', null);

// Scope hooks
fastify.addHook('onRequest', (request, reply, done) => {
  request.scope = container.startScope();
  done();
});

// onResponse uses a `done` callback rather than returning a Promise, so we
// chain disposeAsync via .then/.catch. Use scope.dispose() (sync) if all
// services are synchronous.
fastify.addHook('onResponse', (request, reply, done) => {
  request.scope.disposeAsync()
    .catch((err) => request.log.error({ err }, 'scope dispose failed'))
    .finally(() => done());
});

fastify.get('/users/:id', (request, reply) => {
  const userRepo = request.scope.get('userRepository');
  const audit = request.scope.get('auditTrail');
  const requestId = request.scope.get('requestId');

  const user = userRepo.findById((request.params as any).id);
  audit.record(`user.read:${(request.params as any).id} [${requestId}]`);

  reply.send(user);
});

// Graceful shutdown — awaits async singleton cleanup before Fastify exits.
fastify.addHook('onClose', (instance, done) => {
  container.disposeAsync()
    .catch((err) => instance.log.error({ err }, 'container dispose failed'))
    .finally(() => done());
});

// TypeScript: extend request
declare module 'fastify' {
  interface FastifyRequest {
    scope: ReturnType<typeof container.startScope>;
  }
}
```

**Fastify-Besonderheit:** `onResponse` wird auch bei Fehlern aufgerufen — Disposal ist zuverlässig. `onClose` Hook eignet sich für Container-Dispose beim Shutdown.

## NestJS (Hybrid — Kizuna neben NestJS DI)

Kizuna ersetzt nicht den NestJS-eigenen DI-Container. Dieses Pattern nutzt Kizuna für spezifische Module neben NestJS.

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
import { Observable, tap } from 'rxjs';
import { kizunaContainer } from './lib/kizuna-container';

@Injectable()
export class KizunaScopeInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    const request = context.switchToHttp().getRequest();
    request.kizunaScope = kizunaContainer.startScope();

    return next.handle().pipe(
      tap({
        finalize: () => request.kizunaScope.dispose(),
      }),
    );
  }
}
```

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
  // onApplicationShutdown(). Running requests can finish first.
  app.enableShutdownHooks();

  await app.listen(3000);
}
```

```typescript
// kizuna-shutdown.service.ts — register it as a provider in AppModule
import { Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { kizunaContainer } from './lib/kizuna-container';

@Injectable()
export class KizunaShutdown implements OnApplicationShutdown {
  async onApplicationShutdown(): Promise<void> {
    // A scope cannot resolve services once the root starts its disposal.
    await kizunaContainer.disposeAsync();
  }
}
```

**Wann NestJS + Kizuna Sinn ergibt:**
- Migration: Schrittweise Teile von NestJS DI zu Kizuna verlagern
- Multi-Registration: NestJS hat kein `getAll()` — Kizuna schon
- Framework-agnostische Module: Services die auch außerhalb von NestJS laufen sollen

**Wann NICHT:** Wenn die gesamte App NestJS ist und du keinen Vorteil aus Kizunas Features ziehst. Zwei DI-Container sind Overhead.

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
