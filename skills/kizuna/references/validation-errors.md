# Validation Errors

## Default build behavior

`build()` validates the declared dependency graph. It rejects these errors:

- A dependency key has no registration.
- A dependency cycle exists.
- A singleton reaches a scoped registration.
- A registration is already disposed.

The build throws one `ContainerValidationError`. Its `issues` property contains
all validation errors.

```typescript
import {
  ContainerBuilder,
  ContainerValidationError,
} from '@shirudo/kizuna';

const builder = new ContainerBuilder()
  .registerSingleton('userService', UserService, ['database' as never]);

try {
  builder.build();
} catch (error) {
  if (error instanceof ContainerValidationError) {
    console.error(error.issues);
  }
}
```

TypeScript rejects the missing key in normal TypeScript code. Runtime
validation protects JavaScript and code that uses unsafe casts.

A dependency key must be a non-empty string. Registration methods reject all
other values. They throw a `TypeError` before they add the registration.

## The validate() result

`validate()` returns the same immutable issues without building a container.
`ValidationIssue` is a discriminated union. The `code` property selects one
error type. Dependency errors have a required `dependencyKey`.
All variants have `message`, `serviceKey`, `path`, and `pathSegments` fields.
A multi-registration issue can also have registration indexes.

```typescript
if (issue.code === 'MISSING_DEPENDENCY') {
  const dependencyKey: string = issue.dependencyKey;
}

interface ValidationPathSegment {
  readonly serviceKey: string;
  readonly registrationIndex?: number;
}
```

The public codes are:

- `DISPOSED_REGISTRATION`
- `MISSING_DEPENDENCY`
- `CAPTIVE_DEPENDENCY`
- `CIRCULAR_DEPENDENCY`

No issue reports an invalid key: the builder throws an `InvalidServiceKeyError`
when a registration or dependency key is empty, blank, or not a string.

Each `pathSegments` entry identifies one key in the path. A registered
multi-service entry contains its zero-based `registrationIndex`. A dependency
can also have a `dependencyRegistrationIndex`. Kizuna derives `path` from the
structured segments.

## Missing dependency

```text
Service 'userService' depends on unregistered service 'database'
```

Register `database` before `userService`. Then pass `database` as a declared
dependency key.

## Circular dependency

```text
Circular dependency detected: userService -> orderService -> userService
```

Move the shared logic to a third service. Then make both services depend on the
new service.

