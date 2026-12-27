---
name: kizuna
description: >
  Use @shirudo/kizuna to wire up services with type-safe dependency injection.
  Covers ContainerBuilder, registerSingleton, registerSingletonInterface,
  registerSingletonFactory, registerScoped, registerTransient, addSingleton,
  addScoped, addTransient, addSingletonFactory, addScopedFactory,
  addTransientFactory, borrowSingletonFrom, declareScopeValue(), include(), build(), validate(), get(), getAll(), startScope(), runInScope(),
  dispose(), disposeAsync(), Symbol.dispose, Symbol.asyncDispose,
  getRegisteredKeys(), ServiceContainer, build({ diagnostics }),
  DiagnosticEvent, ContainerValidationError, CircularDependencyError,
  ScopeRequiredError.
  Activate when registering services, choosing lifecycles, managing request
  scopes, registering multiple implementations under one key, debugging
  validation errors, logging container events, testing with mock containers, deploying to edge
  runtimes (Cloudflare Workers, Vercel Edge), or integrating with web
  frameworks.
type: core
library: kizuna
library_version: "1.0.0"
sources:
  - "shi-rudo/kizuna:src/api/container-builder.ts"
  - "shi-rudo/kizuna:src/api/base-container-builder.ts"
  - "shi-rudo/kizuna:src/api/container.ts"
  - "shi-rudo/kizuna:src/api/contracts/interfaces.ts"
  - "shi-rudo/kizuna:src/api/contracts/types.ts"
  - "shi-rudo/kizuna:src/core/scopes/singleton.ts"
  - "shi-rudo/kizuna:src/core/scopes/scoped.ts"
  - "shi-rudo/kizuna:src/core/scopes/transient.ts"
  - "shi-rudo/kizuna:src/core/scopes/borrowed-singleton.ts"
  - "shi-rudo/kizuna:src/core/services/service-wrapper.ts"
  - "shi-rudo/kizuna:src/core/services/async-dispose.ts"
  - "shi-rudo/kizuna:docs/src/content/docs/guides/service-registration.md"
  - "shi-rudo/kizuna:docs/src/content/docs/guides/factories.md"
  - "shi-rudo/kizuna:docs/src/content/docs/guides/scopes.md"
  - "shi-rudo/kizuna:docs/src/content/docs/guides/disposal.md"
  - "shi-rudo/kizuna:docs/src/content/docs/guides/validation.md"
  - "shi-rudo/kizuna:docs/src/content/docs/reference/api.md"
---

# Kizuna — Dependency Injection

Kizuna is a zero-dependency, type-safe DI container for TypeScript 5.2 or newer.
Services are plain classes, without decorators or base classes. The
`ContainerBuilder` infers the type of every key through the builder chain.

## Core workflow

1. Register each service with a string key, a lifecycle, and the keys of its
   dependencies.
2. Call `build()`. It validates the dependency graph and throws
   `ContainerValidationError` for missing, circular, and captive dependencies.
3. Resolve with `get()`, or with `getAll()` for a multi-registration key.
4. Start a scope for each request or unit of work. If one function does all the
   work, use `await container.runInScope((scope) => ...)`. Otherwise dispose the
   scope with `await scope.disposeAsync()` in `finally`, after the work has finished.
   To pass the request or user, declare a key with `declareScopeValue(token)` and
   start the scope with `startScope({ values: { key: value } })`.
   Resolve scoped services only from a scope. The root container throws a
   `ScopeRequiredError` for them.
5. At shutdown, stop accepting requests and wait for the running requests and
   their scope disposals. Dispose borrowers next, then the root container.
   Once the root starts its disposal, a scope cannot resolve services anymore,
   also services that it resolved before. It can still dispose them.

