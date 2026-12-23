---
title: Errors
description: All error classes with their codes, their fields, and the situations that throw them.
---

Each error that the public API can throw has an exported class. Each class has
a literal `code` and the fields that a caller needs. Check `instanceof` or
`code`. Do not parse the message, because the message text can change.

## Error classes

| Class and `code` | Thrown when | Fields |
| --- | --- | --- |
| `ServiceNotRegisteredError`<br>`SERVICE_NOT_REGISTERED` | `get()` or `getAll()` receives a key without a registration | `key` |
| `RegistrationKindError`<br>`REGISTRATION_KIND_MISMATCH` | `get()` receives an `add*()` key, or `getAll()` receives a `register*()` key | `key`, `registrationKind` |
| `ServiceResolutionError`<br>`SERVICE_RESOLUTION_FAILED` | A factory, a constructor, or a dependency fails during resolution | `key`, `cause` |
| `CircularDependencyError`<br>`CIRCULAR_DEPENDENCY` | Resolution enters a key that it is already resolving | `chain` |
| `CaptiveDependencyError`<br>`CAPTIVE_DEPENDENCY` | A singleton resolves a scoped service through its resolver | `chain` |
| `ScopeRequiredError`<br>`SCOPE_REQUIRED` | The root container resolves a scoped service, also through a transient service or `getAll()`, and the build option `rootScopedServices` is `'reject'` | `chain` |
| `ContainerDisposedError`<br>`CONTAINER_DISPOSED` | Code uses a container or scope after its disposal started | none |
| `DisposalError`<br>`DISPOSAL_FAILED` | One or more cleanup operations fail | `errors`, `failures` |
| `DisposalInProgressError`<br>`DISPOSAL_IN_PROGRESS` | `dispose()` runs while `disposeAsync()` of the same container still cleans up | none |
| `ContainerValidationError`<br>`CONTAINER_VALIDATION_FAILED` | `build()` finds an invalid graph | `issues` |
| `RegistrationConflictError`<br>`REGISTRATION_CONFLICT` | A registration reuses a key | `key`, `existingKind`, `requestedKind` |
| `BuilderAlreadyBuiltError`<br>`BUILDER_ALREADY_BUILT` | Code registers a service or calls `build()` again after `build()` | none |
| `InvalidServiceKeyError`<br>`INVALID_SERVICE_KEY` | A registration, dependency, or resolution key is not a valid string; extends `TypeError` | `key` |
| `InvalidBuildOptionsError`<br>`INVALID_BUILD_OPTIONS` | `build()` receives options or a `diagnostics` option that is not a plain object, a `null` value, an unsupported `validation` mode, `rootScopedServices` value, or `diagnostics.level`, or a `diagnostics.listener` that is not a function. `option` is the path, or `options` for the object itself; extends `TypeError` | `option`, `value` |
| `InvalidRegistrationError`<br>`INVALID_REGISTRATION` | A factory registration has no factory function, a constructor registration has no class, or a key array is followed by more than its factory; extends `TypeError` | `key` |
| `InvalidModuleError`<br>`INVALID_MODULE` | `include()` receives a module that is not a function, or a module that does not return the builder that it received; extends `TypeError` | none |
| `SingletonBorrowError`<br>`SINGLETON_BORROW_FAILED` | `borrowSingletonFrom()` cannot borrow the singleton | `key`, `reason` |

`registrationKind`, `existingKind`, and `requestedKind` have the type
`RegistrationKind` (`'single' | 'multi'`). `reason` has the type
`SingletonBorrowFailureReason`: `INCOMPATIBLE_SOURCE`, `INVALID_REFERENCE`,
`SOURCE_IS_SCOPE`, `MULTI_REGISTRATION`, `NOT_REGISTERED`, `NOT_SINGLETON`, or
`NOT_OWNED`.

## The cause of a failed resolution

