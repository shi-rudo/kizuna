<h1><img src="https://raw.githubusercontent.com/shi-rudo/kizuna/main/docs/src/assets/logo-on-blue.svg" alt="Kizuna" width="269" height="80"></h1>

Kizuna is a dependency injection container for TypeScript and JavaScript. It creates
your services in the correct order, gives each one its dependencies, and cleans up the
resources that it owns.

**[Documentation](https://shi-rudo.github.io/kizuna/)** · [Quick Start](https://shi-rudo.github.io/kizuna/quick-start/) · [API reference](https://shi-rudo.github.io/kizuna/reference/api/)

- **Typed keys:** TypeScript knows the service behind each key, and checks the number,
  the type, and the position of the dependencies.
- **Checked graph:** `build()` rejects missing, circular, and captive dependencies.
- **Three lifetimes:** singleton, scoped, and transient.
- **Ordered cleanup:** a service is cleaned up before its dependencies, also
  asynchronously.
- **Plain classes:** no decorators and no base classes.
- **No runtime dependencies.**

## Install

```bash
npm install @shirudo/kizuna
```

The [Quick Start](https://shi-rudo.github.io/kizuna/quick-start/#install) shows the commands for pnpm, Yarn, Bun, and
Deno.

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

A scoped service has one value for each scope. The root container that `build()` returns
rejects it with a `ScopeRequiredError`.

In production, pass a [diagnostics listener](https://shi-rudo.github.io/kizuna/quick-start/#before-production) to
`build()`. Without a listener, Kizuna drops a cleanup failure that no caller waits for.

## Requirements

**TypeScript 5.2 or newer**, with `strict` mode and `esnext.disposable` or `esnext` in the
`lib` option. The Quick Start shows a complete
[`tsconfig.json`](https://shi-rudo.github.io/kizuna/quick-start/#configure-typescript). The package has ES module and
CommonJS builds.

**Runtimes that CI tests:**

- Node.js `22.12.x`, `24.x`, and `26.x`
- Bun `1.5.0`
- Deno `2.9.8`
- workerd, the runtime of Cloudflare Workers

[Runtimes](https://shi-rudo.github.io/kizuna/guides/runtimes/) describes the patterns for serverless and edge platforms,
and names the environments that CI does not test.

Each pull request runs these
[checks](https://github.com/shi-rudo/kizuna/blob/main/tests/README.md). They do not
certify an application for production use.
[How Kizuna is tested](https://shi-rudo.github.io/kizuna/reference/how-kizuna-is-tested/)
describes the tests and their limits.

## Documentation

- [Service registration](https://shi-rudo.github.io/kizuna/guides/service-registration/),
  [Service lifetimes](https://shi-rudo.github.io/kizuna/guides/service-lifetimes/), and
  [Factories](https://shi-rudo.github.io/kizuna/guides/factories/)
- [Scopes](https://shi-rudo.github.io/kizuna/guides/scopes/): requests, jobs, transactions, and the shutdown of a server
- [Disposal](https://shi-rudo.github.io/kizuna/guides/disposal/): cleanup hooks, cleanup order, and time limits
- [Validation](https://shi-rudo.github.io/kizuna/guides/validation/) and [Testing](https://shi-rudo.github.io/kizuna/guides/testing/)
- [Modules and containers](https://shi-rudo.github.io/kizuna/guides/modules-and-containers/): split a large application
- [Concurrency](https://shi-rudo.github.io/kizuna/guides/concurrency/): parallel requests, workers, and processes
- [Why dependency injection?](https://shi-rudo.github.io/kizuna/concepts/why-dependency-injection/): what it solves, and
  when you do not need it
- [Errors](https://shi-rudo.github.io/kizuna/reference/errors/), [Diagnostics](https://shi-rudo.github.io/kizuna/reference/diagnostics/), and
  [Compatibility](https://shi-rudo.github.io/kizuna/reference/compatibility/)

The [`examples/`](./examples) directory contains complete programs.

## Contributing

Contributions are welcome. Add a changeset when a change affects package users. See the
[release process](./docs/releases.md) for version and changelog rules.

## License

MIT, see [LICENSE](./LICENSE).

## Credits

This project was inspired by the foundational work of Remi Henache on the
[injected-ts](https://github.com/remihenache/injected-ts) library.