Do not hide the cycle with an undeclared factory lookup. The runtime resolver
rejects a dynamic cycle only when its lookups run while Kizuna creates the
value, before the first `await` of an `async` factory. A cycle through lookups
after an `await` stays undetected, and both Promises stay pending forever. See
[common-mistakes.md](common-mistakes.md#high-creating-a-cycle-through-lookups-after-an-await).

## Captive dependency

```text
Service 'userService' is a singleton but depends on scoped service 'requestContext'
```

Change `userService` to scoped, or remove its dependency on request state. A
singleton must not store a scoped value.

## Scope required

`build()` does not report this error. It occurs during resolution:

```text
The root container cannot resolve 'transaction', which has a scoped registration. Resolve it from a scope: reportJob -> transaction
```

By default, the root container rejects a scoped service. It throws a
`ScopeRequiredError` for `root.get()` of a scoped key, for a transient service
that the root resolves and that needs a scoped service, and for `root.getAll()`
of a key with a scoped registration. The `path` property ends with the scoped
key, or with the multi-registration key. The root caches no scoped value.

Start a scope and resolve the service from it:

```typescript
const scope = container.startScope();
try {
  scope.get('reportJob').run();
} finally {
  await scope.disposeAsync();
}
```

`build({ rootScopedServices: 'allow' })` turns the rule off. The root then
keeps one value of each scoped service until the root is disposed, and every
caller of the root shares it.

## Factory dependency metadata

Declare fixed container lookups after the factory:

```typescript
const builder = new ContainerBuilder()
  .registerSingleton('database', DatabaseConnection)
  .registerSingletonFactory(
    'userService',
    (container) => new UserService(container.get('database')),
    'database',
  );
```

The final key adds an edge for validation and cleanup order. Kizuna does not
inspect the factory body.

An undeclared container lookup stays invisible to static graph validation. The
runtime resolver still reports lookup failures. It reports a dynamic cycle only
when the lookups run while Kizuna creates the value, not after an `await`. See
[common-mistakes.md](common-mistakes.md#high-creating-a-cycle-through-lookups-after-an-await).

## Deferred validation

Use deferred validation only for a graph that must remain dynamic:

```typescript
const container = builder.build({ validation: 'deferred' });
```

This option disables build-time graph validation. Actual lookup failures occur
during resolution. Unused dependency metadata does not trigger a lookup.

## Runtime errors

Each error that the public API can throw has an exported class with a literal
`code`. Branch on `instanceof` or `code`, never on the message text.

| Class | `code` | Fields |
| --- | --- | --- |
| `ServiceNotRegisteredError` | `SERVICE_NOT_REGISTERED` | `serviceKey` |
| `RegistrationKindError` | `REGISTRATION_KIND_MISMATCH` | `serviceKey`, `registrationKind` |
| `ServiceResolutionError` | `SERVICE_RESOLUTION_FAILED` | `serviceKey`, `cause` |
| `CircularDependencyError` | `CIRCULAR_DEPENDENCY` | `path` |
| `CaptiveDependencyError` | `CAPTIVE_DEPENDENCY` | `path` |
| `ScopeRequiredError` | `SCOPE_REQUIRED` | `path` |
| `ContainerDisposedError` | `CONTAINER_DISPOSED` | — |
| `DisposalError` | `DISPOSAL_FAILED` | `errors`, `failures` |
| `DisposalInProgressError` | `DISPOSAL_IN_PROGRESS` | — |
| `ContainerValidationError` | `CONTAINER_VALIDATION_FAILED` | `issues` |
| `RegistrationConflictError` | `REGISTRATION_CONFLICT` | `serviceKey`, `existingKind`, `requestedKind` |
| `BuilderAlreadyBuiltError` | `BUILDER_ALREADY_BUILT` | — |
| `InvalidServiceKeyError` (extends `TypeError`) | `INVALID_SERVICE_KEY` | `serviceKey` |
| `InvalidBuildOptionsError` (extends `TypeError`) | `INVALID_BUILD_OPTIONS` | `option`, `value` |
| `InvalidRegistrationError` (extends `TypeError`) | `INVALID_REGISTRATION` | `serviceKey` |
| `InvalidScopeValuesError` (extends `TypeError`) | `INVALID_SCOPE_VALUES` | `missing`, `unknown`, `thenable` |
| `InvalidModuleError` (extends `TypeError`) | `INVALID_MODULE` | — |
| `SingletonBorrowError` | `SINGLETON_BORROW_FAILED` | `serviceKey`, `reason` |

`InvalidBuildOptionsError` reports an unsupported `build()` option. Its
`option` field is the path, for example `diagnostics.level`, or `options` when
the options value itself is not a plain object. Only `undefined` selects a
default; `null` is an unsupported value. An option that does not exist is an error
too, with its name in `option`. `startScope()`, `runInScope()`, and `disposeAsync()`
give a plain `TypeError` for an unknown option. `rootScopedServices` accepts only
`'reject'` and `'allow'`.

A `ServiceResolutionError` holds the original error as its `cause`. If a
dependency fails, the `cause` is the error of that dependency. Kizuna does not
wrap a `CaptiveDependencyError`, a `CircularDependencyError`, or a `ScopeRequiredError` in a
`ServiceResolutionError`.

`dispose()` and `disposeAsync()` close the container before any cleanup runs.
A call on the disposed container throws `ContainerDisposedError`. A live scope
that meets a disposed container, for example through a root singleton, throws
`ServiceResolutionError` with the `ContainerDisposedError` as `cause`. If a
singleton or scoped factory disposes its own container, Kizuna cleans up the new
value instead of returning it. `disposeAsync()` does not wait for a Promise
value from such a factory. After its first `await`, an `async` factory must not
wait for the disposal of its own container: `disposeAsync()` then waits for the
factory's Promise, so neither settles.

## Runtime consistency

Kizuna does not read constructor source code or parameter names. It also does
not read `NODE_ENV`, `process`, or `__DEV__` during validation.

Node.js, browser, and edge runtimes use the same graph rules. Minification does
not change the validation result.