A `ServiceResolutionError` holds the original error as its `cause`. When a
dependency fails, the `cause` of the requested key is the error of that
dependency. Kizuna does not wrap a `CaptiveDependencyError` or a
`ScopeRequiredError` in a `ServiceResolutionError`:

```typescript
try {
  scope.get('userService');
} catch (error) {
  if (error instanceof ServiceResolutionError) {
    console.error(`Could not create ${error.key}`, error.cause);
  }
}
```

## Asynchronous cleanup in `dispose()`

A `DisposalError` from `dispose()` contains a `TypeError` for a service whose
cleanup needs a Promise. Use `disposeAsync()` for such services.

## Errors after the disposal started

`dispose()` and `disposeAsync()` close a container before they run any cleanup.
From then on, the container and all of its registrations reject resolution,
also when a dependency starts the disposal while a service resolves. A call on
the disposed container itself throws `ContainerDisposedError`. When a
live container or scope meets another disposed container, for example a scope
that requests a singleton of a disposed root container, it throws a
`ServiceResolutionError` with the key it resolved and the
`ContainerDisposedError` as its `cause`.

## Factories that dispose their container

If a singleton or scoped factory disposes its own container or scope, the
resolution throws a `ContainerDisposedError`. The same applies when a
diagnostics listener disposes the container during `SERVICE_CREATED`.
If the last factory in a `getAll()` call closes the container, Kizuna rejects
the whole group when it contains a cached service. An earlier member may
already have been cleaned up.

## Failed `getAll()` calls

If `getAll()` throws, its members count as not received. Kizuna handles a
pending cached `Promise` that no other lookup returned, and the next lookup
returns a new one, as described under
[Promise values](/kizuna/guides/factories/#failed-resolutions). A retry after
rejection creates a new Promise. Kizuna handles discarded transient
Promises immediately, without starting lazy thenables or cleaning up transient
values. A failed lookup adds no dependency, even if a factory catches the error.

## Cleanup of late values

The original owner still cleans up an alias, even if the factory returns it
after shutdown starts or its Promise settles after `dispose()`. A scope
that outlives its root can still clean up its own services. Its cleanup
order includes dependencies that a factory resolved before closing the root
if the factory returned a value. The application must dispose the scope.

A singleton factory that disposes its resolver disposes the root, even when
a scope asked for the singleton. For a new value that the factory owns,
cleanup depends on when shutdown started.

- After `dispose()`, the value uses its synchronous cleanup. A cleanup failure
  becomes the `cause`. An asynchronous cleanup or a Promise value produces the
  same `TypeError` cause that `dispose()` reports for such services.
- After `disposeAsync()`, the value uses its asynchronous cleanup. Its
  registration waits for that cleanup before its declared dependencies start
  their cleanup, as in the normal disposal order. A cleanup failure appears in
  the `DisposalError`.
- If a dependency's `then` getter starts `disposeAsync()` while Kizuna checks
  for aliases, the factory has already returned. Disposal waits for the
  returned Promise and its cleanup before releasing the dependency.
- If shutdown already started while the factory was running or Kizuna was
  reading the result's `then` property, the Promise itself may be waiting
  for `disposeAsync()`. In this case disposal does not wait for the Promise.
  Cleanup starts when the Promise fulfills. If the cleanup hook fails, a
  [diagnostics listener](/kizuna/reference/diagnostics/) receives `UNAWAITED_CLEANUP_FAILED`.
  Without a listener, Kizuna drops the failure. A rejected factory Promise
  produces no value to clean up.

`dispose()` cleans up all services before the factory can return, so after
`dispose()` the value is cleaned up after its dependencies. A transient factory
that disposes its container still returns its value: Kizuna does not track
transient values, so the caller owns it.

An `async` factory must not wait for the disposal of its own container or
scope after its first `await`. At that point, Kizuna caches the factory's
Promise, and `disposeAsync()` waits for that Promise before it cleans up the
value. A factory that then waits for `disposeAsync()` waits for itself, so
neither Promise settles.
