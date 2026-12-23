---
title: Validation
description: What TypeScript checks, what build() checks, and what Kizuna checks during resolution.
---

Kizuna checks a dependency graph at three points: TypeScript checks it while you
write the code, `build()` checks it before the first resolution, and the
container checks a few rules during each resolution.

## Compile time

```typescript
const container = new ContainerBuilder()
  .registerSingleton('Logger', Logger)
  .registerSingleton('UserService', UserService, 'Logger')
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
  .registerScoped('emailService', EmailService, 'logger', 'mailer');

// TypeScript error: 'mailer' does not provide the Logger parameter.
builder.registerScoped('brokenEmailService', EmailService, 'mailer', 'logger');
```

This check applies to `registerSingleton`, `registerScoped`,
`registerTransient`, and the constructor-based `add*` methods.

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
  .registerSingleton('Service', SomeService, 'MissingDependency');

const issues = builder.validate();
// [{
//   code: 'MISSING_DEPENDENCY',
//   serviceKey: 'Service',
//   dependencyKey: 'MissingDependency',
//   path: ['Service', 'MissingDependency'],
//   pathSegments: [{ key: 'Service' }, { key: 'MissingDependency' }],
//   message: "Service 'Service' depends on unregistered service 'MissingDependency'"
// }]

builder.build(); // Throws ContainerValidationError.
```

`ValidationIssue` is a discriminated union. The `code` property selects the
fields for one error type. Dependency errors have a required `dependencyKey`.
Kizuna derives `path` from `pathSegments`.

### Deferred validation

Use `build({ validation: 'deferred' })` only for a dynamic graph. This option
disables build-time graph validation. Actual lookup failures then occur during
resolution.

## Rules during resolution

Three rules also hold during resolution, in both validation modes and for
lookups that a factory does not declare:

- A singleton cannot resolve a scoped service. The resolution throws a
  `CaptiveDependencyError`.
- By default, the root container cannot resolve a scoped service, also not
  through a transient service or `getAll()`. The resolution throws a
  `ScopeRequiredError`. Resolve the service from a scope.
- A service cannot resolve itself again while Kizuna creates it. The resolution
  throws a `CircularDependencyError`. For a singleton, this is also true through
  another container of the same root, and the factory does not run a second
  time. Kizuna does not detect this through another container for a scoped or
  transient service. A factory that opens a new scope and resolves its own
  scoped service there runs again in each scope until the call stack overflows.

### Cycles after an `await`

Kizuna throws a `CircularDependencyError` only while it creates a value. An
`async` factory has already returned its Promise when it reaches its first
`await`. A lookup after that `await` is outside the creation, so Kizuna does
not detect a cycle through such lookups. Each factory then waits for the
Promise of the other. Both Promises stay pending forever, and a
`disposeAsync()` call without a signal also waits forever:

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

Declare each dependency key, preferably in the key-array form. Validation
checks declared keys at `build()` and reports a cycle among them as
`CIRCULAR_DEPENDENCY`. In TypeScript, a declared key must already be
registered, so declared keys cannot form a cycle. At shutdown, pass a signal to
`disposeAsync()`, as
[When `disposeAsync()` never settles](/kizuna/guides/disposal/#when-disposeasync-never-settles) shows.
The disposal then ends, and the `DisposalError` names the services that never
settled.
