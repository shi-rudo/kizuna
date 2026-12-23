---
title: Concurrency
description: Rules for parallel requests, background jobs, worker threads, and several processes.
---

Concurrency means that your application works on several things in the same period,
for example on the requests of two customers. This page explains what they share,
and how you keep them apart.

**Kizuna is not thread-safe.** Thread-safe means that several threads can use the
same object at the same time without errors. Kizuna does not promise this for a
container. In JavaScript, you also cannot do it by accident: if you send a container
to another thread, you [get an error](#do-not-send-a-container-or-a-service).

The more common risk is inside one thread. Parallel requests share the singletons,
and Kizuna does not make one request wait for another. It has no locks. Your
application must protect the [state of a singleton](#state-in-a-singleton).

## Which situation do you have?

**Parallel requests or jobs.** Each server has this situation. JavaScript runs only
one piece of code at a time. But when a request waits at an `await`, for example
for the database, the code of another request continues. A job is work without a
request, for example an import that runs each night.

**Workers and threads.** A thread runs code. Normally, all of your JavaScript code
runs in one thread, and a long calculation blocks it. A worker is an additional
thread that you start with `new Worker()`, so that such a calculation runs at the
same time. If your code and your libraries never do this, you have no workers.

**Several processes.** A process is one running copy of your program. If you run
`node server.js` in two terminals at the same time, you have two processes. A restart
does not add a process, because it ends the old one first. Each one has its own memory, so they
do not see the variables of each other. The next section shows when you have them.

An application can have more than one of these situations. Then all of their rules
apply:

| Situation | Rule |
| --- | --- |
| Parallel requests or jobs in one process | One container, and one scope for each request or job |
| Web Workers and worker threads | One container for each worker |
| Several processes | One container for each process |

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

### One process or several?

It depends on how you run the application. Node.js, Bun, and Deno are runtimes: programs
that run JavaScript outside a browser. All three start one process by default:

| How you run it | By default | Several processes when |
| --- | --- | --- |
| `node server.js` | One | You run several copies at the same time, or your code uses the `cluster` module |
| `bun server.ts` | One | You run several copies at the same time, for example with [`reusePort`](https://bun.com/docs/guides/http/cluster), or your code uses the `cluster` module |
| `deno run` or `deno serve` | One | You run several copies at the same time |
| One Docker container | One | You run several containers of the same image at the same time |
| PM2 | One | You set `instances` or `-i` |
| Kubernetes Deployment | [One](https://kubernetes.io/docs/concepts/workloads/controllers/deployment/#replicas) | You set `replicas` or use autoscaling |
| Fly.io | [Two](https://fly.io/docs/reference/app-availability/) | Already by default |
| Google Cloud Run | [Up to 100](https://docs.cloud.google.com/run/docs/configuring/max-instances) | More requests arrive |
| Deno Deploy | [One or more](https://docs.deno.com/deploy/reference/runtime/) | More requests arrive, or users are in different regions |
| AWS Lambda | [One for each parallel request](https://docs.aws.amazon.com/lambda/latest/dg/lambda-concurrency.html) | Two requests arrive at the same time |
| Cloudflare Workers | [Many](https://developers.cloudflare.com/workers/reference/how-workers-works/) | Always. They are isolates, but the same rules apply |

**Deno has a special case.** `deno serve --parallel` starts
[one worker for each CPU core](https://docs.deno.com/runtime/reference/cli/serve/).
This is still one process, but each worker has its own container and its own
singletons. The rules for several processes then apply too.

Hosting platforms can change their defaults, so make sure that you know the setting
of your platform.

One process by default does not always mean one process. During a deployment, many
platforms start the new version before they stop the old one. Both then run for a
short time.

If you are not sure, write your code for several processes. It then also works with
one.

## Parallel jobs in one process

A scope decides what jobs share. All jobs in one scope use the same scoped services,
and that includes the database transaction. A transaction is a group of database
changes that succeed or fail together. Two jobs in one transaction therefore succeed
or fail together too, although they have nothing to do with each other.

This example imports a file with customers and a file with products at the same time.

:::danger[Wrong]{icon="error"}
Both imports use one scope, so they write in the same transaction.

```typescript
await using scope = container.startScope();

await Promise.all(files.map((file) => scope.get('importer').run(file)));
```
:::

If the product file has an error, its import rolls the transaction back. This also
removes the customers, although their file was correct. The reverse is also bad: if
the customer import finishes first and commits, it saves half of the products.

:::tip[Better]{icon="approve-check-circle"}
Each import has its own scope, and therefore its own transaction.

```typescript
async function importFile(file: string): Promise<void> {
  await using scope = container.startScope();
  await scope.get('importer').run(file);
}

await Promise.all(files.map((file) => importFile(file)));
```
:::

Now each import succeeds or fails alone. The imports still share the singletons, for
example the connection pool. The same rule applies to requests: each request gets
its own scope.

## State in a singleton

All requests use the same singleton. If it reads a value, waits, and then changes
the value, a different request can run between these steps.

:::danger[Wrong]{icon="error"}
Two customers can buy the last item.

```typescript
class Stock {
  private items = 1;

  async sell(charge: () => Promise<void>): Promise<void> {
    if (this.items === 0) throw new Error('Sold out');
    await charge(); // The second customer also passes the check
    this.items -= 1;
  }
}
```
:::

:::tip[Better]{icon="approve-check-circle"}
No `await` stands between the check and the change.

```typescript
class Stock {
  private items = 1;

  async sell(charge: () => Promise<void>): Promise<void> {
    if (this.items === 0) throw new Error('Sold out');
    this.items -= 1;
    try {
      await charge();
    } catch (error) {
      this.items += 1; // The payment failed, so the item is free again
      throw error;
    }
  }
}
```
:::

This works only while your application runs as one process, for example a single
`node server.js` on one server. With two processes, each one has its own `Stock` with
its own number, and each one sells the last item. On AWS Lambda or Cloud Run, this
can happen without any change of your settings.
[One process or several?](#one-process-or-several) lists the defaults, and
[Several processes](#several-processes) shows the solution.

### Async singletons

An `async` factory of a singleton runs once, also when several requests ask for
the service at the same time. All of them receive the same Promise. Read
[Promise values](/kizuna/guides/factories/#promise-values) for details.

## Workers and threads

Each worker has its own memory. Build one container in each worker, and send only
data between the threads. `postMessage()` copies this data.

You can keep the registrations in one module that all threads import:

```typescript
// container.ts
import { ContainerBuilder } from '@shirudo/kizuna';
import { Logger, ReportService } from './services.js';

export const buildContainer = () =>
  new ContainerBuilder()
    .registerSingleton('logger', Logger)
    .registerScoped('reports', ReportService, ['logger'])
    .build();
```

The worker builds its container once and starts one scope for each message:

```typescript
// worker.ts
import { parentPort } from 'node:worker_threads';
import { buildContainer } from './container.js';

const container = buildContainer();

parentPort?.on('message', async (month: string) => {
  await using scope = container.startScope();
  const report = await scope.get('reports').create(month);
  parentPort?.postMessage(report);
});
```

The main thread sends the month and receives the report:

```typescript
// main.ts
import { Worker } from 'node:worker_threads';

const worker = new Worker(new URL('./worker.js', import.meta.url));

worker.on('message', (report) => console.log(report));
worker.on('error', (error) => console.error('The worker stopped', error));
worker.postMessage('2026-01');
```

This example uses the worker threads of Node.js. Bun and Deno also support this
module. In a browser, the same rule applies to Web Workers.

A singleton exists once in each worker, not once in the application. Four workers
with a pool of ten database connections open up to 40 connections.

### Do not send a container or a service

```typescript
// Do not share a container across threads
const sharedContainer = builder.build();
worker.postMessage({ container: sharedContainer }); // ❌ Throws a DataCloneError
```

A scope fails in the same way. A service is also not suitable: if the copy
succeeds, it is a plain object without the methods of the class.

## Several processes

Each process loads your modules and builds its own container. You do not need
special code for this. But each process also has its own singletons:

- **A counter or a stock** in a singleton is wrong, because each process counts only
  its own requests.
- **A cache** works, but each process fills its own. After a change, one process can
  still have the old value.
- **A connection pool** exists once in each process. Three processes with ten
  connections each open up to 30 connections.

Keep a value that all processes must agree on outside of them, usually in the
database. The database can also do the check and the change in one step:

```sql
UPDATE stock SET items = items - 1 WHERE id = 42 AND items > 0;
```

If this statement changes one row, the customer gets the item. If it changes no row,
the item is sold out. Two processes cannot both get the last item.

## Shutdown

Dispose a container only after its work is complete:

- **In a server**, wait for the running requests.
  [Shut down a server](/kizuna/guides/scopes/#shut-down-a-server) shows the code.
- **In a worker**, send a message that tells the worker to stop. The worker
  finishes its jobs, disposes its container, and then ends. `worker.terminate()`
  stops the thread at once and runs no cleanup.

## Do and don't

| Do | Don't |
| --- | --- |
| Start one [scope](#parallel-jobs-in-one-process) for each request, job, or message. | Share one scope between parallel jobs. |
| Check and change the [state of a singleton](#state-in-a-singleton) without an `await` between them. | Expect that Kizuna puts parallel calls in order. |
| Build one container in each [worker](#workers-and-threads). | Send a container, a scope, or a service to a worker. |
| Keep data that all processes need in a database. | Expect that a singleton exists once for all [processes](#several-processes). |
