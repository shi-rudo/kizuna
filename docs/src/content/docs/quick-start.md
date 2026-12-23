---
title: Quick Start
description: Install Kizuna, register services, and resolve them from a scope.
---

## Install

```bash
npm install @shirudo/kizuna
```

## Configure TypeScript

TypeScript projects must use TypeScript 5.2 or newer and must enable `strict`
mode. This example fits a project with a bundler. Without a bundler, set `module`
to `nodenext` instead and omit `moduleResolution`.

```json
{
  "compilerOptions": {
    "target": "es2022",
    "lib": ["es2022", "esnext.disposable", "dom"],
    "module": "esnext",
    "moduleResolution": "bundler",
    "strict": true
  }
}
```

A CommonJS project with `module: "nodenext"` needs TypeScript 5.8 or newer.

The types of Kizuna use `Symbol.dispose` and `Symbol.asyncDispose`. The `lib`
option must therefore include `esnext.disposable` or `esnext`.

## Example

```typescript
import { ContainerBuilder } from '@shirudo/kizuna';

// Define your services
class Logger {
  log(message: string) { console.log(`[LOG] ${message}`); }
}

class DatabaseService {
  constructor(private logger: Logger) {}
  connect() { this.logger.log('Connected to database'); }
}

class UserService {
  constructor(private db: DatabaseService, private logger: Logger) {}
  getUser(id: string) {
    this.db.connect();
    this.logger.log(`Getting user ${id}`);
    return { id, name: 'John Doe' };
  }
}

// Register services with inferred registry types
const container = new ContainerBuilder()
  .registerSingleton('logger', Logger)                      // Type: Logger ✨
  .registerSingleton('db', DatabaseService, ['logger'])     // Typed dependency key
  .registerScoped('userService', UserService, ['db', 'logger'])
  .build();

// Resolve a scoped service from a scope, for example one scope per request
const scope = container.startScope();
const userService = scope.get('userService'); // Type: UserService
const user = userService.getUser('123');
scope.dispose();
```

The array after the class contains the dependency keys. The first key provides
the first constructor parameter, the second key provides the second one.

A scope stands for one unit of work, for example one request. A scoped service has
one value for each scope. The root container is the container that `build()`
returns. It rejects a scoped service with a `ScopeRequiredError`. Read
[Scopes](/kizuna/guides/scopes/) for details.

## Before production

Pass a diagnostics listener to `build()`. It is a function that receives events, for
example about a failed cleanup. Also dispose the container at shutdown, so that
Kizuna closes your resources:

```typescript
const container = new ContainerBuilder()
  .registerSingleton('logger', Logger)
  .registerSingleton('db', DatabaseService, ['logger'])
  .registerScoped('userService', UserService, ['db', 'logger'])
  .build({
    diagnostics: {
      // The level is 'error', 'warn', or 'debug'.
      listener: (event) => console[event.level](event.message, event),
    },
  });

process.once('SIGTERM', async () => {
  // In a server, first wait for the running requests.
  try {
    await container.disposeAsync();
  } catch (error) {
    console.error('Shutdown failed', error);
    process.exitCode = 1;
  }
});
```

Without a listener, Kizuna drops a cleanup failure that no caller waits for: you
get no event, no log, and no rejection. By default, the listener receives errors
and warnings. Read [Diagnostics](/kizuna/reference/diagnostics/) for all events.

A server must stop accepting requests and wait for the running ones before it
disposes the container. [Shut down a server](/kizuna/guides/scopes/#shut-down-a-server)
shows the complete code.

## Next steps

- [Service registration](/kizuna/guides/service-registration/): classes and
  interfaces.
- [Service lifetimes](/kizuna/guides/service-lifetimes/): singleton, scoped, or
  transient.
- [Factories](/kizuna/guides/factories/): services that a function creates, also
  asynchronously.
- [Scopes](/kizuna/guides/scopes/): own services for each request or job.
- [Disposal](/kizuna/guides/disposal/): cleanup hooks and cleanup order.
- [Testing](/kizuna/guides/testing/): typed test doubles.
- [Examples](https://github.com/shi-rudo/kizuna/tree/main/examples): complete
  programs in the repository.
- [Why dependency injection?](/kizuna/concepts/why-dependency-injection/): what
  it solves, and when you do not need it.
