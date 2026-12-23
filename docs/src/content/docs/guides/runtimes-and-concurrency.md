---
title: Runtimes and concurrency
description: The runtimes that CI tests, patterns for serverless and edge platforms, and rules for workers and threads.
---

## Tested runtimes

### Node.js

Kizuna supports the Node.js release lines that the Node.js project still
maintains, and the current release. `package.json` declares `"node": ">=22.12.0"`.
The CI workflow builds and tests Kizuna on these Node.js versions:

- `22.12.x`, the lowest supported version (Node.js 22, maintenance LTS)
- `24.x` (Node.js 24, LTS)
- `26.x` (Node.js 26, current release)

A test keeps `engines` and the CI matrix in sync.

### Bun

A second CI job runs the test suite on Bun `1.4.4`, on Linux amd64 and Linux
arm64. Vitest runs its workers on Bun, so the code under test runs on Bun.
The job also runs the built package on Bun. It builds a container, resolves
services, uses scopes, and disposes values with sync and async cleanup hooks.
A test keeps the documented Bun version and the CI version in sync.

### Bundlers and module formats

The package test installs the packed tarball in a Vite React TypeScript project.
It checks the ESM, CommonJS, NodeNext, and consumer-build paths. A second
Vite build imports only `interfaceToken` and checks that the bundle keeps none
of the container, resolution, diagnostics, validation, or borrowing code. The test suite runs the same check with the Vite version that
this repository pins.

### Edge runtimes

The edge test runs the built ESM bundle in workerd through Miniflare. It does
not enable `nodejs_compat`.

### Not tested

CI does not run Kizuna in a browser, AWS Lambda, Vercel Edge, Deno, a Bun
version other than `1.4.4`, or a Node.js version before 22.12. The Vite gate is
a consumer build, not a browser-runtime test.

### Build target and size

The package build target is `esnext`. A consumer must transform this output for
an older JavaScript target.

The root entry with all exports is about 14 KiB after minification and gzip. CI
fails when the package exceeds one of its
[size budgets](https://github.com/shi-rudo/kizuna/blob/main/docs/feature-evidence.md#package-size).

Read the
[feature evidence matrix](https://github.com/shi-rudo/kizuna/blob/main/docs/feature-evidence.md)
for the complete test boundary.

## Cloudflare Workers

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
      // (Calling disposeAsync earlier would mark the scope disposed and break
      // any service resolution still happening in handle().)
      ctx.waitUntil(scope.disposeAsync());
    }
  }
};
```

The workerd test covers this container and scope pattern.

`ctx.waitUntil()` gives the cleanup up to 30 seconds after the response. Workers
then [cancels it](https://developers.cloudflare.com/workers/runtime-apis/context/).

### Database clients

Register a database client as scoped, not as singleton. If a request uses an I/O
object of a different request, Workers throws
[`Cannot perform I/O on behalf of a different request`](https://developers.cloudflare.com/workers/observability/errors/).
Workers also allows no I/O outside a request.

For PostgreSQL and MySQL, Cloudflare recommends Hyperdrive. It keeps the
connection pool outside your Worker, so a
[new client for each request](https://developers.cloudflare.com/hyperdrive/concepts/connection-lifecycle/)
is fast.

## AWS Lambda

CI does not run this pattern on AWS Lambda. Run it in the target application
before production use.

```typescript
import { ContainerBuilder } from '@shirudo/kizuna';

// Built once for each execution environment. Later invocations reuse it.
const container = new ContainerBuilder()
  .registerSingleton('Logger', Logger)
  .registerScoped('RequestContext', RequestContext)
  .registerScoped('OrderService', OrderService, ['Logger', 'RequestContext'])
  .build();

export const handler = async (event: OrderEvent): Promise<OrderResult> => {
  const scope = container.startScope();
  try {
    return await scope.get('OrderService').placeOrder(event);
  } finally {
    // Wait for the cleanup, but keep the result if the cleanup fails
    await scope.disposeAsync().catch((error: unknown) => {
      console.error('Scope cleanup failed', error);
    });
  }
};
```

- **Await the cleanup.** Lambda can freeze the environment after the handler
  returns. Unfinished work then
  [stops until the next invocation](https://docs.aws.amazon.com/lambda/latest/dg/lambda-runtime-environment.html),
  or never continues.
- **Do not let a cleanup error replace the result.** If the handler rejects,
  Lambda can send the same event again, for example for a queue. The shop then
  gets the same order twice.
- **Keep connection pools small.** By default, an environment handles one
  invocation at a time. Each environment has its own pool, so the number of
  connections grows with the number of environments.
- **Do not wait for a shutdown.** Lambda does not guarantee time for the disposal
  of the root container. Do not keep data in a singleton that only its cleanup
  hook saves.

## Vercel Edge

Vercel [deprecated](https://vercel.com/docs/fluid-compute) standalone functions on
the Edge runtime and recommends the Node.js runtime. Use this pattern only for an
existing Edge function.

CI does not deploy this pattern to Vercel Edge. Run this pattern in the target
application before production use.

```typescript
import { ContainerBuilder } from '@shirudo/kizuna';

const container = new ContainerBuilder()
  .registerSingleton('Logger', Logger)
  .registerScoped('RequestContext', RequestContext)
  .build();

export const config = { runtime: 'edge' };

export default async function handler(req: Request): Promise<Response> {
  // `await using` ensures disposeAsync runs even on throw
  await using scope = container.startScope();
  // `return await`: without it, the scope is disposed before `handle` finishes.
  return await handle(req, scope);
}
```

## Keep request state out of singletons

An edge runtime can reuse one isolate across requests. A `Singleton` lasts for
the isolate lifetime and can serve multiple users.

If a singleton stores request data, a later request can read that data. Use a
scoped registration for request data.

Choose the [lifetime](/kizuna/concepts/service-lifetimes/#typical-use-cases) by this rule:

- `Singleton`: stateless services, configuration, loggers, KV bindings
- `Scoped`: anything touching the current request (`RequestContext`, database clients and transactions, auth state)
- `Transient`: per-call helpers (UUID generators, timestamps)

## Validation in edge runtimes

Kizuna validates declared graph edges. It does not read constructor source code
or environment variables. Minification does not change validation results.

Factory locator calls are dynamic. Declare fixed factory dependencies that
affect validation or cleanup order.

## Concurrency

Kizuna does not provide thread-safe lifecycle implementations. The application
owns concurrency and shared-state rules.

### One container per worker, one scope per request

```typescript
// Container-per-worker (recommended)
const worker = new Worker('worker.js');
// Each worker creates its own container

// Request-scoped isolation (web servers): one scope per request.
// withScope disposes the scope after the handler has finished.
app.get('/users/:id', withScope(async (req, res, scope) => {
    res.json(await scope.get('UserService').getUser(req.params.id));
}));
```

[HTTP requests](/kizuna/guides/scopes/#http-requests) defines `withScope`.

### Do not share a container across threads

```typescript
// Do not share a container across threads
const sharedContainer = builder.build();
worker.postMessage({ container: sharedContainer }); // ❌ Throws a DataCloneError
```

The [concurrency patterns](https://github.com/shi-rudo/kizuna/blob/main/docs/concurrency-patterns.md) show worker
pools, locks, and further examples.
