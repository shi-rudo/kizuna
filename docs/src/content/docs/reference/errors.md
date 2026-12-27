---
title: Errors
description: All error classes with their codes, their fields, and the situations that throw them.
---

Each error that Kizuna throws has an exported class, with one exception: an
argument of the wrong type can give a plain `TypeError`. Examples are a `signal` that
is not an `AbortSignal`, or an unknown option of `startScope()` or `disposeAsync()`.
Each class has a literal `code` and the fields that a caller
needs. Check `instanceof` or `code`. Do not parse the message, because the message
text can change.

## Error classes

| Class and `code` | Thrown when | Fields |
| --- | --- | --- |
| `ServiceNotRegisteredError`<br>`SERVICE_NOT_REGISTERED` | `get()` or `getAll()` receives a key without a registration | `serviceKey` |
| `RegistrationKindError`<br>`REGISTRATION_KIND_MISMATCH` | `get()` receives an `add*()` key, or `getAll()` receives a `register*()` key | `serviceKey`, `registrationKind` |
| `ServiceResolutionError`<br>`SERVICE_RESOLUTION_FAILED` | A factory, a constructor, or a dependency fails during resolution | `serviceKey`, `cause` |
| `CircularDependencyError`<br>`CIRCULAR_DEPENDENCY` | Resolution enters a key that it is already resolving | `path` |
| `CaptiveDependencyError`<br>`CAPTIVE_DEPENDENCY` | A singleton resolves a scoped service through its resolver | `path` |
| `ScopeRequiredError`<br>`SCOPE_REQUIRED` | The root container resolves a scoped service, also through a transient service or `getAll()`, and the build option `rootScopedServices` is `'reject'`. For a declared scope value, also with `'allow'` | `path` |
| `ContainerDisposedError`<br>`CONTAINER_DISPOSED` | Code uses a container or scope after its disposal started | none |
| `DisposalError`<br>`DISPOSAL_FAILED` | One or more cleanup operations fail | `errors`, `failures` |
| `DisposalInProgressError`<br>`DISPOSAL_IN_PROGRESS` | `dispose()` runs while `disposeAsync()` of the same container still cleans up | none |
| `ContainerValidationError`<br>`CONTAINER_VALIDATION_FAILED` | `build()` finds an invalid graph | `issues` |
| `RegistrationConflictError`<br>`REGISTRATION_CONFLICT` | A registration reuses a key | `serviceKey`, `existingKind`, `requestedKind` |
| `BuilderAlreadyBuiltError`<br>`BUILDER_ALREADY_BUILT` | Code registers a service or calls `build()` again after `build()` | none |
| `InvalidServiceKeyError`<br>`INVALID_SERVICE_KEY` | A registration, dependency, or resolution key is not a valid string. Extends `TypeError` | `serviceKey` |
| `InvalidBuildOptionsError`<br>`INVALID_BUILD_OPTIONS` | `build()` receives invalid options:<br>- options or a `diagnostics` option that is not a plain object<br>- an option that does not exist<br>- a `null` value<br>- an unsupported `validation` mode, `rootScopedServices` value, or `diagnostics.level`<br>- a `maxAsyncDisposalConcurrency` that is not a positive integer<br>- a `diagnostics.listener` or `diagnostics.onListenerError` that is not a function<br>`option` is the path, or `options` for the object itself. Extends `TypeError` | `option`, `value` |
| `InvalidRegistrationError`<br>`INVALID_REGISTRATION` | A factory registration has no factory function, or a constructor registration has no class. Or the dependency keys of a class are not in one array, or a call has more arguments after its key array than the factory. Extends `TypeError` | `serviceKey` |
| `InvalidScopeValuesError`<br>`INVALID_SCOPE_VALUES` | `startScope()` or `runInScope()` receives no value for a declared key, a key that is not declared, a Promise or another thenable, or `values` that are not an object. Extends `TypeError` | `missing`, `unknown`, `thenable` |
| `InvalidModuleError`<br>`INVALID_MODULE` | `include()` receives a module that is not a function, or a module that does not return the builder that it received. Extends `TypeError` | none |
| `SingletonBorrowError`<br>`SINGLETON_BORROW_FAILED` | `borrowSingletonFrom()` cannot borrow the singleton | `serviceKey`, `reason` |

