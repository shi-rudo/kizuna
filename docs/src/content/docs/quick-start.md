---
title: Quick Start
description: Install Kizuna, register services, and resolve them from a scope.
---

## Install

```bash
npm install @shirudo/kizuna
```

:::note
Version 1.0 is not released yet. Until then, install the release candidate with
`npm install @shirudo/kizuna@rc`.
:::

TypeScript projects must use TypeScript 5.2 or newer. A CommonJS project with
`module: "nodenext"` needs TypeScript 5.8 or newer.

If your project does not set `skipLibCheck`, `lib` in `tsconfig.json` must
include `esnext`, or `es2022` and `esnext.disposable`.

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
  .registerSingleton('db', DatabaseService, 'logger')       // Typed dependency key
  .registerScoped('userService', UserService, 'db', 'logger')
  .build();

// Resolve a scoped service from a scope, for example one scope per request
const scope = container.startScope();
const userService = scope.get('userService'); // Type: UserService
const user = userService.getUser('123');
scope.dispose();
```

The names after the class are dependency keys. The first key provides the first
constructor parameter, the second key provides the second one.

A scoped service has one value for each scope. The root container that
`build()` returns rejects it with a `ScopeRequiredError`. Read
[Working with Scopes](https://github.com/shi-rudo/kizuna#-working-with-scopes)
for details.

## Before production

Pass a diagnostics listener to `build()`. Without a listener, Kizuna drops a
cleanup failure that no caller waits for: you get no event, no log, and no
rejection. Read [Diagnostics](https://github.com/shi-rudo/kizuna#diagnostics)
for details.
