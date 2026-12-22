# TanStack Start Integration

TanStack Start has server middleware, loaders, and actions — each with different scoping needs.

**Status:** These patterns are recommendations based on TanStack Start architecture constraints. They are not documented in Kizuna's official docs.

**Runtime:** Patterns below assume a Node.js deployment target. If TanStack Start runs on an edge runtime (Cloudflare Workers, Vercel Edge), use fire-and-forget cleanup via the platform's `waitUntil` instead of `await scope.disposeAsync()` — awaiting disposal in the request path adds latency for what is fundamentally post-response work. See [edge-runtimes.md](edge-runtimes.md).

## The core challenge

- **Loaders** can run in parallel for the same route. If each loader creates its own scope, scoped services are not shared between sibling loaders.
- **Actions** run individually, so scoping per action is straightforward.
- **Server middleware** exists in TanStack Start but has a different API surface than Express-style middleware.

## Which pattern where

| Context | Pattern | Scope sharing | Disposal |
| --- | --- | --- | --- |
| Middleware available | `createMiddleware().server()` | All loaders/actions in same request share one scope | `finally` in middleware |
| No middleware | Scope per server function | Each function gets its own scope | `finally` in handler |

**Key decision:** Use middleware when parallel loaders need to share scoped services (e.g., same DB transaction). Use per-function scopes when isolation is preferred.

**Sync vs async disposal:** the examples below use `await scope.disposeAsync()` in `finally`, after `await next()` or after the work of the handler. It waits for async cleanup (DB pool teardown, transaction rollback, file handle close, anything where `dispose()` returns a Promise or `[Symbol.asyncDispose]` is implemented). For shared DB transactions in particular, awaiting disposal ensures rollback/commit completes before the request resolves. Use `scope.dispose()` only for a scope whose cleanup hooks are all synchronous; with an async hook it cannot wait and throws a `DisposalError`.

```
Middleware scope (shared):
  Request → Middleware creates scope
              ├── Loader A → scope.get('tx') ─┐
              ├── Loader B → scope.get('tx') ─┤ same transaction
              └── finally → await scope.disposeAsync()

Per-function scope (isolated):
  Request → Loader A → own scope → dispose
          → Loader B → own scope → dispose
          (each loader gets a different transaction)
```

## Server middleware

TanStack Start's `createMiddleware` can manage scopes across loaders and actions.

```typescript
// app/middleware.ts
import { createMiddleware } from '@tanstack/start';
import { container } from '@/lib/container';

export const withScope = createMiddleware().server(async ({ next }) => {
  const scope = container.startScope();
  try {
    const result = await next({ context: { scope } });
    return result;
  } finally {
    // Runs after next() has finished. Awaits cleanup (e.g. transaction
    // rollback/commit) before the request resolves. Use `scope.dispose()`
    // only if every cleanup hook of the scope is synchronous.
    // A failed cleanup must not replace the result of the work.
    await scope.disposeAsync().catch((err: unknown) => {
      console.error('Async scope disposal failed:', err);
    });
  }
});
```

## Loaders

Attach the middleware to route loaders. Each call of a server function runs the middleware and gets its own scope, also when several loaders of one request run in parallel.

```typescript
// app/routes/users.$id.tsx
import { createFileRoute } from '@tanstack/react-router';
import { createServerFn } from '@tanstack/start';
import { withScope } from '@/middleware';

const getUser = createServerFn({ method: 'GET' })
  .middleware([withScope])
  .handler(async ({ context }) => {
    const userService = context.scope.get('userService');
    return userService.findById(context.params.id);
  });

export const Route = createFileRoute('/users/$id')({
  loader: () => getUser(),
  component: UserPage,
});
```

## Actions

Actions work the same way — attach the middleware for scoping.

```typescript
import { createServerFn } from '@tanstack/start';
import { withScope } from '@/middleware';

const createUser = createServerFn({ method: 'POST' })
  .middleware([withScope])
  .handler(async ({ context, data }) => {
    const userService = context.scope.get('userService');
    return userService.create(data);
  });
```

## Fallback: scope per function

If middleware is not available or not desired, create and dispose a scope within each server function.

```typescript
import { createServerFn } from '@tanstack/start';
import { container } from '@/lib/container';

const getUser = createServerFn({ method: 'GET' })
  .handler(async ({ data }) => {
    const scope = container.startScope();
    try {
      const userService = scope.get('userService');
      // `return await`: without it, the scope is disposed before the work finishes.
      return await userService.findById(data.id);
    } finally {
      // A failed cleanup must not replace the result of the work.
      await scope.disposeAsync().catch((err: unknown) => {
        console.error('Async scope disposal failed:', err);
      });
    }
  });
```

**When per-function makes sense:** Simple CRUD operations where loaders don't need shared state. Avoids middleware complexity for straightforward cases.

## When to use singletons vs. scoped

| Service type | Lifecycle | Why |
| --- | --- | --- |
| DB connection pool | Singleton | Shared across all requests |
| Logger | Singleton | Stateless |
| DB transaction | Scoped + middleware | Shared across parallel loaders in same request |
| User context | Scoped | Different per request |
| Request ID | Scoped factory | `.registerScopedFactory('requestId', () => crypto.randomUUID())` |

## Key differences from Express

| Concern | Express | TanStack Start |
| --- | --- | --- |
| Scope creation | `withScope()` route wrapper | `createMiddleware().server()` |
| Scope sharing | Via `req.scope` | Via middleware `context` |
| Disposal trigger | `finally` in a route handler wrapper | `finally` block in middleware |
| Parallel loaders | N/A | Share scope via middleware context |