```typescript
import { ContainerBuilder } from '@shirudo/kizuna';

class Logger {
  log(message: string) { console.log(message); }
}

class UserRepository {
  constructor(private logger: Logger) {}
  findById(id: string) { this.logger.log(`Finding user ${id}`); }
}

const container = new ContainerBuilder()
  .registerSingleton('logger', Logger)
  .registerScoped('userRepository', UserRepository, ['logger'])
  .build(); // Validates the dependency graph.

const scope = container.startScope();
try {
  scope.get('userRepository').findById('42'); // Type: UserRepository
} finally {
  await scope.disposeAsync();
}

await container.disposeAsync(); // At application shutdown.
```

## Choose a registration

| Need | Registration |
| --- | --- |
| A class with constructor dependencies | `registerSingleton(key, Class, [dependencyKeys])`, also `registerScoped` and `registerTransient` |
| Resolve an abstraction | `interfaceToken<T>()('key')` with `registerSingletonInterface(token, Class, [dependencyKeys])`, also the scoped and transient variants |
| Runtime logic, configuration, or primitives | `registerSingletonFactory(key, [dependencyKeys], (...values) => value)`, also the scoped and transient variants |
| Several implementations under one key | `addSingleton()`, `addScoped()`, `addTransient()`, or an `add*Factory()` method, resolved with `getAll(key)` |
| A singleton that another root container owns | `borrowSingletonFrom(source, key)` |
| The registrations of one part of the application in a function | `include(module)` with a module typed `(builder: ContainerBuilder<{ ...keys it needs }>) => ...` |

| Lifetime | Values |
| --- | --- |
| Singleton | One per root container, shared by all scopes |
| Scoped | One per scope that resolves it. The root container rejects it by default. |
| Transient | A new value on each resolution. Kizuna does not track it, so the caller cleans it up. |

