# Edge Runtimes — Cloudflare Workers, Vercel Edge

The automated edge suite runs the built ESM bundle in workerd through
Miniflare. It does not enable `nodejs_compat`.

CI tests Bun `1.5.0` on Linux amd64 and arm64 only, and Deno `2.9.8` on Linux
amd64 only. It does not deploy Kizuna to Vercel Edge or Deno Deploy. It also does
not run a browser test. Run Kizuna in each untested target runtime, and in other
Bun and Deno versions or platforms.

## Cloudflare Workers pattern

```typescript
import { ContainerBuilder } from '@shirudo/kizuna';

// Built once per isolate at module load — cheap (no service is instantiated here)
const container = new ContainerBuilder()
  .registerSingleton('Logger', Logger)
  .registerScoped('RequestContext', RequestContext)
  .registerScoped('UserService', UserService, ['Logger', 'RequestContext'])
  .build();

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const scope = container.startScope();
    try {
      // Use the scope synchronously inside the handler
      return await handle(req, scope);
    } finally {
      // Schedule async cleanup AFTER the scope was used. ctx.waitUntil lets it
      // run after the response is sent, without adding latency to the request.
      ctx.waitUntil(scope.disposeAsync());
    }
  }
};
```

**Why `try/finally` matters:** `scope.disposeAsync()` marks the scope disposed synchronously at the start of the async function it returns. If you scheduled it before using the scope, every subsequent `scope.get(...)` call inside `handle()` would throw `"Cannot access services from a disposed container"`. The `finally` block runs after `await handle(req, scope)` resolves, ensuring disposal is scheduled only once the scope is no longer in use.

### Streaming responses on Workers

The pattern above does not fit a streaming response: the stream still uses the
scope after the handler returns. Let the stream own its scope with the
`scopedStream()` helper from
[Streaming responses](scoping-and-middleware.md#streaming-responses), and pass
it `waitUntil`:

```typescript
const rows = scopedStream(produceRows, {
  signal: req.signal,
  waitUntil: (work) => ctx.waitUntil(work),
});
```

Workers end the request when the response body ends. Without `waitUntil`, an
async cleanup starts, but it can be cut off before it finishes, and no error is
logged.

Workers abort `req.signal` when the client leaves only with a compatibility date
of 2026-11-17 or later. With an earlier date, add the compatibility flag
`enable_request_signal`. Otherwise the scope is not disposed when the client
leaves. After the response ends or the client leaves, `waitUntil` gives the
cleanup at most 30 seconds.

## Vercel Edge Functions pattern

Vercel deprecated standalone functions on the Edge runtime and recommends the
Node.js runtime. Use this pattern only for an existing Edge function.

This pattern is integration guidance. CI does not deploy it to Vercel Edge.

```typescript
import { ContainerBuilder } from '@shirudo/kizuna';

const container = new ContainerBuilder()
  .registerSingleton('Logger', Logger)
  .registerScoped('RequestContext', RequestContext)
  .build();

export const config = { runtime: 'edge' };

export default async function handler(req: Request): Promise<Response> {
  // `await using` ensures disposeAsync runs on every code path (including throws),
  // and blocks the response until cleanup completes. Acceptable when cleanup is fast.
  //
  // For fire-and-forget post-response cleanup, Vercel exposes waitUntil via
  // `import { waitUntil } from '@vercel/functions'` — use a try/finally pattern
  // like the Workers example and pass scope.disposeAsync() to waitUntil() instead
  // of awaiting it inline.
  await using scope = container.startScope();
  // `return await`: without it, the scope is disposed before `handle` finishes.
  return await handle(req, scope);
}
```

## Isolate reuse: do not put request state in singletons

Edge runtimes reuse the same isolate across requests. A `Singleton` lives for the lifetime of the isolate — across users. If a singleton accidentally captures request-specific state (auth tokens, user IDs, tenant data), that state leaks to the next request served by the same isolate.

This is not a Kizuna bug — it's the definition of `Singleton`. But the failure mode is more dangerous on the edge than on a per-process server, because isolate-sharing is invisible by default.

**Rule of thumb:**

| Use Singleton for | Use Scoped for | Use Transient for |
| --- | --- | --- |
| Stateless services | Anything touching the current request | Per-call helpers |
| Configuration | `RequestContext`, auth state | UUID generators |
| Loggers, KV bindings | Database clients and transactions | Timestamps |

On Cloudflare Workers, a request cannot use an I/O object that a different
request created. The error is `Cannot perform I/O on behalf of a different
request`. Register a database client there as scoped, not as singleton.

If you find yourself mutating a singleton after first construction, it should probably be Scoped instead.

## Deterministic graph validation

Kizuna validates declared dependency keys. It does not inspect constructor
source code, parameter names, or runtime environment variables.

Minification does not change validation results. Only declared factory keys add
graph edges.

## What kizuna does NOT do for you

- **Code-splitting per service** — kizuna does not provide `registerSingletonAsyncFactory` or similar. If service A is heavy and only used on one route, route-level splitting (Workers' multiple `fetch` handlers, Vercel's per-route Edge Functions) is the right primitive.
- **Cross-isolate state sharing** — singletons are per-isolate. Use Durable Objects, KV, or the platform's primitives for shared state.
- **Connection pooling** — kizuna does not wrap the platform's binding (e.g. `env.DB`, `env.KV`). Read it with `import { env } from 'cloudflare:workers'` in a factory, or pass the `env` of the handler to the scope as a [declared scope value](scoping-and-middleware.md).

## See also

- [Lifecycle guide](lifecycle-guide.md) — captive-dependency rules apply doubly on the edge (a singleton holding a scoped instance becomes cross-request state in an isolate)
- [Scoping and middleware](scoping-and-middleware.md) — Node-side patterns for comparison
