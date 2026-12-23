---
title: Concurrency
description: Rules for parallel requests, background jobs, worker threads, and several processes.
---

JavaScript runs one task at a time in each thread. But at each `await`, a
different request or job can continue. Kizuna has no locks and does not put this
work in order. Your application owns these rules.

| Situation | Rule |
| --- | --- |
| Parallel requests or jobs in one process | One container, and one scope for each request or job |
| Web Workers and worker threads | One container for each worker |
| Several processes, for example a cluster | One container for each process |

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

## Parallel jobs in one process

Start one scope for each job. The jobs then share the singletons, but each job
has its own scoped services, for example its own transaction:

```typescript
async function importFile(file: string): Promise<void> {
  await using scope = container.startScope();
  await scope.get('importer').run(file);
}

await Promise.all(files.map((file) => importFile(file)));
```

If the jobs share one scope, they also share the transaction. When one job rolls
back, it then removes the changes of the other jobs.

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

This works only in one process. If your application has several processes, keep
such a value in the database, and change it in a transaction.

### Async singletons

An `async` factory of a singleton runs once, also when several requests ask for
the service at the same time. All of them receive the same Promise. Read
[Promise values](/kizuna/guides/factories/#promise-values) for details.

## Workers and threads

Each worker has its own memory. Build one container in each worker, and send only
data between the threads.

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

This example uses worker threads of Node.js. In a browser, the same rule applies
to Web Workers.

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

With the `cluster` module or a process manager, each process loads your modules
and builds its own container. You do not need special code for this.

As with workers, each process has its own singletons. A cache in a singleton is
different in each process. Keep data that all processes need in a database or in a
shared cache.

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
