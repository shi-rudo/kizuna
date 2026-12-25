---
title: Runtimes
description: The runtimes that CI tests, and patterns for serverless and edge platforms.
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

A second CI job runs the test suite on Bun `1.5.0`, on Linux amd64 and Linux arm64.
Vitest runs its workers on Bun, so the code under test runs on Bun.
The job also runs the built package on Bun. It builds a container, resolves
services, uses scopes, and disposes values with sync and async cleanup hooks.
A test keeps the documented Bun version and the CI version in sync.

### Deno

A third CI job runs the test suite and the built package on Deno `2.9.8`, on Linux
amd64. Vitest runs its workers on Deno, so the code under test runs on Deno. A test
keeps the documented Deno version and the CI version in sync.

### Bundlers and module formats

The package test installs the packed tarball in a Vite React TypeScript project.
It checks the ESM, CommonJS, NodeNext, and consumer-build paths. A second
Vite build imports only `interfaceToken` and checks that the bundle keeps none
of the container, resolution, diagnostics, validation, or borrowing code. The test suite runs the same check with the Vite version that
this repository pins.

### Edge runtimes

An edge runtime is a small JavaScript runtime without most Node.js functions. Hosting
platforms use it to run code near the users.

The edge test runs the built package in workerd, the runtime of Cloudflare Workers.
It does not enable `nodejs_compat`, the option that adds Node.js functions.

### Compiled programs and runtimes without JIT

A runtime usually translates the code that runs often into machine code while the
program runs. This is just-in-time compilation (JIT). Some environments do not allow
it, for example for security reasons. Ahead-of-time compilation (AOT) does a part of
this work earlier, for example when you build your application as one executable file.

Both can break a library that creates code from strings or reads the source code of
your classes. Kizuna does neither, so you need no special setup. CI checks two cases:

- the built package on Node.js 24 without JIT, with `node --jitless`
- a minified executable file with precompiled bytecode, from
  `bun build --compile --bytecode`

`build()` creates no service. A program can therefore build its container early, and
it opens no connection until it needs the service.

### Not tested

CI does not run Kizuna in these environments:

- a browser (the Vite test only builds an application, it does not run it)
- React Native
- AWS Lambda, Vercel Edge, and Deno Deploy
- a Bun version other than `1.5.0`, or a Deno version other than `2.9.8`
- a Node.js version before 22.12

If you use one of them, run your own tests there before production use.

### Build target

The package build target is `esnext`. A consumer must transform this output for
an older JavaScript target.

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

This pattern does not fit a [streaming
response](/kizuna/guides/scopes/#streaming-responses), because the stream still uses the
scope after the handler returns. The skill reference shows the [pattern for streams on
Workers](https://github.com/shi-rudo/kizuna/blob/main/skills/kizuna/references/edge-runtimes.md#streaming-responses-on-workers).

### Database clients

Register a database client as scoped, not as singleton. If a request uses an I/O
object of a different request, Workers throws
[`Cannot perform I/O on behalf of a different request`](https://developers.cloudflare.com/workers/observability/errors/).
Workers also allows no I/O outside a request.

Each request then opens its own connection. Without a pooler, this is slow: your
Worker and the database exchange several messages before the first query. A pooler is
a service between your application and the database. It keeps database connections
open and lends them.

How much a pooler helps depends on its location:

- **Hyperdrive** is the pooler that Cloudflare recommends for PostgreSQL and MySQL. It
  [accepts the connection near your Worker](https://developers.cloudflare.com/hyperdrive/concepts/connection-lifecycle/)
  and keeps its open connections near the database. A new client for each request is
  therefore fast.
- **A pooler next to the database**, for example PgBouncer, protects the database from
  too many connections. But each new client still needs the slow start between your
  Worker and the pooler.

### One client is not one database connection

Hyperdrive works in
[transaction mode](https://developers.cloudflare.com/hyperdrive/concepts/connection-pooling/).
Many other poolers can do this too. The pooler then lends a database connection only
for one transaction. Two queries of the same scoped client can use two different
connections.

- Put queries that belong together in one transaction.
- Do not expect that a setting from `SET` still applies after the transaction.
- Do not use a lock that belongs to the connection, such as `pg_advisory_lock`. Use
  `pg_advisory_xact_lock` in a transaction.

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

An edge runtime runs your code in isolates. An isolate is a small JavaScript
environment with its own memory. One isolate can handle many requests, and a
`Singleton` lives as long as the isolate. It can therefore serve several users.

If a singleton stores request data, a later request can read that data. Use a
scoped registration for request data.

Choose the [lifetime](/kizuna/guides/service-lifetimes/#typical-use-cases) by this rule:

- `Singleton`: stateless services, configuration, loggers, KV bindings
- `Scoped`: anything touching the current request (`RequestContext`, database clients and transactions, auth state)
- `Transient`: per-call helpers (UUID generators, timestamps)

## Validation in edge runtimes

Kizuna validates declared graph edges. It does not read constructor source code
or environment variables. Minification does not change validation results.

Factory locator calls are dynamic. Declare fixed factory dependencies that
affect validation or cleanup order.

For workers, threads, and parallel requests, read
[Concurrency](/kizuna/guides/concurrency/).