Kizuna cleans up only the values that it owns. The
[ownership table](references/lifecycle-guide.md#ownership) names the owner of
each value, including a borrowed singleton.

## Rules

- Pass a string key as the first argument of every registration method. No
  overload accepts only a class.
- Put the dependency keys of a class in one array after the class, in the order
  of the constructor parameters: `registerScoped('userService', UserService,
  ['db', 'logger'])`. Separate key arguments do not compile.
- Do not add decorators. `@Injectable` and `@Inject` do not exist.
- Prefer constructor registration. Use a factory only when construction needs
  runtime logic. Put its dependency keys in an array before the factory, so
  the factory receives the values. A factory that receives the container must
  list every key that it looks up after the factory. Kizuna does not inspect
  the factory body.
- Use an interface registration only to widen the resolved type to an
  abstraction.
- Use one pattern per key: `register*()` or `add*()`. `get()` resolves only
  `register*()` keys and interface tokens. `getAll()` resolves only `add*()`
  keys.
- Do not let a singleton depend on a scoped service. `build()` rejects this
  captive dependency.
- Resolve a scoped service from a scope, also in a background job, a test, or
  a script. The root container throws a `ScopeRequiredError` for a scoped key,
  for a transient service that needs a scoped service, and for a `getAll()` key
  with a scoped registration. `build({ rootScopedServices: 'allow' })` lets the
  root keep one value that every caller of the root shares until shutdown. Use
  it only when one value for the whole application is correct.
- Keep the default validation. Use `build({ validation: 'deferred' })` only for
  a graph that must stay dynamic.
- Scopes are read-only. Use a scoped factory for a value per request, for
  example `registerScopedFactory('requestId', () => crypto.randomUUID())`. For a
  value that the caller has, such as the request or the user, use
  `declareScopeValue()` and `startScope({ values })`.
- Share a singleton between containers with `borrowSingletonFrom()`. Do not
  register it again through a factory, because the second container then runs
  its cleanup too. Kizuna does not enforce domain boundaries.
- A singleton or scoped factory that returns an object created outside the
  container, such as a module-level pool or the root container, owns its
  cleanup. `registerScopedFactory('db', () => pool)` closes the shared pool
  when the first scope ends. Register the object once as a singleton and
  depend on its key. Or wrap it in an object without cleanup hooks, but then
  no singleton or scoped factory may return the bare object: a factory such as
  `(holder) => holder.pool` owns it again.
- Registration methods return the same builder, not a copy. Do not create two
  variants from one base builder: they share all registrations, and after a
  successful `build()` the second `build()` throws a
  `BuilderAlreadyBuiltError`. Write a function that creates the base builder
  for each variant.
- A consumer that receives the Promise of an `async` dependency keeps that
  Promise, also a rejected one, while the dependency recovers on retry. Make
  the consumer an `async` factory that awaits the dependency, so a failed
  creation is retried as a whole. Await several dependencies with
  `Promise.all()`, or a later rejection can be unhandled.
- In an `async` factory, Kizuna does not detect a cycle through lookups after
  an `await`: both Promises stay pending forever. Declare the dependency keys,
  preferably in the key-array form, so `build()` checks them. Give
  `disposeAsync()` a signal at shutdown.
- Use `disposeAsync()` for shutdown. Use `dispose()` only when every owned
  value has synchronous cleanup.
- Dispose a request scope only when nothing can still use it: in `finally`,
  after the handler has finished. Never dispose it from a response event or a
  response hook. Such an event does not fire for an aborted request, or it
  fires while the handler still runs.
- A streaming response outlives its handler. Create and dispose its scope
  inside the stream, and make sure that the stream stops when the client
  leaves. In Node.js, send a generator with `pipeline()`, not with `.pipe()`:
  `.pipe()` does not stop it, so its `finally` block never runs. Abort a signal
  on the `close` event of the response, and pass it to each wait inside the
  generator: `pipeline()` stops a generator only at a `yield`. For web
  streams, use the `scopedStream()` helper in
  [scoping-and-middleware.md](references/scoping-and-middleware.md#streaming-responses).
  Or read all data before the handler returns.
- At shutdown, wait for the running requests and their scope disposals before
  you dispose the root. Use a `setTimeout()` deadline and an
  `AbortController`, not `AbortSignal.timeout()`: its timer does not keep the
  process alive, so a stuck cleanup can end the process before the deadline
  without an error.
- Branch on an error class or its `code`, never on the message text.
- Kizuna never writes to the console. Pass
  `build({ diagnostics: { listener } })` in production. Without a listener,
  Kizuna drops a cleanup failure that no caller waits for, for example an
  async cleanup that sync `dispose()` started: no event, no log, and no
  rejection.
- Do not import internal types such as `Factory`. Let TypeScript infer them
  from the registration method.
- `registerInterface()`, `registerFactory()`, `registerInstance()`, and
  `scope.reset()` do not exist.

[common-mistakes.md](references/common-mistakes.md) shows the wrong and the
correct code for each rule.

## Find the details

| Task | Reference |
| --- | --- |
| Register with a constructor, an interface token, a factory, or `add*()`; borrow a singleton; inspect a builder | [registration-patterns.md](references/registration-patterns.md) |
| Choose a lifetime; avoid captive dependencies; cleanup ownership, hooks, order, and Promise values | [lifecycle-guide.md](references/lifecycle-guide.md) |
| Read validation issues and runtime error classes | [validation-errors.md](references/validation-errors.md) |
| Scope requests in Express, Hono, Fastify, or NestJS | [scoping-and-middleware.md](references/scoping-and-middleware.md) |
| Scope requests in Next.js | [nextjs.md](references/nextjs.md) |
| Scope loaders and actions in TanStack Start | [tanstack-start.md](references/tanstack-start.md) |
| Deploy to Cloudflare Workers or Vercel Edge | [edge-runtimes.md](references/edge-runtimes.md) |
| Test with stub registrations, scopes, and disposal | [testing.md](references/testing.md) |
| Migrate from manual wiring, tsyringe, inversify, or NestJS | [migration.md](references/migration.md) |
| Log Kizuna events, find unreported cleanup failures or undisposed scopes | [diagnostics.md](references/diagnostics.md) |
| Check generated code against known mistakes | [common-mistakes.md](references/common-mistakes.md) |
