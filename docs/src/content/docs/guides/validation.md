---
title: Validation
description: What TypeScript checks, what build() checks, and what Kizuna checks during resolution.
---

The dependency graph is the list of all services and the services that each of them
needs. Kizuna looks for three errors in it:

- **A missing dependency:** a service needs a key that nobody registered.
- **A cycle:** two or more services need each other, so none of them can be first.
- **A captive dependency:** a singleton holds a scoped service. The singleton then
  uses the data of one request for all later requests.

Kizuna checks the graph at three points: TypeScript checks it while you
write the code, `build()` checks it before the first resolution, and the
container checks a few rules during each resolution.

## Compile time

```typescript
const container = new ContainerBuilder()
  .registerSingleton('Logger', Logger)
  .registerSingleton('UserService', UserService, ['Logger'])
  .build();

// ❌ TypeScript Error: 'NonExistent' doesn't exist in registry
const invalid = container.get('NonExistent');

// Autocompletion suggests only registered services
const service = container.get(''); // IDE suggests: 'Logger', 'UserService'
```

### Constructor dependencies

TypeScript checks the dependency count, type, and position for concrete constructor registrations:

```typescript
class Logger {}
class MailService {}

class EmailService {
  constructor(private logger: Logger, private mailer: MailService) {}
}

const builder = new ContainerBuilder()
  .registerSingleton('logger', Logger)
  .registerSingleton('mailer', MailService)
  .registerScoped('emailService', EmailService, ['logger', 'mailer']);

// TypeScript error: 'mailer' does not provide the Logger parameter.
builder.registerScoped('brokenEmailService', EmailService, ['mailer', 'logger']);
```

This check applies to `registerSingleton`, `registerScoped`,
`registerTransient`, and the constructor-based `add*` methods.

TypeScript compares the members of two types, not their names. If two services have
the same members, TypeScript accepts both keys at both positions, also in the wrong
order. A class with a `private` member does not have this problem, because no unrelated
class fits its type.

Runtime validation uses only the declared dependency keys. Kizuna does not
read constructor source code or parameter names. This behavior is the same in
Node.js, browsers, and edge runtimes.

## Build time

`validate()` returns immutable issues with stable codes and dependency paths.
`build()` uses the same validation and rejects an invalid graph by default.

TypeScript rejects most invalid registrations during compilation. Runtime
validation also protects JavaScript and code that uses unsafe casts.
A dependency key must be a non-empty string. Registration methods reject all
other values.

```javascript
const builder = new ContainerBuilder()
  .registerSingleton('Service', SomeService, ['MissingDependency']);

const issues = builder.validate();
// [{
//   code: 'MISSING_DEPENDENCY',
//   serviceKey: 'Service',
//   dependencyKey: 'MissingDependency',
//   path: ['Service', 'MissingDependency'],
//   pathSegments: [{ serviceKey: 'Service' }, { serviceKey: 'MissingDependency' }],
//   message: "Service 'Service' depends on unregistered service 'MissingDependency'"
// }]

builder.build(); // Throws ContainerValidationError.
```

Each `ValidationIssue` has a `code`. If you compare the `code`, TypeScript knows
which other fields the issue has. Dependency errors have a required `dependencyKey`.
Kizuna derives `path` from `pathSegments`.

### Deferred validation

Use `build({ validation: 'deferred' })` only if `build()` cannot know the graph, for
example when a plugin decides at runtime which keys it needs. This option disables
the validation at build time. Actual lookup failures then occur during
resolution.

## Rules during resolution

Three rules also hold during resolution, in both validation modes and for
lookups that a factory does not declare:

- A singleton cannot resolve a scoped service. The resolution throws a
  `CaptiveDependencyError`. This rule covers lookups through a Kizuna container. If
  a singleton keeps a scoped value from a variable or a method parameter, Kizuna
  does not see it.
- By default, the root container cannot resolve a scoped service, also not
  through a transient service or `getAll()`. The resolution throws a
  `ScopeRequiredError`. Resolve the service from a scope.
- A service cannot resolve itself again while Kizuna creates it. The resolution
  throws a `CircularDependencyError`. For a singleton, this is also true through
  another container of the same root, and the factory does not run a second
  time. Kizuna does not detect this through another container for a scoped or
  transient service. A factory that opens a new scope and resolves its own
  scoped service there runs again in each scope until the call stack overflows.

### Very deep dependency chains

`build()` accepts a chain of any length. The first `get()` creates a chain in one
nested call for each service, so the call stack limits its length. On Node.js, this
is about 250 services that each depend on the next one, and about 2,300 on Bun. A
longer chain ends in a `ServiceResolutionError` with a `RangeError` as its cause.
Resolve a service in the middle of the chain first: a cached service ends the nesting.

### Cycles after an `await`

Kizuna throws a `CircularDependencyError` only while it creates a value. An
`async` factory returns its Promise when it reaches its first `await`. A lookup
after that `await` is outside the creation, so Kizuna does not detect a cycle
through such lookups. Each factory then waits for the Promise of the other. Both
Promises stay pending forever, and a `disposeAsync()` call without a signal also
waits forever:

```javascript
// Not detected: each lookup runs after an await.
.registerSingletonFactory('a', async (container) => {
  await loadSettings();
  return new A(await container.get('b'));
})
.registerSingletonFactory('b', async (container) => {
  await loadSettings();
  return new B(await container.get('a'));
})
```

Declare each dependency key, preferably in the key-array form. Validation checks
declared keys at `build()` and reports a cycle among them as
`CIRCULAR_DEPENDENCY`. In TypeScript, you must register a key before you declare
it. Declared keys can therefore form a cycle only through a key of `add*()`
methods: a later entry can depend on a service that already depends on the key.

At shutdown, pass a signal to `disposeAsync()`, as [When `disposeAsync()` never
settles](/kizuna/guides/disposal/#when-disposeasync-never-settles) shows. The
disposal then ends, and the `DisposalError` names the services that never
settled.