`registrationKind`, `existingKind`, and `requestedKind` have the type
`RegistrationKind` (`'single' | 'multi'`). `reason` has the type
`SingletonBorrowFailureReason`: `INCOMPATIBLE_SOURCE`, `INVALID_REFERENCE`,
`SOURCE_IS_SCOPE`, `MULTI_REGISTRATION`, `NOT_REGISTERED`, `NOT_SINGLETON`, or
`NOT_OWNED`.

## Validation issues

`validate()` returns the issues, and a `ContainerValidationError` holds them in `issues`.
Each issue has a `code`:

| Code | When it occurs |
| --- | --- |
| `MISSING_DEPENDENCY` | A registration declares a dependency key that has no registration |
| `CAPTIVE_DEPENDENCY` | A singleton reaches a scoped service through its declared dependencies |
| `CIRCULAR_DEPENDENCY` | Declared dependencies form a cycle |
| `DISPOSED_REGISTRATION` | `validate()` runs on a builder whose container is already disposed |

## The cause of a failed resolution

A `ServiceResolutionError` holds the original error as its `cause`. When a
dependency fails, the `cause` of the requested key is the error of that
dependency. Kizuna does not wrap a `CaptiveDependencyError`, a
`CircularDependencyError`, or a `ScopeRequiredError` in a `ServiceResolutionError`:

```typescript
try {
  scope.get('userService');
} catch (error) {
  if (error instanceof ServiceResolutionError) {
    console.error(`Could not create ${error.serviceKey}`, error.cause);
  }
}
```

## Asynchronous cleanup in `dispose()`

A `DisposalError` from `dispose()` contains a `TypeError` for a service whose
cleanup needs a Promise. Use `disposeAsync()` for such services.

## Errors after the disposal started

`dispose()` and `disposeAsync()` close a container before they run any cleanup.
From then on, the container and all of its registrations reject resolution, also
when a dependency starts the disposal while a service resolves. A call on the
disposed container itself throws `ContainerDisposedError`. A live container or
scope can meet another disposed container. An example is a scope that requests a
singleton of a disposed root container. Then it throws a
`ServiceResolutionError` with the key that it resolved. The `cause` of this
error is the `ContainerDisposedError`.

## Factories that dispose their container

If a singleton or scoped factory disposes its own container or scope, the
resolution throws a `ContainerDisposedError`. The same applies when a
diagnostics listener disposes the container during `SERVICE_CREATED`. If the
last factory in a `getAll()` call closes the container, Kizuna rejects the whole
group when it contains a cached service. The cleanup of an earlier member can
already be complete. If the factory returned a pending `Promise`, the caller
never receives it, and Kizuna does not report its later rejection. Handle that
rejection in the factory.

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
  for aliases, the factory already returned. Disposal waits for the returned
  Promise and its cleanup before releasing the dependency.
- The shutdown can start while the factory runs, or while Kizuna reads the
  `then` property of the result. Then the Promise itself can wait for
  `disposeAsync()`. In this case disposal does not wait for the Promise. Cleanup
  starts when the Promise fulfills. If the cleanup hook fails, a [diagnostics
  listener](/kizuna/reference/diagnostics/) receives `UNAWAITED_CLEANUP_FAILED`.
  Without a listener, Kizuna drops the failure. A rejected factory Promise
  produces no value to clean up.

`dispose()` cleans up all services before the factory can return, so after
`dispose()` Kizuna cleans up the value after its dependencies. A transient
factory that disposes its container still returns its value: Kizuna does not
track transient values, so the caller owns it.

An `async` factory must not wait for the disposal of its own container or
scope after its first `await`. At that point, Kizuna caches the factory's
Promise, and `disposeAsync()` waits for that Promise before it cleans up the
value. A factory that then waits for `disposeAsync()` waits for itself, so
neither Promise settles.
