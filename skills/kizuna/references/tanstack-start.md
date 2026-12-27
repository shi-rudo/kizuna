# TanStack Start Integration

TanStack Start has server middleware, loaders, and actions — each with different scoping needs.

**Status:** These patterns are recommendations based on TanStack Start architecture constraints. They are not documented in Kizuna's official docs.

**Runtime:** Patterns below assume a Node.js deployment target. If TanStack Start runs on an edge runtime (Cloudflare Workers, Vercel Edge), use fire-and-forget cleanup via the platform's `waitUntil` instead of `await scope.disposeAsync()` — awaiting disposal in the request path adds latency for what is fundamentally post-response work. See [edge-runtimes.md](edge-runtimes.md).

## The core challenge

- **Loaders** can run in parallel for the same route. Each server function that a loader calls has its own scope, so scoped services are not shared between parallel loaders.
- **Actions** run individually, so scoping per action is straightforward.
- **Server middleware** exists in TanStack Start but has a different API surface than Express-style middleware.

## Which pattern where

| Context | Pattern | Scope sharing | Disposal |
| --- | --- | --- | --- |
| Middleware available | `createMiddleware().server()` | Each server function call gets its own scope | `finally` in middleware |
| No middleware | Scope in the handler | Each server function call gets its own scope | `finally` in handler |

**Key decision:** Both patterns give one scope to each server function call. Middleware writes the scope code once for all server functions. To share a transaction, do the work in one server function: two server function calls always use two scopes and two transactions.

**Sync vs async disposal:** the examples below use `await scope.disposeAsync()` in `finally`, after `await next()` or after the work of the handler. It waits for async cleanup (DB pool teardown, transaction rollback, file handle close, anything where `dispose()` returns a Promise or `[Symbol.asyncDispose]` is implemented). For DB transactions in particular, awaiting disposal ensures rollback/commit completes before the request resolves. Use `scope.dispose()` only for a scope whose cleanup hooks are all synchronous; with an async hook it cannot wait and throws a `DisposalError`.

```
Two server functions (two transactions):
  Request → Loader A → server function A → own scope → own transaction → dispose
          → Loader B → server function B → own scope → own transaction → dispose

One server function (one transaction):
  Request → Loader → server function → scope
                       ├── orders → scope.get('tx') ─┐
                       ├── stock  → scope.get('tx') ─┤ same transaction
                       └── finally → await scope.disposeAsync()
```

## Server middleware

TanStack Start's `createMiddleware` can start and dispose the scope of each server function call.

```typescript
// app/middleware.ts
import { createMiddleware } from '@tanstack/react-start';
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

Attach the middleware to the server functions that the loaders call. Each call of a server function runs the middleware and gets its own scope, also when several loaders of one request run in parallel.

```typescript
// app/routes/users.$id.tsx
import { createFileRoute } from '@tanstack/react-router';
import { createServerFn } from '@tanstack/react-start';
import { withScope } from '@/middleware';

const getUser = createServerFn({ method: 'GET' })
  .middleware([withScope])
  .validator((id: string) => id)
  .handler(async ({ context, data: id }) => {
    const userService = context.scope.get('userService');
    return userService.findById(id);
  });

export const Route = createFileRoute('/users/$id')({
  loader: ({ params }) => getUser({ data: params.id }),
  component: UserPage,
});
```

## Actions

Actions work the same way — attach the middleware for scoping.

```typescript
import { createServerFn } from '@tanstack/react-start';
import { withScope } from '@/middleware';

const createUser = createServerFn({ method: 'POST' })
  .middleware([withScope])
  .validator((data: { name: string }) => data)
  .handler(async ({ context, data }) => {
    const userService = context.scope.get('userService');
    return userService.create(data);
  });
```

## Fallback: scope per function

If middleware is not available or not desired, create and dispose a scope within each server function.

```typescript
import { createServerFn } from '@tanstack/react-start';
import { container } from '@/lib/container';

const getUser = createServerFn({ method: 'GET' })
  .validator((data: { id: string }) => data)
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

**When this makes sense:** The application has only a few server functions, so middleware saves little code.

## When to use singletons vs. scoped

| Service type | Lifecycle | Why |
| --- | --- | --- |
| DB connection pool | Singleton | Shared across all requests |
| Logger | Singleton | Stateless |
| DB transaction | Scoped | Shared by the services of one server function call |
| User context | Scoped | Different per request |
| Request ID | Scoped factory | `.registerScopedFactory('requestId', () => crypto.randomUUID())` |

## Key differences from Express

| Concern | Express | TanStack Start |
| --- | --- | --- |
| Scope creation | `withScope()` route wrapper | `createMiddleware().server()` |
| Scope sharing | Via `req.scope` | Via middleware `context` |
| Disposal trigger | `finally` in a route handler wrapper | `finally` block in middleware |
| Parallel loaders | N/A | Each server function call has its own scope |
