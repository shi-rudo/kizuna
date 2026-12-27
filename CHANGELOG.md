# Changelog

## 1.0.2

### Patch Changes

- bae556a: Clean up a service before the owner of an object that the service got from a transient registration, if the owner already holds the object.

## 1.0.1

### Patch Changes

- e2e3937: Correct the owner of a value from another scope in three rare cases:

  - A transient factory resolved the value and then threw. If a singleton or scoped factory caught that error and returned the value, the container cleaned it up, although it belonged to the other scope or its caller.
  - An async factory returned the Promise of an open scope, and a pool gave that scope an object that the factory had already received from a scope that ended. The container cleaned up the object while the open scope used it.
  - A factory read one object from the scope that owns it and from another scope that only had it, and then got the same object again from a pool. The container did not clean it up. Now the owner counts, in each order of the reads.

- e2e3937: The options of `build()`, `startScope()`, `runInScope()`, and `disposeAsync()` accept `undefined` in projects with `exactOptionalPropertyTypes`, for example `disposeAsync({ signal: settings.signal })`. At runtime, `undefined` already selected the default.
- dc66dcd: Documentation: the README is short and links to the [documentation site](https://shi-rudo.github.io/kizuna/), which contains all chapters. The sources that the agent skill names point to the pages of the site.

## 1.0.0

This is the first stable version of Kizuna. The
[documentation](https://shi-rudo.github.io/kizuna/) has guides, concepts, and the API
reference. From this version on, a change that breaks code needs a new major version. The
[Compatibility](https://shi-rudo.github.io/kizuna/reference/compatibility/) page has the
details.

**Upgrade from 0.0.15:** Read
[Upgrade from 0.0.15](https://github.com/shi-rudo/kizuna/blob/main/docs/migrations/from-0.0.15.md)
before you install this version. TypeScript does not report the changes at runtime.

**Upgrade from 1.0.0-rc.20:** These changes can break your code:

- The fields `chain` and `key` of errors, validation issues, and diagnostic events are now
  `path` and `serviceKey`.
- `getRegisteredServiceNames()` is now `getRegisteredKeys()`.
- `build()`, `startScope()`, `runInScope()`, and `disposeAsync()` give an error for an
  option that does not exist.

The most important changes since 0.0.15:

- **Dependency keys:** Classes and factories take their dependencies as one key array.
  TypeScript checks each key and its type.
- **Validation:** `build()` reports missing, circular, and captive dependencies.
- **Cleanup:** A container cleans up each service that it owns once, and consumers before
  their dependencies. `disposeAsync()` waits for async cleanup and accepts an abort signal.
- **Scopes:** `runInScope()` closes its scope for you. `startScope({ values })` gives a
  scope its own values, such as the current request.
- **Modules:** `include()` splits the registrations into typed modules.
  `borrowSingletonFrom()` uses a singleton of another container.
- **Errors and diagnostics:** Each error class has a stable `code`. An optional listener
  receives diagnostic events.
- **Runtimes:** The tests run on Node.js 22, 24, and 26, on Bun, and on Deno.

The list of all changes follows.

### Major Changes

- 6f011d3: Report cleanup failures to callers without console output.

  - Attempt all owned cleanup before reporting errors.
  - Throw or reject with one public `DisposalError` that contains the original errors.
  - Extend the JavaScript `AggregateError` class for standard error handling.
  - Report Promise-based cleanup as invalid for sync `dispose()`.
  - Keep dependency cleanup active after a consumer cleanup fails.

- 6731272: Take the dependencies of a class registration as one key array, as the factory methods do: `registerScoped('userService', UserService, ['database', 'logger'])`. Before, the keys were separate arguments after the class.

  - This applies to `registerSingleton()`, `registerScoped()`, `registerTransient()`, their `*Interface()` variants, `addSingleton()`, `addScoped()`, and `addTransient()`.
  - The keys stay positional, and TypeScript checks them as before. The array is optional when the constructor needs no argument.
  - The old form does not compile. In JavaScript, it throws an `InvalidRegistrationError` at the registration.
  - Read the [migration](https://github.com/shi-rudo/kizuna/blob/main/docs/migrations/class-dependency-key-array.md) for a regular expression that changes most registrations.

- 19bc765: A cleanup hook that waits for `disposeAsync()` of its own container after an `await` no longer finishes.

  - `disposeAsync()` now waits for a running cleanup. A cleanup hook that awaits something and then awaits `disposeAsync()` of its own container or scope therefore waits for itself, and the disposal never settles. Before, that call returned at once.
  - Kizuna cannot detect this call without an asynchronous context. Call `disposeAsync()` before the first `await` of the hook, where it resolves at once, or do not call it from a cleanup hook.

- 9b92d0c: Throw `DisposalInProgressError` when `dispose()` runs while `disposeAsync()` still cleans up.

  - Before, such a `dispose()` call returned without an error. The caller could assume that all cleanup had finished, although `disposeAsync()` still ran.
  - Now it throws the new `DisposalInProgressError` (code `DISPOSAL_IN_PROGRESS`). Await the running `disposeAsync()` call instead.
  - A cleanup hook that calls `dispose()` before its first `await` gets no error. After that `await`, the call now fails the disposal: `disposeAsync()` rejects with a `DisposalError` that contains this error. Before, the call did nothing. A cleanup hook of the same container needs no disposal call.
  - A `dispose()` call after the cleanup finished stays a no-op, also from a diagnostics listener for `CONTAINER_DISPOSED`.

- 23d4e27: Close a container before its disposal runs any cleanup.

  - `dispose()` and `disposeAsync()` close the container and its owned lifecycles first, including borrowed singletons. From then on, the container rejects resolution, also for a root singleton that a scope requests while the root disposes asynchronously.
  - A call on the disposed container throws `ContainerDisposedError`. A live container or scope that meets another disposed container throws `ServiceResolutionError` with the `ContainerDisposedError` as `cause`.
  - A singleton or scoped factory that disposes its own container no longer leaves its value behind. After `dispose()`, Kizuna runs the synchronous cleanup of the value, and a failure becomes the `cause`. After `disposeAsync()`, Kizuna runs the asynchronous cleanup in the normal disposal order: the registration waits for it before its declared dependencies are disposed, and a failure appears in the `DisposalError`. `disposeAsync()` does not wait for a Promise value from such a factory, so an `async` factory that calls `disposeAsync()` before its first `await` and then waits for it cannot block it.

- d2191cd: Errors, validation issues, and diagnostic events now use the same field names.

  - `chain` is now `path` on `CircularDependencyError`, `CaptiveDependencyError`, and `ScopeRequiredError`.
  - `key` is now `serviceKey` on `ServiceNotRegisteredError`, `RegistrationKindError`, `ServiceResolutionError`, `RegistrationConflictError`, `InvalidRegistrationError`, `SingletonBorrowError`, and `InvalidServiceKeyError`.
  - `key` is now `serviceKey` on each entry of `pathSegments` in a validation issue.
  - The `serviceKey` of `InvalidServiceKeyError` is the rejected value, which can have any type.

  TypeScript reports each old name. In JavaScript, an old name is `undefined`. If your logs contain the fields of an error, their names change too.

  The documentation now has a Compatibility section. It says what stays stable between versions and which changes a minor version can contain.

- f7404a2: Support the maintained Node.js release lines and the current release.

  - `package.json` declares `"engines": { "node": ">=22.12.0" }`. Node.js 20 reached its end of life on 2026-04-30, and Kizuna no longer tests it.
  - CI tests Node.js `22.12.x`, `24.x`, and `26.x`. The package E2E workflow runs on Node.js 24.
  - A test keeps `engines`, the CI matrix, the workflows, and the documented versions in sync.

- 972f235: Limit the package root to supported consumer contracts and prevent typed registry drift.

  - Hide concrete providers, lifecycle implementations, wrappers, and legacy helper contracts.
  - Return the typed locator interface from `ServiceContainerToken`.
  - Require fixed literal keys for all factory registrations.
  - Remove `remove()` and `clear()` from `ContainerBuilder`.
  - Limit `isRegistered()` to string keys.
  - Document that async factories register Promise values without async resolution.

- e775af4: The builder method `getRegisteredServiceNames()` is now `getRegisteredKeys()`. TypeScript reports the old name.
- 7f3c155: Remove the deprecated aliases before 1.0.0.

  - `ServiceProviderToken` is removed. Use `ServiceContainerToken`. It holds the same symbol.
  - `TypeSafeServiceLocator` is removed. Use `ServiceContainer`.
  - `ContainerBuilder.count` is removed. Use `keyCount`, or `registrationCount` to count each `add*()` call.

- 17c76f0: The root container rejects a scoped service by default.

  - Before, `root.get(scopedKey)`, a transient that the root resolved and that depended on a scoped service, and `root.getAll(key)` with a scoped member kept one scoped value in the root for its whole lifetime. Every caller of the root shared it, for example two background jobs shared one transaction, and the root released it only at shutdown.
  - These resolutions now throw a `ScopeRequiredError` (`code: "SCOPE_REQUIRED"`; `path` ends with the scoped key, or with the multi-registration key for `getAll()`). The root caches no scoped value. Resolve scoped services from a scope that `startScope()` creates.
  - `build({ rootScopedServices: "allow" })` keeps the old behaviour. The default is `"reject"`.

- 2c264ab: A scope stops resolving once its root starts its disposal, also for the services that it resolved before.

  - Before, such a scope only stopped creating new services. It still returned the scoped and transient values that it had created, although they could hold a singleton that the root had already disposed.
  - Now every `get()` and `getAll()` of a key in such a scope fails with a `ServiceResolutionError` whose cause is a `ContainerDisposedError`, as a first resolution already did. `startScope()` and `get(ServiceContainerToken)` of the scope throw the `ContainerDisposedError` itself.
  - The scope can still dispose its services with `dispose()` or `disposeAsync()`. At shutdown, let the running requests dispose their scopes before you dispose the root container.

- e9dd30c: A scope stops creating services once its root starts its disposal.

  - A first resolution of a service in a scope now fails with a `ServiceResolutionError` whose cause is a `ContainerDisposedError` as soon as the root container starts `dispose()` or `disposeAsync()`. A shared singleton already failed this way. Before, such a scope still created scoped and transient services.
  - A scope keeps working after its parent scope is disposed.
  - ADR-006 already required the application to dispose every scope before the root. At shutdown, stop accepting new requests and let the running requests dispose their scopes. Then dispose the root container. The README and the agent skill show this order for Express and NestJS.

- f075679: Resolve each singleton through the root container, and reject a scoped service in a singleton.

  - A singleton factory now receives the singleton resolver of the root container. Before, it received the container or scope that asked for the singleton first. A scope that resolved a singleton first then gave its own scoped values to the singleton, and the singleton kept them for all later scopes.
  - The singleton resolver rejects a scoped service with the new `CaptiveDependencyError` (code `CAPTIVE_DEPENDENCY`, field `path`). The rule applies in both validation modes, for lookups that a factory does not declare, for a lookup after an `await`, through `ServiceContainerToken`, through a transient service that the singleton resolves, and when the singleton keeps the resolver and uses it later.
  - A singleton can start a scope for one operation with `startScope()` of its resolver, or it can receive the scoped value as a method parameter.
  - A factory that resolves its own singleton again, also through another container of the same root, now gets a `CircularDependencyError` before the factory runs a second time. Before, the factory could run twice, and the root kept only one of the two values.
  - `dispose()` and `disposeAsync()` on the parameter of a singleton factory now dispose the root container. Before, they disposed the scope that asked for the singleton first.
  - A scope no longer holds a service wrapper for a singleton. The disposal of a scope cannot close or clean a singleton.
  - `SERVICE_CREATED` reports `container: 'root'` for each singleton.

- 73c153e: Remove arbitrary constructor tokens from `get()`. Resolve registered services
  through their string keys. Use `get(ServiceContainerToken)` for the one explicit
  infrastructure-token lookup. Replace existing `get(ServiceProvider)` calls with
  the new symbol token.
- 7e93a4e: Separate single and multi-registration resolution.

  - `get()` resolves only keys from `register*()` and interface tokens. It rejects an `add*()` key at compile time and at runtime.
  - `getAll()` resolves only keys from `add*()`. It no longer wraps a single registration in an array.
  - Each runtime error names the correct method.
  - A constructor dependency on an `add*()` key still receives all services as an array.
  - The registry type marks an `add*()` key as `MultiRegistration<T>`, a new public type.
  - Add the builder properties `keyCount` and `registrationCount`. `keyCount` replaces `count`.

- 47293d0: Make dependency-graph validation deterministic and fail fast.

  - `validate()` now returns immutable `ValidationIssue` objects with stable codes and paths.
  - `ValidationIssue` now narrows required fields through its `code` property.
  - Each validation path includes structured segments that identify multi-registrations.
  - The legacy `path` value now comes from the structured path segments.
  - A dependency key must be a non-empty string.
  - `build()` now rejects missing, circular, and captive dependencies by default.
  - Use `build({ validation: 'deferred' })` only for a dynamic graph that needs runtime lookup errors.
  - Factory registrations now accept declared dependency keys after the factory.
  - Declared factory keys control graph validation and cleanup order.
  - Multi-registration errors now identify the applicable registration index.
  - `disableStrictParameterValidation()` no longer exists.
  - Kizuna no longer reads constructor source code or parameter names.
  - Validate large and dense graphs with iterative traversal instead of recursion.
  - Use traversal workspace that grows linearly for captive dependencies and independent cycles.
  - Validate immutable registration snapshots instead of lifecycle objects.

- c06177b: Type-check concrete constructor dependency keys against registered service types and constructor parameter positions. Register each dependency before its consumer.

  Fix keys whose service type does not match the parameter at the same position. Remove missing or additional keys.

  The second generic argument now represents the constructor type. Remove explicit instance-type arguments, or replace them with `typeof Service`.

  Require one fixed string literal for each concrete constructor registration key. Reject broad strings, unions, and open template patterns.

  Prevent a root builder from declaring services that do not exist in its runtime registry.

  Check public constructor overloads without a fixed library limit. Accept each declared parameter tuple and preserve different result types as a union.

- 1f4ad8e: Throw typed errors with stable codes.

  - Add `ServiceNotRegisteredError`, `RegistrationKindError`, `ServiceResolutionError`, `ContainerDisposedError`, `RegistrationConflictError`, `BuilderAlreadyBuiltError`, `InvalidServiceKeyError`, and `SingletonBorrowError`. Each class has a literal `code` and the fields that a caller branches on.
  - Add the codes `CIRCULAR_DEPENDENCY` and `DISPOSAL_FAILED` to `CircularDependencyError` and `DisposalError`.
  - Export the types `RegistrationKind` and `SingletonBorrowFailureReason`.
  - A `ServiceResolutionError` holds the original error as its `cause`. Its message no longer contains `Failed to resolve instance:`.
  - `error.name` is the class name. `InvalidServiceKeyError` still extends `TypeError`.
  - `borrowSingletonFrom()` throws `SingletonBorrowError` for an incompatible source and an invalid reference instead of `TypeError`.

- 4f805d5: Add reusable interface tokens that carry an interface type and one fixed string
  key. Use tokens to register and resolve interface implementations without
  repeating interface, key, and constructor type arguments.

  Replace string interface registration arguments with tokens. Create a token with
  `interfaceToken<Service>()("service")`, pass it to an interface registration
  method, and resolve it with `container.get(token)`.

  Type-check interface registration dependencies against registered service types
  and implementation constructor parameter positions.

  Require every public implementation constructor overload to return a service
  that is assignable to the token interface.

  Interface tokens use const type parameters to
  preserve literal service keys.

- e775af4: An option that does not exist is now an error, for example `build({ validaton: 'deferred' })`. Before, Kizuna ignored it.

  - `build()` throws an `InvalidBuildOptionsError` with the name of the option in `option`.
  - `startScope()` throws a `TypeError`, and `runInScope()` rejects with it. This also applies to options that are not an object.
  - `disposeAsync()` rejects with a `TypeError` and does not close the container, so you can call it again.

  TypeScript reports most of these errors already. It does not report an additional key on an object from a variable, so pass only the options of Kizuna.

  The `diagnostics` object can still have other members, because it can be an object of your own with a `listener` method.

- c932734: Remove the type `InvalidServiceKeyIssue` and the code `INVALID_SERVICE_KEY` from `ValidationIssue`. `validate()` never returned such an issue: the builder throws an `InvalidServiceKeyError` for an invalid key. Remove the case from your `switch` or your table of messages.

### Minor Changes

- 519f44d: Add an optional limit for the async cleanups that run at once.

  - The build option `maxAsyncDisposalConcurrency` makes `disposeAsync()` run at most that many asynchronous cleanup hooks at once, also in scopes. It must be a positive integer; another value throws `InvalidBuildOptionsError`.
  - Without the option, every independent cleanup hook still starts at once.
  - A dependency still starts its cleanup only after its consumers.

- 6b44f93: `ContainerBuilder` has a new `include(module)` method for builder modules. A module is a function that receives a builder typed with the exact registry that it needs, registers its services, and returns that builder. `include()` runs the module and keeps the registrations above it in the registry type, so `get()` resolves the keys of the module and the keys above it. TypeScript reports a key that the module needs and the builder does not have with a matching type at the `include()` call. A key keeps its type from above. If the module needs or adds a service type that a multi-registration key above does not cover, `getAll()` returns the union of both types. Before, a module typed with an exact registry lost the other keys of the builder from its return type. Most registrations in a module that is generic over its registry still do not compile; with `include()` such a module is not needed. A module that is not a function or does not return the builder that it received throws the new `InvalidModuleError` (`INVALID_MODULE`).
- fd70b63: Add `borrowSingletonFrom()` for selective, non-owning singleton imports.
  Require the source to be the root container that owns the singleton.
  Support borrowing across compatible ESM, CommonJS, and duplicate package copies.
  Emit declarations that work with TypeScript NodeNext module resolution.
  Type-check every TypeScript example.
  Correct examples that used unavailable APIs.
  Clarify that package builds do not emit example files.
- 241ba66: Use one set of container terms in the public API.

  - Add `ServiceContainer` as the type of the root container and every scope. Factories receive this type.
  - Add `ServiceContainerToken` to resolve the current container or scope.
  - Use the terms container, root container, scope, and factory in errors, JSDoc, and documentation.

- 9d3c0d8: Report diagnostic events to an optional listener.

  - `build({ diagnostics: { listener, level } })` passes typed events to the listener. Each event has a `code`, a `level`, and a `message`, so `listener: (event) => logger[event.level](event, event.message)` logs every event.
  - At the level `error`, the listener receives `UNAWAITED_CLEANUP_FAILED` for a cleanup failure that no caller waits for: the Promise value of a factory that disposed its own container with `disposeAsync()`, or an asynchronous cleanup that `dispose()` started. Before, Kizuna dropped these failures.
  - At the level `debug`, it also receives `CONTAINER_BUILT`, `SCOPE_STARTED`, `CONTAINER_DISPOSED`, and `SERVICE_CREATED` (each value that a lifecycle created, with its resolution path).
  - Scopes report to the listener of their root container. Without the option, Kizuna reports nothing and still never writes to the console.
  - New public types: `DiagnosticsOptions`, `DiagnosticListener`, `DiagnosticLevel`, `DiagnosticEvent`, `DiagnosticContainerKind`, and one type per event.
  - `build()` checks its options at runtime and throws the new `InvalidBuildOptionsError` (code `INVALID_BUILD_OPTIONS`, fields `option` and `value`) for options or a `diagnostics` option that is not a plain object, an unsupported `validation` mode, a `diagnostics.listener` that is not a function, or an unsupported `diagnostics.level`. Only `undefined` selects a default; `null` is an unsupported value. TypeScript already rejects these values. Before, JavaScript code that passed an unknown `validation` mode got eager validation without an error.

- f956111: Keep the process alive when the diagnostics listener throws.

  - Before, Kizuna threw a listener error again in a microtask. In Node.js and Bun, this uncaught error ended the process, so a failing log transport stopped the application.
  - Now Kizuna passes the error and its event to the new optional `diagnostics.onListenerError(error, event)` handler (type `DiagnosticListenerErrorHandler`). The same applies to the rejection of a Promise that the listener returns. Kizuna also discards an error or a rejection of the handler.
  - Without the handler, Kizuna discards the error. Before, a listener error was visible as an uncaught error; now it is silent. Set `onListenerError` to keep it observable. The handler runs inside Kizuna calls with the same limits as the listener.
  - `build()` rejects an `onListenerError` that is not a function with `InvalidBuildOptionsError` (option `diagnostics.onListenerError`).

- 003f3ff: Report transient values that Kizuna never cleans up.

  - Add the diagnostic level `warn` between `error` and `debug`, and make it the default. A listener without a `level` receives `error` and `warn` events. Pass `level: 'error'` to receive only failures.
  - Add the `DISPOSABLE_TRANSIENT` event at the level `warn`. It reports a transient registration that created a value with `[Symbol.asyncDispose]`, `[Symbol.dispose]`, or `dispose()`. A root container and its scopes report each key once.
  - The event does not inspect the Promise of a transient `async` factory, because a handler on it would hide a rejection that the caller ignores. Register an `async` resource that needs cleanup as scoped or singleton.
  - A listener that calls `logger[event.level]` needs a logger with a `warn` method.
  - Export the `DisposableTransientEvent` type.

- 788a158: Let `disposeAsync()` stop waiting when an abort signal aborts: `disposeAsync({ signal })`, with the new option type `DisposeAsyncOptions`.

  - Before, a factory Promise or a cleanup hook that never settled kept `disposeAsync()` waiting forever, so a shutdown could hang.
  - When the signal aborts, `disposeAsync()` gives each cleanup one more task to settle, then stops waiting for each cleanup and factory Promise that has not settled. Each of them becomes a failure with `signal.reason` in the `DisposalError`. A service with nothing left to clean up is no failure. The disposal goes on with the other services, and `maxAsyncDisposalConcurrency` still holds; a cleanup that still waits for a slot never starts and is a failure too.
  - After an abort, Kizuna starts no cleanup of a service whose consumer cleanup it stopped waiting for, also not of the services below it; they are failures with `signal.reason`, and Kizuna cleans them up in the background when the consumer cleanup settles. A dependency whose consumers settled still starts its cleanup. A cleanup that the disposal stopped waiting for can still run after `disposeAsync()` settled. The extra task is a 0 ms timer, so tests with fake timers advance the timers.
  - A cleanup that fails after the abort goes to the diagnostics listener as `UNAWAITED_CLEANUP_FAILED`.
  - A later call while the disposal runs can pass its own signal; it stops only its own wait and rejects with its `signal.reason`. Scopes and the singleton resolver accept the option too. Kizuna adds one abort listener per disposal and removes it at the end. Without a signal, nothing changes.

- 19f374f: Add a factory form that receives its dependencies. Pass an array of keys before the factory, for example `registerSingletonFactory('bookingService', ['bookingRepository', 'paymentGateway'], (repository, gateway) => new BookingService(repository, gateway))`.

  - The factory receives the resolved values in key order. It does not receive the container.
  - TypeScript gets each parameter type from its key. A multi-registration key gives an array, and a Promise factory value stays a Promise.
  - The keys are declared dependencies. `validate()` and `build()` report missing keys, cycles, and captive dependencies, and cleanup order uses the keys.
  - Every `register*Factory()` and `add*Factory()` method accepts the form. The form with the container stays unchanged.
  - In this form, a registration needs exactly one factory function after the key array. Otherwise it throws a `TypeError` at once, so a JavaScript call that mixes the two forms cannot drop keys.

- cd9f5ad: Order cleanup by the lookups that a factory makes while it creates its value.

  - While a singleton or scoped value is created, each key that its factory or constructor resolves becomes a dependency for the cleanup order, also through a transient service. Before, only declared keys counted. A factory that called `container.get('pool')` without declaring it could have its pool closed first by `dispose()`, and `disposeAsync()` cleaned both at once.
  - `disposeAsync()` still cleans independent services in parallel. Only a service that a creation looked up waits for its consumers.
  - Only a lookup that succeeds adds an edge. A factory can catch a failed lookup, and that lookup adds nothing.
  - Declared edges have priority. An observed edge that would close a cycle is dropped, so a lookup cannot undo a declared order.
  - Inside a layer, `dispose()` now cleans the value that was created last first. Before, registration order decided. A scope uses the creation order of its own values. The failures in the `DisposalError` of `dispose()` follow this cleanup order. `disposeAsync()` still lists its failures in registration order.
  - A lookup after an `await` in an `async` factory, or after the creation, adds no edge. Declare such a key after the factory, or inject it through the constructor.
  - A resolution outside a creation costs only one more length check. A resolution inside a creation also collects its keys in a small set.
  - A lookup counts for the creation that runs at that moment, also when other code makes it during that creation. When two observed edges would form a cycle, the edge of the registration that comes first in registration order stays.

- d59babe: Report a registration without a factory function with the new `InvalidRegistrationError` (code `INVALID_REGISTRATION`, field `serviceKey`).

  - Before, a factory registration without a factory, or with a factory that is not a function, threw a plain `Error` without a code. A key array followed by more than its factory threw a plain `TypeError`. A constructor registration without a class was accepted and failed only at resolution.
  - Each of these cases now throws `InvalidRegistrationError` at registration. It extends `TypeError`. TypeScript rejects these calls already; the check protects JavaScript callers and unsafe casts.
  - An invalid or repeated key is still reported first, with `InvalidServiceKeyError` or `RegistrationConflictError`.

- db63b02: Add `runInScope(work)` to the container and to each scope.

  - It starts a scope, awaits the work, disposes the scope, and returns the result. The work can be sync or async.
  - If the work fails, the Promise rejects with the error of the work. A cleanup that also fails goes to the diagnostics listener as `UNAWAITED_CLEANUP_FAILED`. If only the cleanup fails, the Promise rejects with a `DisposalError`.
  - An object that implements the `ServiceContainer` interface by hand, for example a test double, now needs this method, with the return type `Promise<Awaited<T>>`.
  - The documentation explains when to use which way to dispose a scope or a container.

- 0588090: A scope can now receive values when it starts, such as the current request or user.

  - `declareScopeValue(token)` on the builder declares the key and the type of the value.
  - `startScope({ values })` and `runInScope(work, { values })` pass the values. TypeScript reports a missing value and a value of another type.
  - A missing key or a key that is not declared throws the new `InvalidScopeValuesError` (code `INVALID_SCOPE_VALUES`, fields `missing`, `unknown`, and `thenable`). So does a Promise or another thenable: await it first.
  - The scope never cleans up a value that it received. A factory that creates a value, gives it to a scope, and returns it stays the owner.

  A generic function that starts a scope needs a change, because its registry can declare values. Pass the options on:

  ```typescript
  function start<TRegistry extends Record<string, any>>(
    container: ServiceContainer<TRegistry>,
    ...options: ScopeArguments<TRegistry>
  ) {
    return container.startScope(...options);
  }
  ```

- cfb5a77: The peer range of TypeScript is now `>=5.2.0`. The declarations use `Symbol.dispose` and `Symbol.asyncDispose`, which TypeScript knows from 5.2 on, so 5.0 and 5.1 could only compile them with `skipLibCheck`. The constructor registration methods also failed the declaration check with `A rest parameter must be of an array type` below TypeScript 5.4; they now check without `skipLibCheck` from 5.2 on, when `lib` includes `esnext`, or `es2022` and `esnext.disposable`. The inferred types do not change.
- c268465: Add the diagnostic event `UNDECLARED_DEPENDENCY` at the `warn` level. It reports a creation that resolved a key with a lookup of its own, while its registration does not declare that key. `build()` and `validate()` cannot check such a dependency. A root container and its scopes report each registration and key once, after a creation returned its value.

### Patch Changes

- 55788cc: Clean up what an aborted disposal leaves behind once it can run. After an abort, `disposeAsync({ signal })` still reports the services that it did not clean up as failures and does not wait for them. Before, the services below a consumer cleanup that it gave up on, and every cleanup that still waited for a slot of `maxAsyncDisposalConcurrency`, stayed open for good, so a request deadline on a scope disposal leaked a pooled connection each time. Now Kizuna starts them in the background, once their consumers settled or a slot frees, in dependency order and within the limit, and reports a failure as `UNAWAITED_CLEANUP_FAILED`. In a scope, these late cleanups do not start once the root started its disposal.
- e285b54: A value that a consumer returns from a dependency `Promise` is cleaned up once, also when that `Promise` got its own `then` method after its creation.
- 86bd9ad: Leave the cleanup of a returned dependency to the registration that it came from.

  - A factory that returned the value of a dependency, for example `registerScopedFactory('db', ['pool'], (pool) => pool)` or a factory that returns `container.get('pool')`, gave the value two owners. A scope then closed the root singleton when it was disposed, and the root cleaned it up a second time. Two singletons that returned one value cleaned it up twice.
  - A cached value that is one of the singleton or scoped values its creation resolved is now an alias. The registration that the value came from cleans it up; the alias cleans up nothing. This also covers a borrowed singleton, a service of a multi-registration key, and an `async` singleton: the returned Promise and its settled value count.
  - A transient value has no other owner, so the registration that returns it still cleans it up.
  - A value that a factory gets in another way, for example a module-level object, still belongs to the registration that returns it. Each scope still releases such a value.

- 4868604: Resolve a cached service without a per-call allocation.

  - A warm `get()` allocated a closure and a request object. It now allocates nothing. In the benchmarks, a warm resolution takes 12 to 28 % less time, and `getAll()` 14 to 17 % less.

- 5eacaaf: Fix two regressions in alias ownership and cleanup order.

  - A scope that resolved a value of another scope during a creation no longer keeps it as held. If a pool later handed the same object to the scope's own registration, that registration treated it as an alias and never released it.
  - The observed edges of transient registrations now come after those of created values in the disposal plan. Before, a transient edge that was registered earlier could displace an older edge that closed a cycle with it, and reverse the cleanup order.

- 5e199fa: `borrowSingletonFrom()` and the interface registrations check their arguments more strictly.

  - A union of registered keys or tokens, such as `'primary' | 'replica'`, no longer compiles in `borrowSingletonFrom()`. The call borrows one key, but the registry type claimed all keys of the union. The error names this rule.
  - A union of tokens, or a token with the key type `string`, no longer compiles in `registerSingletonInterface()`, `registerScopedInterface()`, and `registerTransientInterface()`, for the same reason.
  - A source that is `null` or `undefined` throws a `SingletonBorrowError` with the reason `INCOMPATIBLE_SOURCE`. Before, it threw a `TypeError` without a code.

- 449ed2a: Test Kizuna on Bun `1.5.0` in CI, on Linux amd64 and Linux arm64. The README names the version.

  - The code under test runs on Bun.
  - The job also runs the built package: a container lifecycle with scopes and async cleanup hooks, the validation errors, and the ESM and CommonJS paths.

- 96b9f01: Correct rare failures.

  - If the application catches a call stack overflow during a resolution, the container stays usable. Before, a service could report a cycle with itself from then on, and with a diagnostics listener, a list of lookups could grow without a limit.
  - If a factory throws a value that rejects `instanceof`, such as a revoked `Proxy`, the error is a `ServiceResolutionError` with that value as its cause.
  - The message of a `ContainerValidationError` lists at most 20 issues. `issues` still has all of them. Before, one wrong lifetime below a long chain could give a message of several megabytes.

- f24c1df: CommonJS TypeScript projects can import the package with `module: node16` and `node18`, and with `nodenext` before TypeScript 5.8. Before, TypeScript reported TS1479, because the export map had only ES module declarations. The `require` condition now has its own declaration entry, `index.d.cts`. Both entries use the same declarations, so ES module and CommonJS files of one program can exchange containers and tokens.
- ac5a479: The README states the circular dependency guarantee correctly: only a singleton is detected through another container of the same root.
- 1db50f7: Resolve deep dependency chains without a quadratic cycle check.

  - The runtime cycle check searched the resolution stack linearly at every step, so a chain of depth d cost O(d²) comparisons. A stack deeper than 16 keys now uses a set and answers in constant time. Shallow resolutions keep the linear scan, which is faster for them.
  - `CircularDependencyError` keeps its full chain, and `SERVICE_CREATED` keeps its path.

- 449ed2a: Test Kizuna on Deno `2.9.8` in CI.

  - A CI job runs the test suite and the built package on Deno `2.9.8`, on Linux amd64. The code under test runs on Deno.
  - The README lists Deno `2.9.8` as a tested runtime. A test keeps the documented version and the CI version in sync.

- 65f96c1: Dispose consumers before their declared dependencies.

  - Use the same dependency graph for sync and async cleanup.
  - Wait for all async consumers before a dependency cleanup starts.
  - Include every service under a multi-registration key.
  - Keep registration order within each sync disposal layer.
  - Let independent async branches proceed when their own consumers settle.

- 5e199fa: Kizuna calls `diagnostics.listener` and `diagnostics.onListenerError` as methods of the options object. A class instance, or an object literal whose methods use `this`, now receives its events. Before, each call failed because `this` was `undefined`, and the events were lost.
- 77229c1: Keep the observed cleanup order when a factory starts `disposeAsync()` of its own container.

  - A factory that looked up a pool and then started `disposeAsync()` of its container returned a late value, and the pool was cleaned up before that value. The disposal plan was built before the lookups of the running creation counted.
  - The plan now takes the lookups that running creations made so far, for that plan only. The late value is cleaned up before the pool, for singletons and scoped services. Failed lookups still add nothing, and a creation that fails keeps no edge for later scopes.

- 0d4d6d5: Dispose the resolved values of singleton and scoped Promise factories.

  - Make `disposeAsync()` wait for each stored Promise before cleanup.
  - Report a Promise that rejects after disposal starts as a cleanup failure.
  - Report Promise-value cleanup as asynchronous when callers use `dispose()`.

- 3433f0d: Dispose singleton and scoped function values when they implement a supported cleanup hook.
- f28db0e: Documentation corrections:

  - The logging example for diagnostics keeps the reason of a failed cleanup. Before, pino wrote the `error` field as `{}`.
  - An interface token works with `get()`, not with `getAll()`.
  - The advice for `UNDECLARED_DEPENDENCY` names the case in which you must not declare the key: a singleton that reads a scoped value through its own scope.
  - The error reference lists all build options that `InvalidBuildOptionsError` reports.
  - The validation guide says that keys of `add*()` methods can form a cycle.
  - The skill describes one scope for each server function call in TanStack Start, and its lifetime, migration, and testing references are correct.
  - The `library_version` of the skill follows the package version.

- 190b1cc: Documentation: four README examples are corrected. The compile-time example registers the `Logger` that it needs, the environment example has the `smtp` setting that it reads, the `tsconfig.json` example works with TypeScript 7 and includes the `lib` entries that the types of Kizuna need, and the worker example names the `DataCloneError` that `postMessage()` throws for a container. Long sentences in the README are split into shorter ones, with the same meaning. The README and the skill no longer recommend a singleton for database clients in edge runtimes: Cloudflare Workers rejects an I/O object of another request, so register the client as scoped. Both also say that Vercel deprecated standalone Edge functions.
- 170b6b3: Align the API summary and the evidence matrix with observed lookups and the abort signal.

  - The README API summary shows `disposeAsync(options?: DisposeAsyncOptions)`.
  - The evidence matrix separates validation edges, which come only from declared keys, from cleanup order, which also uses the lookups that a creation makes before it returns.

- eb57582: Documentation: the README link to the streaming example works again. The README explains the ownership of shared values in shorter steps, names the one-key rule of `borrowSingletonFrom()`, and shows how a hand-written `ServiceContainer` declares `runInScope()`.
- 61afd57: Documentation: request recipes log a failed scope disposal instead of failing the response, middleware for all handlers comes before the routes, and the transaction example keeps the outcome of the work. The README describes optional services. Stale statements about `startScope()`, cleanup hooks, validation results and the bundle size are corrected.
- b421f55: Documentation: the README names the `rc` tag that installs the release candidate.
- 5e199fa: Export the types `ServiceLifetime` and `DisposalMode`. A project that emits declarations can now export a function whose inferred type contains `DisposalFailure.lifetime`, the `lifetime` of a diagnostic event, or `ContainerDisposedEvent.mode`.

  Also export the member types of `ValidationIssue`: `DisposedRegistrationIssue`, `MissingDependencyIssue`, `CaptiveDependencyIssue`, and `CircularDependencyIssue`. A function that returns only one kind of issue has such a type.

- 18668da: Correct the shutdown recipe for Express in the README, the guide, and the skill. Under constant load, clients sent new requests on connections that were already open. The shutdown then waited until its deadline, ended with code 1, and did not dispose the root container. The recipe now sends `Connection: close` from the signal on. If you copied the recipe, add the `prependListener()` call before `server.close()`. The Fastify and NestJS recipes do not have this problem. The code of the package does not change.
- 5e199fa: An interface token in the key array of a factory gives the factory the service type of the token. Before, the value had the type `unknown`. This applies to all `register*Factory()` and `add*Factory()` methods.

  ```typescript
  builder.registerSingletonFactory("report", [Clock], (clock) => clock.now());
  ```

- b8f6185: Document that a failed resolution does not clean up transient values.

  - If an entry of `getAll()` fails, the transient values of the earlier entries go to no caller and Kizuna does not dispose them.
  - The same applies to the transient constructor dependencies of a service that fails.
  - A transient factory can return a shared value, so Kizuna leaves these values alone. Register a service that needs cleanup as singleton or scoped.

- 51d6eb3: A key array of a factory that names a key that is not registered above the registration now gives a type error that names it: `Key "database" is not registered above this registration`. Before, TypeScript reported an overload that did not fit, printed over the whole registry type. A constructor key that no registration above provides reports `Constructor parameter 0 needs a key registered above this registration with a matching type`. Valid registrations keep their inferred types and their key completions, and the runtime code does not change.
- f6879c8: Resolve a multi-registration key without a callback for each call.

  - `getAll()` and a constructor dependency on a multi-registration key fill an array of the final length in a loop instead of calling `map()` with a closure. In the benchmarks, this takes 12 to 16 % less time.
  - Each `getAll()` call still returns a new array that the caller can change. The README now states this.

- 9558570: The README tells you to annotate the builder parameter of an `include()` module. Without the annotation, the compile time can double with each module.
- bb75c2c: Keep the value of an async factory when a `then` method of a Promise throws.

  - A singleton or scoped factory that returned a Promise could lose it when a `then` method threw while Kizuna inspected the Promise or one of the resolved dependencies. The resolution failed, a later rejection of the returned Promise reached the process as an unhandled rejection, and a fulfilled value was never cleaned up.
  - The returned Promise now goes to the caller as usual, and `dispose()` or `disposeAsync()` cleans up its value.
  - A factory Promise that settles to the value of such a dependency leaves that value to the dependency, which cleans it up once.
  - If the `then` method of the returned Promise itself throws, Kizuna cannot watch it for a rejection. A rejected Promise then stays cached: later requests get the same rejected Promise instead of calling the factory again, and `disposeAsync()` reports the rejection.

- 106b75e: A dependency key array with a hole, such as `[, 'config']`, throws an `InvalidServiceKeyError` at the registration, as an `undefined` key does. Before, `build()` reported a missing service `undefined`.
- d8178f1: Correct the cleanup of shared and late values in rare cases.

  - An alias of a value that one member of a multi-registration owns is cleaned before that member only. Before, the other members could lose their cleanup order.
  - A value whose factory disposes its own scope is cleaned once, also when a pending factory of the same scope returns it too.
  - A scope that passes on a pending Promise of its root no longer waits for it at its disposal, and no longer hides an ignored rejection of it.
  - A rejection that arrives while `disposeAsync()` waits for a consumer or a free slot goes to the `DisposalError`. Before, it could end the process first.
  - When an abort ends the wait for a scope and the root closes, a later rejection of a cached Promise goes to the diagnostics listener.
  - A pending singleton Promise also releases the values of ended scopes when a scoped factory returns that Promise.
  - The package no longer contains type files that its entry does not use.

- 3bea6dd: Order a late value after its running lookups when a transient starts the disposal. Before, a transient that a singleton or scoped factory resolved could start `disposeAsync()` of its container. The late value of that factory was then cleaned up in parallel with what the transient had looked up, so its cleanup could use a closed pool. A plan that is built while a resolution step runs now counts the step's key and its lookups so far for the creation below it.
- 5b587a2: Resolve the dependencies of a service only when its lifecycle creates a value.

  - A cached singleton or scoped service no longer resolves its constructor dependencies again on each `get()`. Before, every call created its transient dependencies anew and dropped them without cleanup.
  - A lifecycle that the container closed for disposal rejects the resolution before it resolves any dependency.
  - `dispose()` and `disposeAsync()` also close transient registrations before any cleanup runs. If a dependency calls `dispose()` or `disposeAsync()` of the container, the service is not created and the resolution throws `ContainerDisposedError`.

- 8f04385: Start scopes in constant time.

  - `startScope()` no longer creates a wrapper for every registration. A scope creates the wrapper of a service on the first resolution of its key. With 1000 registrations, starting a scope took about 140 µs before and now takes well under 1 µs.
  - Scope disposal no longer builds the disposal graph for every scope. It orders only the services that the scope created, along a plan that the container computes once. A scope request that starts a scope, resolves three services, and disposes the scope is about 6 times faster with 10 registrations and more than 500 times faster with 1000. The disposal order and the cleanup rules do not change.
  - A warm `get()` takes one map lookup instead of two.

- 696d4b8: A long chain that alternates `register*()` calls and `add*()` calls for one key no longer fails with TS2589 at about 95 pairs, if the services of that key have one common type.
- 35f8164: Documentation: the README and the agent skill no longer name package sizes or size budgets.
- 5e199fa: `undefined` in the key array of a class no longer compiles for an optional constructor parameter. The registration always threw an `InvalidServiceKeyError` for it. To skip an optional parameter, register a factory that passes `undefined` to the constructor. For the same reason, a key array with an optional element, such as `readonly ['log', 'clock'?]`, no longer compiles.
- 7bf53bc: Accept fixed keys that end in digits in any form, such as `"handler100"`, `"db00"` or `"version1.0"`. Before, these keys failed compilation. Reject open patterns that have a fixed part after the open part, such as `` `${number}px` ``, `` `cache:${string}:entry` `` or `` `${bigint}n` ``. Before, such a pattern compiled and added keys that were not registered.
- c1d3acf: A new lookup during a warm-up no longer makes the next disposal plan search the graph once for every lookup that creations made before. Only a lookup that lies on a cycle of the declared keys and all lookups together still needs that search, and the search stays inside that cycle. With 1,000 singletons that make 10 lookups each, the slowest scope disposal of the warm-up drops from about 320 ms to under 3 ms.
- 5e199fa: Document two limits of constructor types. For a generic class, only the last constructor overload is visible, unless you pass the class with a type argument, such as `Repository<User>`. TypeScript 5.2 does not check the key positions of a constructor with a rest element before a fixed one.
- 00c99be: Follow-ups for the cleanup with an abort signal and for the factory docs.

  - A service without cleanup work, for example one that was never resolved or whose value has no cleanup hook, no longer takes a slot of `maxAsyncDisposalConcurrency`. After an abort, such a service is no failure, also with a concurrency limit.
  - The README says that cleanup order sees a lookup that a factory makes before it returns.
  - `DisposalSignal`, the type of `DisposeAsyncOptions.signal`, is exported.

- 9c1235c: Resolve `disposeAsync()` at once when the cleanup hook of a Promise value calls it before its first `await`.

  - The README promised that a cleanup hook can call `disposeAsync()` of its own container or scope before its first `await`. For the hook of a value that an `async` factory created, the call waited for itself, and the disposal never finished.
  - Kizuna starts the hook of a Promise value after the Promise settles. The call from that start now resolves at once, as for the hook of a plain value. After an `await`, a hook still must not wait for `disposeAsync()` of its own container.
  - The same applies to the hook of a value that a factory returned after it called `disposeAsync()` of its own container. Kizuna now cleans up such a value in the turn of its registration, not at once, also when `maxAsyncDisposalConcurrency` delays that turn.
  - A hook still must not wait for `disposeAsync()` of another container whose hook waits for this disposal, for example of the root whose hook disposes the scope of the value. Kizuna cannot tell whether that hook waits, and a call that returned at once would report an unfinished cleanup as done.

- 1607d9b: Build an empty container without console output.

  - `build()` no longer writes a warning when the builder has no registrations. An empty container is valid.
  - The library source has no console calls. A lint rule keeps it that way.

- 128b137: Add a SemVer release process that keeps package versions and the changelog in sync.
- aac46e2: Correct a rejection that was reported twice, and three rare cases of the cleanup.

  - When a container closes and its pending Promise rejects, only its `DisposalError` reports the rejection. Before, a scope or a borrower that returned the same Promise from a factory reported it to the runtime too, which could end the process during the shutdown.
  - A rejection just before `disposeAsync()` is no longer lost when an alias passes the Promise on.
  - With `rootScopedServices: 'allow'`, the root cleans a singleton that uses an alias before the owner of the value. Before, the order was wrong when another scope looked up the same services in the opposite direction.
  - When an abort ends the wait of a scope for a pending Promise and the root closes, the cleanup hook of the late value does not start. Before, it ran and could use a singleton that was already closed.
  - A singleton Promise that stays pending no longer keeps the async dependencies and the containers of scopes in memory that ended with `dispose()`.

- a0f560e: Read a cleanup hook once during `disposeAsync()`.

  - To decide whether a cleanup needs a slot of `maxAsyncDisposalConcurrency`, Kizuna read the cleanup hook of a value, and the cleanup read it again. A hook behind a getter that returned it only on the first read was then never called.
  - A cached value now selects its cleanup hook once and uses that selection to schedule and to run the cleanup. A hook property that holds no function takes no slot. A hook property that throws when it is read becomes a failure of that service; the others still clean up.

- 88c707c: Documentation: the README shows the Kizuna logo.
- ce68022: A class whose constructor has a `readonly` rest parameter, such as `constructor(...loggers: readonly Logger[])`, can be registered. It failed to type-check before.
- 433f956: Fix the Vercel Edge, Next.js server action and TanStack Start recipes. They returned a Promise without `await`, so the scope was disposed while the work still ran. A pooled connection could go back to the pool in the middle of a transaction.
- d61cb1b: Documentation: the README and the agent skill no longer link to the feature evidence matrix, which is removed. The README now states three limits next to the feature that they belong to: TypeScript cannot tell two services with the same members apart, a singleton can still get a scoped value from a variable, and `runInScope()` has no time limit. It also explains the TypeScript message for a wrong factory parameter.
- cb549ab: `disposeAsync()` reports every rejection of a stored Promise that arrives after the disposal started. Before, a Promise that rejected while its cleanup still waited for a consumer or for a free slot of `maxAsyncDisposalConcurrency` left the cache, and its rejection was missing from the `DisposalError`. An alias that returns the stored Promise of another registration leaves that rejection to its owner: the disposal of the owner's container reports it once, and the alias does not report it.
- f28d29e: A failed resolution no longer hides a later rejection: when nothing else holds a cached `Promise` that the resolution received, the next `get()` returns a new one. A synchronous factory that looks up an `async` dependency with `get()` and then throws no longer leaves that `Promise` as an unhandled rejection.
- dfad4eb: Retry singleton and scoped factories after a cached Promise rejects.

  - Keep pending and fulfilled Promises cached.
  - Preserve each factory result or rejection through a lifecycle-owned Promise.
  - Normalize cached Promise-like values to a native Promise in types and at runtime.
  - Remove only the rejected Promise from its active lifecycle.
  - Invoke the failed factory again on the next resolution request.

- a1bedb6: Ship only the files that consumers can reach.

  - The package no longer contains the `dist/api/index.*` and `dist/core/index.*` bundles. The export map never published these paths. A deep import such as `@shirudo/kizuna/dist/core/index` worked only with resolvers that ignore the export map, and it now fails at runtime. Import from `@shirudo/kizuna` instead.
  - The package no longer contains declaration maps. They pointed to `src/` files that the package does not ship.
  - The packed tarball shrinks from about 306 KB to 160 KB, and the unpacked size from 1.5 MB to 748 KB. The root bundles and their source maps with embedded sources stay.

- d141ba4: A scope is cleaned up in the order of its own lookups, also when another scope looked up the same registrations in the opposite direction. Before, the shared plan kept the edge of the registration that comes first, and a scope with the other direction cleaned up a dependency before its consumer. A scope that the shared plan does not fit now builds its own plan at its disposal, with its own lookups right after the declared edges; other scopes keep using the shared plan. A scope that is disposed after its root keeps the plan that the root had at its release.
- fa9597e: Fix the `scopedStream` recipe. When the client cancelled while a read was pending, the scope was disposed before the producer's `finally` finished, so a cleanup such as a rollback could run on a connection that another request already used.

  The helper also passes an `AbortSignal` to the producer, waits for a pending read of an iterator that does not queue `return()`, logs a producer failure that happens after the cancellation, and disposes the scope when `produce` throws.

- fde162d: Fix the `scopedStream` recipe for a client that leaves before the response starts. Some server adapters then neither read nor cancel the body, so the scope stayed open and the shutdown timed out. The helper now takes the request `signal`, stops the producer when it aborts, and disposes the scope once. If the signal has already aborted, the helper creates no scope.

  The helper also takes `waitUntil`, so that Cloudflare Workers finish the cleanup after the response. It logs an error from the cleanup of the producer after a cancel.

  Correct the rule for streaming responses in the README, the guide, and the skill. A `finally` block in a generator does not run after an abort when the generator is sent with `.pipe(res)`, or when it never started. The guide and the skill show an example with `pipeline()`.

- ecd4b82: Document why `disposeAsync()` can wait for itself.

  - The README section "When `disposeAsync()` never settles" shows the two patterns that wait for themselves: an `async` factory or a cleanup hook that awaits `disposeAsync()` of its own container after an `await`. It also shows how to correct them.
  - ADR-014 records why Kizuna keeps these patterns as usage rules and does not detect them.

- bf581a6: Keep the `ServiceProvider` constructor token separate from the string key `"ServiceProvider"`. A user registration with that string key is no longer overwritten by provider self-resolution.
- d2ba89d: Let concurrent `disposeAsync()` calls wait for the running cleanup.

  - A `disposeAsync()` call while the cleanup of the container or scope still runs now waits for it and resolves or rejects with the same `DisposalError`. Before, it returned at once, before the cleanup had finished.
  - A disposal call after the cleanup has finished is still a no-op.
  - When a cleanup hook calls `disposeAsync()` of its own container or scope before its first `await`, the call still resolves at once.

- 5ab3b97: Fix the ownership and the cleanup order of shared values, and some errors at shutdown.

  - A service that uses an alias is cleaned up before the owner of the value. Before, the order was wrong when the creation of the alias did not look up the key of the owner.
  - The owner releases a value when its cleanup starts. If a creation used an object through a scope that ended, and then receives the same object from a pool again, it cleans the object up. Before, it counted as an alias, and nothing returned the object to the pool.
  - A singleton Promise that stays pending no longer keeps the values of ended scopes in memory.
  - An ignored rejection of a pending async service stays visible to the runtime after `dispose()`, as documented. Before, only a generic error of `dispose()` was visible.
  - `disposeAsync({ signal })` rejects with a `TypeError` for a value that is not an `AbortSignal`, before it closes the container. A second call can then still clean up.
  - `getAll()` returns transient values also when one of their factories closes the root, as `get()` does.
  - A root container with `rootScopedServices: 'allow'` orders its scoped values by its own lookups, as a scope does.
  - `get()` for a borrowed singleton throws a `ContainerDisposedError` when the borrower closes during the creation. Before, it returned the value.
  - `disposeAsync()` plans its cleanup faster for a scope with many services in a container with many singletons.

- 0c5b455: Return no value when a shutdown starts while the value is created.

  - A scoped factory that started the disposal of the root, for example with `root.dispose()` after it resolved a pool, still returned its value with the closed pool. The scope now throws a `ServiceResolutionError` whose cause is a `ContainerDisposedError`, for `get()` and `getAll()`. It keeps the value for its own cleanup.
  - A diagnostics listener that disposed the container while it received `SERVICE_CREATED` made the resolution return `undefined` or an object that was already cleaned up. The resolution now throws a `ContainerDisposedError`, and the disposal cleans the value up once.
  - A transient factory that disposes its own container or the root still gets its value, in a scope too: the caller owns a transient value.

- 87d630d: The server shutdown recipes state their limit: an upload or a response that is still in transfer can be cut at shutdown. The Express recipes no longer call `server.closeIdleConnections()` after the drain, because it could cut a response that the drain had just waited for. The NestJS recipe starts a deadline at the signal, because Nest runs its shutdown hook only after the connections have closed.
- e49a375: Keep cached services safe when disposal starts during resolution.

  - A scope leaves a singleton to its original owner even when an alias factory closes the scope or its Promise settles after synchronous disposal.
  - `getAll()` throws `ContainerDisposedError` if a later transient closes the resolving container while the group holds cached services. A failed lookup no longer changes cleanup order in other scopes.
  - Kizuna handles Promise rejections from discarded groups and aliases that shutdown prevents it from returning. A failed group lookup preserves rejection reporting for cached aliases returned by an earlier or later lookup.
  - If a `then` getter starts shutdown during creation, the owner still cleans up the resource. When this happens during dependency inspection, `disposeAsync()` waits for the consumer's cleanup before releasing the dependency.
  - A scope can still run `disposeAsync()` in dependency order after a factory looks up a dependency and closes the root. Previously, cleanup could skip the scope's hooks or release a connection too early.

- d749ee3: Reject interface registration key types that can represent more than one runtime value. This includes unions and open template-literal patterns. Use one fixed string literal as the key type.
- 6b39791: Restructure the packaged Kizuna skill for progressive disclosure.

  - `SKILL.md` now holds the core workflow, the registration and lifetime choices, the rules, and a table that routes each task to a reference. It shrinks from 697 to 144 lines.
  - The wrong and correct code pairs move to the new `references/common-mistakes.md`.
  - `references/registration-patterns.md` gains the borrowing example with an interface token and the builder inspection API. `references/lifecycle-guide.md` gains the `await using` example.

- 5794d01: Require the literal service key when an interface registration uses explicit type arguments. This prevents the provider registry from widening to every string key. An interface token carries the key: `registerSingletonInterface(LoggerToken, ConsoleLogger)` with `const LoggerToken = interfaceToken<ILogger>()('logger')`.
- 1cf0559: Return an instance of a registered class as it is, also when the class has a `then` method. Before, `registerSingleton()`, `registerScoped()`, `addSingleton()`, `addScoped()` and the interface form treated such an instance, for example a lazy query, as a Promise: `get()` returned a Promise instead of the instance that the type promises, and Kizuna called `then`, which ran the query. An instance of a registered class is now a plain value everywhere in Kizuna, also in another copy of the package. A constructor that returns a Promise, and a class that extends `Promise`, keep the Promise handling.
- 32e3414: - `ServiceContainerToken` is now the same symbol in all loaded copies of the package, for example the ESM and the CommonJS build. As a registered symbol, it cannot be a `WeakMap` key.
  - `getAll()` with a key that is not a string throws an `InvalidServiceKeyError`, as `get()` does. It converted the key before.
  - A factory error that cannot be converted to a string is now the `cause` of the `ServiceResolutionError`.
  - The `typescript` peer dependency is optional, so a JavaScript project does not install it.
- f510da7: Record the lookups of a transient factory for cleanup order.

  - Before, a singleton or scoped service that declared a transient key and looked the transient value up only after its own creation could be cleaned up after what the transient value used. For example, a pool that the transient factory looked up without declaring it closed before the outbox that held the transient client.
  - A transient factory that receives the container now records the keys that it resolves for its own registration when the creation succeeds, also inside the creation of another value. A consumer of the transient key is then cleaned before those keys.
  - A transient that receives its declared dependencies records nothing, because its keys are edges already.
  - A transient factory that receives the container takes about 10 to 20 ns longer per resolution.

- a1084fb: Let a consumer bundle drop the unused diagnostics code.

  - The internal no-op diagnostics reporter carries a pure annotation. Before, a bundle that used only `interfaceToken` or an error class still kept it.
  - A test and the package E2E workflow build a Vite consumer that imports only `interfaceToken`. They fail when the bundle keeps container, resolution, diagnostics, validation, or borrowing code, still imports the package, or grows beyond 1 KiB. The test uses the Vite version that the repository pins, and the E2E workflow uses the current Vite release.

- 181577e: The README states two limits of the type checks: a later `add*()` that widens a key is not checked against earlier consumers, and a factory alias of a registered thenable instance is typed `Promise` but returns the instance.
- 9997b64: Correct three types.

  - A factory with a key array compiles below more than 315 registered keys. Before, TypeScript 5.4 and newer reported `TS2590: Expression produces a union type that is too complex to represent`.
  - A root container fits a parameter of the type `ServiceContainer<Record<string, unknown>>`, as a scope does.
  - For a key that is not registered, the error of `get()` in TypeScript 7 names the registered keys.

- 2cf784d: A dependency that disposes the container during a resolution no longer leaves a resolved `async` argument as an unhandled rejection.
- c932734: If you upgrade from 0.0.15, read [Upgrade from 0.0.15](https://github.com/shi-rudo/kizuna/blob/main/docs/migrations/from-0.0.15.md). It lists the changes at runtime that TypeScript does not report.

  Also correct the framework examples of the agent skill for Express, Fastify, and TanStack Start, and describe two more points of the compatibility policy: corrected types, and the constructors of the error classes.

- 1e353e2: Leave a value that another service of the container holds to that service, also when a factory returns it after an `await`.

  - Before, a singleton or scoped factory that looked up another registration's value after an `await` and returned it became an owner of that value. A request scope then closed a shared singleton, and the root closed it again at shutdown.
  - Kizuna now compares the returned value, and the settled value of an `async` factory, with the values that the singleton, scoped, and borrowed services of the resolving container hold. A scope also compares it with the values that its root holds. Such a value is an alias, and only its owner cleans it up.
  - A value that the container does not hold yet still belongs to the registration that returns it. Within one container, the first registration that returns it owns it.

- 90bac2d: A factory with injected dependencies now types each value as possibly `undefined` when its key array has no fixed length, such as `string[]`. Before, `registerSingletonFactory('report', keys, (value) => value)` with `keys: string[]` typed `value` as present, but an empty array gave `undefined` at runtime. A tuple, an inline array and an `as const` array keep their exact parameter types. A fixed element before a rest element also keeps its type. This applies to every `register*Factory()` and `add*Factory()` method.
- e9bafdd: An ignored rejection of a singleton, scoped, or borrowed factory `Promise` is visible to the runtime again, as the README states. The alias detection no longer attaches a handler to the `Promise` that the caller receives.

  A resolution that fails before the factory receives its arguments observes the `Promise` values that it already resolved, so they do not end the process as unhandled rejections.

## 1.0.0-rc.20

### Patch Changes

- eb57582: Documentation: the README link to the streaming example works again. The README explains the ownership of shared values in shorter steps, names the one-key rule of `borrowSingletonFrom()`, and shows how a hand-written `ServiceContainer` declares `runInScope()`.
- aac46e2: Correct a rejection that was reported twice, and three rare cases of the cleanup.

  - When a container closes and its pending Promise rejects, only its `DisposalError` reports the rejection. Before, a scope or a borrower that returned the same Promise from a factory reported it to the runtime too, which could end the process during the shutdown.
  - A rejection just before `disposeAsync()` is no longer lost when an alias passes the Promise on.
  - With `rootScopedServices: 'allow'`, the root cleans a singleton that uses an alias before the owner of the value. Before, the order was wrong when another scope looked up the same services in the opposite direction.
  - When an abort ends the wait of a scope for a pending Promise and the root closes, the cleanup hook of the late value does not start. Before, it ran and could use a singleton that was already closed.
  - A singleton Promise that stays pending no longer keeps the async dependencies and the containers of scopes in memory that ended with `dispose()`.

## 1.0.0-rc.19

### Minor Changes

- db63b02: Add `runInScope(work)` to the container and to each scope.

  - It starts a scope, awaits the work, disposes the scope, and returns the result. The work can be sync or async.
  - If the work fails, the Promise rejects with the error of the work. A cleanup that also fails goes to the diagnostics listener as `UNAWAITED_CLEANUP_FAILED`. If only the cleanup fails, the Promise rejects with a `DisposalError`.
  - An object that implements the `ServiceContainer` interface by hand, for example a test double, now needs this method, with the return type `Promise<Awaited<T>>`.
  - The documentation explains when to use which way to dispose a scope or a container.

### Patch Changes

- 5e199fa: `borrowSingletonFrom()` and the interface registrations check their arguments more strictly.

  - A union of registered keys or tokens, such as `'primary' | 'replica'`, no longer compiles in `borrowSingletonFrom()`. The call borrows one key, but the registry type claimed all keys of the union. The error names this rule.
  - A union of tokens, or a token with the key type `string`, no longer compiles in `registerSingletonInterface()`, `registerScopedInterface()`, and `registerTransientInterface()`, for the same reason.
  - A source that is `null` or `undefined` throws a `SingletonBorrowError` with the reason `INCOMPATIBLE_SOURCE`. Before, it threw a `TypeError` without a code.

- 449ed2a: Test Kizuna on Bun `1.5.0` in CI, instead of Bun `1.4.4`. The README names the new version.
- f24c1df: CommonJS TypeScript projects can import the package with `module: node16` and `node18`, and with `nodenext` before TypeScript 5.8. Before, TypeScript reported TS1479, because the export map had only ES module declarations. The `require` condition now has its own declaration entry, `index.d.cts`. Both entries use the same declarations, so ES module and CommonJS files of one program can exchange containers and tokens.
- 449ed2a: Test Kizuna on Deno `2.9.8` in CI.

  - A CI job runs the test suite and the built package on Deno `2.9.8`, on Linux amd64. The code under test runs on Deno.
  - The README lists Deno `2.9.8` as a tested runtime. A test keeps the documented version and the CI version in sync.

- 5e199fa: Kizuna calls `diagnostics.listener` and `diagnostics.onListenerError` as methods of the options object. A class instance, or an object literal whose methods use `this`, now receives its events. Before, each call failed because `this` was `undefined`, and the events were lost.
- f28db0e: Documentation corrections:

  - The logging example for diagnostics keeps the reason of a failed cleanup. Before, pino wrote the `error` field as `{}`.
  - An interface token works with `get()`, not with `getAll()`.
  - The advice for `UNDECLARED_DEPENDENCY` names the case in which you must not declare the key: a singleton that reads a scoped value through its own scope.
  - The error reference lists all build options that `InvalidBuildOptionsError` reports.
  - The validation guide says that keys of `add*()` methods can form a cycle.
  - The skill describes one scope for each server function call in TanStack Start, and its lifetime, migration, and testing references are correct.
  - The `library_version` of the skill follows the package version.

- 5e199fa: Export the types `ServiceLifetime` and `DisposalMode`. A project that emits declarations can now export a function whose inferred type contains `DisposalFailure.lifetime`, the `lifetime` of a diagnostic event, or `ContainerDisposedEvent.mode`.

  Also export the member types of `ValidationIssue`: `InvalidServiceKeyIssue`, `DisposedRegistrationIssue`, `MissingDependencyIssue`, `CaptiveDependencyIssue`, and `CircularDependencyIssue`. A function that returns only one kind of issue has such a type.

- 5e199fa: An interface token in the key array of a factory gives the factory the service type of the token. Before, the value had the type `unknown`. This applies to all `register*Factory()` and `add*Factory()` methods.

  ```typescript
  builder.registerSingletonFactory("report", [Clock], (clock) => clock.now());
  ```

- d8178f1: Correct the cleanup of shared and late values in rare cases.

  - An alias of a value that one member of a multi-registration owns is cleaned before that member only. Before, the other members could lose their cleanup order.
  - A value whose factory disposes its own scope is cleaned once, also when a pending factory of the same scope returns it too.
  - A scope that passes on a pending Promise of its root no longer waits for it at its disposal, and no longer hides an ignored rejection of it.
  - A rejection that arrives while `disposeAsync()` waits for a consumer or a free slot goes to the `DisposalError`. Before, it could end the process first.
  - When an abort ends the wait for a scope and the root closes, a later rejection of a cached Promise goes to the diagnostics listener.
  - A pending singleton Promise also releases the values of ended scopes when a scoped factory returns that Promise.
  - The package no longer contains type files that its entry does not use.

- 35f8164: Documentation: the README and the agent skill no longer name package sizes or size budgets.
- 5e199fa: `undefined` in the key array of a class no longer compiles for an optional constructor parameter. The registration always threw an `InvalidServiceKeyError` for it. To skip an optional parameter, register a factory that passes `undefined` to the constructor. For the same reason, a key array with an optional element, such as `readonly ['log', 'clock'?]`, no longer compiles.
- 5e199fa: Document two limits of constructor types. For a generic class, only the last constructor overload is visible, unless you pass the class with a type argument, such as `Repository<User>`. TypeScript 5.2 does not check the key positions of a constructor with a rest element before a fixed one.
- 88c707c: Documentation: the README shows the Kizuna logo.
- d61cb1b: Documentation: the README and the agent skill no longer link to the feature evidence matrix, which is removed. The README now states three limits next to the feature that they belong to: TypeScript cannot tell two services with the same members apart, a singleton can still get a scoped value from a variable, and `runInScope()` has no time limit. It also explains the TypeScript message for a wrong factory parameter.
- fde162d: Fix the `scopedStream` recipe for a client that leaves before the response starts. Some server adapters then neither read nor cancel the body, so the scope stayed open and the shutdown timed out. The helper now takes the request `signal`, stops the producer when it aborts, and disposes the scope once. If the signal has already aborted, the helper creates no scope.

  The helper also takes `waitUntil`, so that Cloudflare Workers finish the cleanup after the response. It logs an error from the cleanup of the producer after a cancel.

  Correct the rule for streaming responses in the README, the guide, and the skill. A `finally` block in a generator does not run after an abort when the generator is sent with `.pipe(res)`, or when it never started. The guide and the skill show an example with `pipeline()`.

- 5ab3b97: Fix the ownership and the cleanup order of shared values, and some errors at shutdown.

  - A service that uses an alias is cleaned up before the owner of the value. Before, the order was wrong when the creation of the alias did not look up the key of the owner.
  - The owner releases a value when its cleanup starts. If a creation used an object through a scope that ended, and then receives the same object from a pool again, it cleans the object up. Before, it counted as an alias, and nothing returned the object to the pool.
  - A singleton Promise that stays pending no longer keeps the values of ended scopes in memory.
  - An ignored rejection of a pending async service stays visible to the runtime after `dispose()`, as documented. Before, only a generic error of `dispose()` was visible.
  - `disposeAsync({ signal })` rejects with a `TypeError` for a value that is not an `AbortSignal`, before it closes the container. A second call can then still clean up.
  - `getAll()` returns transient values also when one of their factories closes the root, as `get()` does.
  - A root container with `rootScopedServices: 'allow'` orders its scoped values by its own lookups, as a scope does.
  - `get()` for a borrowed singleton throws a `ContainerDisposedError` when the borrower closes during the creation. Before, it returned the value.
  - `disposeAsync()` plans its cleanup faster for a scope with many services in a container with many singletons.

## 1.0.0-rc.18

### Major Changes

- 6731272: Take the dependencies of a class registration as one key array, as the factory methods do: `registerScoped('userService', UserService, ['database', 'logger'])`. Before, the keys were separate arguments after the class.

  - This applies to `registerSingleton()`, `registerScoped()`, `registerTransient()`, their `*Interface()` variants, `addSingleton()`, `addScoped()`, and `addTransient()`.
  - The keys stay positional, and TypeScript checks them as before. The array is optional when the constructor needs no argument.
  - The old form does not compile. In JavaScript, it throws an `InvalidRegistrationError` at the registration.
  - Read the [migration](https://github.com/shi-rudo/kizuna/blob/main/docs/migrations/class-dependency-key-array.md) for a regular expression that changes most registrations.

### Patch Changes

- 190b1cc: Documentation: four README examples are corrected. The compile-time example registers the `Logger` that it needs, the environment example has the `smtp` setting that it reads, the `tsconfig.json` example works with TypeScript 7 and includes the `lib` entries that the types of Kizuna need, and the worker example names the `DataCloneError` that `postMessage()` throws for a container. Long sentences in the README are split into shorter ones, with the same meaning. The README and the skill no longer recommend a singleton for database clients in edge runtimes: Cloudflare Workers rejects an I/O object of another request, so register the client as scoped. Both also say that Vercel deprecated standalone Edge functions.
- 106b75e: A dependency key array with a hole, such as `[, 'config']`, throws an `InvalidServiceKeyError` at the registration, as an `undefined` key does. Before, `build()` reported a missing service `undefined`.

## 1.0.0-rc.17

### Patch Changes

- e285b54: A value that a consumer returns from a dependency `Promise` is cleaned up once, also when that `Promise` got its own `then` method after its creation.
- ac5a479: The README states the circular dependency guarantee correctly: only a singleton is detected through another container of the same root.
- 61afd57: Documentation: request recipes log a failed scope disposal instead of failing the response, middleware for all handlers comes before the routes, and the transaction example keeps the outcome of the work. The README describes optional services. Stale statements about `startScope()`, cleanup hooks, validation results and the bundle size are corrected.
- b421f55: Documentation: the README names the `rc` tag that installs the release candidate.
- 9558570: The README tells you to annotate the builder parameter of an `include()` module. Without the annotation, the compile time can double with each module.
- 696d4b8: A long chain that alternates `register*()` calls and `add*()` calls for one key no longer fails with TS2589 at about 95 pairs, if the services of that key have one common type.
- ce68022: A class whose constructor has a `readonly` rest parameter, such as `constructor(...loggers: readonly Logger[])`, can be registered. It failed to type-check before.
- 433f956: Fix the Vercel Edge, Next.js server action and TanStack Start recipes. They returned a Promise without `await`, so the scope was disposed while the work still ran. A pooled connection could go back to the pool in the middle of a transaction.
- f28d29e: A failed resolution no longer hides a later rejection: when nothing else holds a cached `Promise` that the resolution received, the next `get()` returns a new one. A synchronous factory that looks up an `async` dependency with `get()` and then throws no longer leaves that `Promise` as an unhandled rejection.
- fa9597e: Fix the `scopedStream` recipe. When the client cancelled while a read was pending, the scope was disposed before the producer's `finally` finished, so a cleanup such as a rollback could run on a connection that another request already used.

  The helper also passes an `AbortSignal` to the producer, waits for a pending read of an iterator that does not queue `return()`, logs a producer failure that happens after the cancellation, and disposes the scope when `produce` throws.

- 87d630d: The server shutdown recipes state their limit: an upload or a response that is still in transfer can be cut at shutdown. The Express recipes no longer call `server.closeIdleConnections()` after the drain, because it could cut a response that the drain had just waited for. The NestJS recipe starts a deadline at the signal, because Nest runs its shutdown hook only after the connections have closed.
- 32e3414: - `ServiceContainerToken` is now the same symbol in all loaded copies of the package, for example the ESM and the CommonJS build. As a registered symbol, it cannot be a `WeakMap` key.
  - `getAll()` with a key that is not a string throws an `InvalidServiceKeyError`, as `get()` does. It converted the key before.
  - A factory error that cannot be converted to a string is now the `cause` of the `ServiceResolutionError`.
  - The `typescript` peer dependency is optional, so a JavaScript project does not install it.
- 181577e: The README states two limits of the type checks: a later `add*()` that widens a key is not checked against earlier consumers, and a factory alias of a registered thenable instance is typed `Promise` but returns the instance.
- 2cf784d: A dependency that disposes the container during a resolution no longer leaves a resolved `async` argument as an unhandled rejection.
- e9bafdd: An ignored rejection of a singleton, scoped, or borrowed factory `Promise` is visible to the runtime again, as the README states. The alias detection no longer attaches a handler to the `Promise` that the caller receives.

  A resolution that fails before the factory receives its arguments observes the `Promise` values that it already resolved, so they do not end the process as unhandled rejections.

## 1.0.0-rc.16

### Major Changes

- 17c76f0: The root container rejects a scoped service by default.

  - Before, `root.get(scopedKey)`, a transient that the root resolved and that depended on a scoped service, and `root.getAll(key)` with a scoped member kept one scoped value in the root for its whole lifetime. Every caller of the root shared it, for example two background jobs shared one transaction, and the root released it only at shutdown.
  - These resolutions now throw a `ScopeRequiredError` (`code: "SCOPE_REQUIRED"`; `chain` ends with the scoped key, or with the multi-registration key for `getAll()`). The root caches nothing. Resolve scoped services from a scope that `startScope()` creates.
  - `build({ rootScopedServices: "allow" })` keeps the old behaviour. The default is `"reject"`.

### Minor Changes

- 6b44f93: `ContainerBuilder` has a new `include(module)` method for builder modules. A module is a function that receives a builder typed with the exact registry that it needs, registers its services, and returns that builder. `include()` runs the module and keeps the registrations above it in the registry type, so `get()` resolves the keys of the module and the keys above it. TypeScript reports a key that the module needs and the builder does not have with a matching type at the `include()` call. A key keeps its type from above. If the module needs or adds a service type that a multi-registration key above does not cover, `getAll()` returns the union of both types. Before, a module typed with an exact registry lost the other keys of the builder from its return type. Most registrations in a module that is generic over its registry still do not compile; with `include()` such a module is not needed. A module that is not a function or does not return the builder that it received throws the new `InvalidModuleError` (`INVALID_MODULE`).
- cfb5a77: The peer range of TypeScript is now `>=5.2.0`. The declarations use `Symbol.dispose` and `Symbol.asyncDispose`, which TypeScript knows from 5.2 on, so 5.0 and 5.1 could only compile them with `skipLibCheck`. The constructor registration methods also failed the declaration check with `A rest parameter must be of an array type` below TypeScript 5.4; they now check without `skipLibCheck` from 5.2 on, when `lib` includes `esnext`, or `es2022` and `esnext.disposable`. The inferred types do not change.
- c268465: Add the diagnostic event `UNDECLARED_DEPENDENCY` at the `warn` level. It reports a creation that resolved a key with a lookup of its own, while its registration does not declare that key. `build()` and `validate()` cannot check such a dependency. A root container and its scopes report each registration and key once, after a creation returned its value.

### Patch Changes

- 55788cc: Clean up what an aborted disposal leaves behind once it can run. After an abort, `disposeAsync({ signal })` still reports the services that it did not clean up as failures and does not wait for them. Before, the services below a consumer cleanup that it gave up on, and every cleanup that still waited for a slot of `maxAsyncDisposalConcurrency`, stayed open for good, so a request deadline on a scope disposal leaked a pooled connection each time. Now Kizuna starts them in the background, once their consumers settled or a slot frees, in dependency order and within the limit, and reports a failure as `UNAWAITED_CLEANUP_FAILED`. In a scope, these late cleanups do not start once the root started its disposal.
- 5eacaaf: Fix two regressions in alias ownership and cleanup order.

  - A scope that resolved a value of another scope during a creation no longer keeps it as held. If a pool later handed the same object to the scope's own registration, that registration treated it as an alias and never released it.
  - The observed edges of transient registrations now come after those of created values in the disposal plan. Before, a transient edge that was registered earlier could displace an older edge that closed a cycle with it, and reverse the cleanup order.

- 51d6eb3: A key array of a factory that names a key that is not registered above the registration now gives a type error that names it: `Key "database" is not registered above this registration`. Before, TypeScript reported an overload that did not fit, printed over the whole registry type. A constructor key that no registration above provides reports `Constructor parameter 0 needs a key registered above this registration with a matching type`. Valid registrations keep their inferred types and their key completions, and the runtime code does not change.
- 3bea6dd: Order a late value after its running lookups when a transient starts the disposal. Before, a transient that a singleton or scoped factory resolved could start `disposeAsync()` of its container. The late value of that factory was then cleaned up in parallel with what the transient had looked up, so its cleanup could use a closed pool. A plan that is built while a resolution step runs now counts the step's key and its lookups so far for the creation below it.
- 7bf53bc: Accept fixed keys that end in digits in any form, such as `"handler100"`, `"db00"` or `"version1.0"`. Before, these keys failed compilation. Reject open patterns that have a fixed part after the open part, such as `` `${number}px` ``, `` `cache:${string}:entry` `` or `` `${bigint}n` ``. Before, such a pattern compiled and added keys that were not registered.
- c1d3acf: A new lookup during a warm-up no longer makes the next disposal plan search the graph once for every lookup that creations made before. Only a lookup that lies on a cycle of the declared keys and all lookups together still needs that search, and the search stays inside that cycle. With 1,000 singletons that make 10 lookups each, the slowest scope disposal of the warm-up drops from about 320 ms to under 3 ms.
- d141ba4: A scope is cleaned up in the order of its own lookups, also when another scope looked up the same registrations in the opposite direction. Before, the shared plan kept the edge of the registration that comes first, and a scope with the other direction cleaned up a dependency before its consumer. A scope that the shared plan does not fit now builds its own plan at its disposal, with its own lookups right after the declared edges; other scopes keep using the shared plan. A scope that is disposed after its root keeps the plan that the root had at its release.
- 1cf0559: Return an instance of a registered class as it is, also when the class has a `then` method. Before, `registerSingleton()`, `registerScoped()`, `addSingleton()`, `addScoped()` and the interface form treated such an instance, for example a lazy query, as a Promise: `get()` returned a Promise instead of the instance that the type promises, and Kizuna called `then`, which ran the query. An instance of a registered class is now a plain value everywhere in Kizuna, also in another copy of the package. A constructor that returns a Promise, and a class that extends `Promise`, keep the Promise handling.
- f510da7: Record the lookups of a transient factory for cleanup order.

  - Before, a singleton or scoped service that declared a transient key and looked the transient value up only after its own creation could be cleaned up after what the transient value used. For example, a pool that the transient factory looked up without declaring it closed before the outbox that held the transient client.
  - A transient factory that receives the container now records the keys that it resolves for its own registration when the creation succeeds, also inside the creation of another value. A consumer of the transient key is then cleaned before those keys.
  - A transient that receives its declared dependencies records nothing, because its keys are edges already.
  - A transient factory that receives the container takes about 10 to 20 ns longer per resolution.

- 1e353e2: Leave a value that another service of the container holds to that service, also when a factory returns it after an `await`.

  - Before, a singleton or scoped factory that looked up another registration's value after an `await` and returned it became an owner of that value. A request scope then closed a shared singleton, and the root closed it again at shutdown.
  - Kizuna now compares the returned value, and the settled value of an `async` factory, with the values that the singleton, scoped, and borrowed services of the resolving container hold. A scope also compares it with the values that its root holds. Such a value is an alias, and only its owner cleans it up.
  - A value that the container does not hold yet still belongs to the registration that returns it. Within one container, the first registration that returns it owns it.

## 1.0.0-rc.15

### Patch Changes

- bb75c2c: Keep the value of an async factory when a `then` method of a Promise throws.

  - A singleton or scoped factory that returned a Promise could lose it when a `then` method threw while Kizuna inspected the Promise or one of the resolved dependencies. The resolution failed, a later rejection of the returned Promise reached the process as an unhandled rejection, and a fulfilled value was never cleaned up.
  - The returned Promise now goes to the caller as usual, and `dispose()` or `disposeAsync()` cleans up its value.
  - A factory Promise that settles to the value of such a dependency leaves that value to the dependency, which cleans it up once.
  - If the `then` method of the returned Promise itself throws, Kizuna cannot watch it for a rejection. A rejected Promise then stays cached: later requests get the same rejected Promise instead of calling the factory again, and `disposeAsync()` reports the rejection.

- cb549ab: `disposeAsync()` reports every rejection of a stored Promise that arrives after the disposal started. Before, a Promise that rejected while its cleanup still waited for a consumer or for a free slot of `maxAsyncDisposalConcurrency` left the cache, and its rejection was missing from the `DisposalError`. An alias that returns the stored Promise of another registration leaves that rejection to its owner: the disposal of the owner's container reports it once, and the alias does not report it.

## 1.0.0-rc.14

### Patch Changes

- e49a375: Keep cached services safe when disposal starts during resolution.

  - A scope leaves a singleton to its original owner even when an alias factory closes the scope or its Promise settles after synchronous disposal.
  - `getAll()` throws `ContainerDisposedError` if a later transient closes the resolving container while the group holds cached services. A failed lookup no longer changes cleanup order in other scopes.
  - Kizuna handles Promise rejections from discarded groups and aliases that shutdown prevents it from returning. A failed group lookup preserves rejection reporting for cached aliases returned by an earlier or later lookup.
  - If a `then` getter starts shutdown during creation, the owner still cleans up the resource. When this happens during dependency inspection, `disposeAsync()` waits for the consumer's cleanup before releasing the dependency.
  - A scope can still run `disposeAsync()` in dependency order after a factory looks up a dependency and closes the root. Previously, cleanup could skip the scope's hooks or release a connection too early.

## 1.0.0-rc.13

### Major Changes

- 9b92d0c: Throw `DisposalInProgressError` when `dispose()` runs while `disposeAsync()` still cleans up.

  - Before, such a `dispose()` call returned without an error. The caller could assume that all cleanup had finished, although `disposeAsync()` still ran.
  - Now it throws the new `DisposalInProgressError` (code `DISPOSAL_IN_PROGRESS`). Await the running `disposeAsync()` call instead.
  - A cleanup hook that calls `dispose()` before its first `await` gets no error. After that `await`, the call now fails the disposal: `disposeAsync()` rejects with a `DisposalError` that contains this error. Before, the call did nothing. A cleanup hook of the same container needs no disposal call.
  - A `dispose()` call after the cleanup finished stays a no-op, also from a diagnostics listener for `CONTAINER_DISPOSED`.

- 2c264ab: A scope stops resolving once its root starts its disposal, also for the services that it resolved before.

  - Before, such a scope only stopped creating new services. It still returned the scoped and transient values that it had created, although they could hold a singleton that the root had already disposed.
  - Now every `get()` and `getAll()` of a key in such a scope fails with a `ServiceResolutionError` whose cause is a `ContainerDisposedError`, as a first resolution already did. `startScope()` and `get(ServiceContainerToken)` of the scope throw the `ContainerDisposedError` itself.
  - The scope can still dispose its services with `dispose()` or `disposeAsync()`. At shutdown, let the running requests dispose their scopes before you dispose the root container.

- f075679: Resolve each singleton through the root container, and reject a scoped service in a singleton.

  - A singleton factory now receives the singleton resolver of the root container. Before, it received the container or scope that asked for the singleton first. A scope that resolved a singleton first then gave its own scoped values to the singleton, and the singleton kept them for all later scopes.
  - The singleton resolver rejects a scoped service with the new `CaptiveDependencyError` (code `CAPTIVE_DEPENDENCY`, field `chain`). The rule applies in both validation modes, for lookups that a factory does not declare, for a lookup after an `await`, through `ServiceContainerToken`, through a transient service that the singleton resolves, and when the singleton keeps the resolver and uses it later.
  - A singleton can start a scope for one operation with `startScope()` of its resolver, or it can receive the scoped value as a method parameter.
  - A factory that resolves its own singleton again, also through another container of the same root, now gets a `CircularDependencyError` before the factory runs a second time. Before, the factory could run twice, and the root kept only one of the two values.
  - `dispose()` and `disposeAsync()` on the parameter of a singleton factory now dispose the root container. Before, they disposed the scope that asked for the singleton first.
  - A scope no longer holds a service wrapper for a singleton. The disposal of a scope cannot close or clean a singleton.
  - `SERVICE_CREATED` reports `container: 'root'` for each singleton.

### Minor Changes

- f956111: Keep the process alive when the diagnostics listener throws.

  - Before, Kizuna threw a listener error again in a microtask. In Node.js and Bun, this uncaught error ended the process, so a failing log transport stopped the application.
  - Now Kizuna passes the error and its event to the new optional `diagnostics.onListenerError(error, event)` handler (type `DiagnosticListenerErrorHandler`). The same applies to the rejection of a Promise that the listener returns. Kizuna also discards an error or a rejection of the handler.
  - Without the handler, Kizuna discards the error. Before, a listener error was visible as an uncaught error; now it is silent. Set `onListenerError` to keep it observable. The handler runs inside Kizuna calls with the same limits as the listener.
  - `build()` rejects an `onListenerError` that is not a function with `InvalidBuildOptionsError` (option `diagnostics.onListenerError`).

- 788a158: Let `disposeAsync()` stop waiting when an abort signal aborts: `disposeAsync({ signal })`, with the new option type `DisposeAsyncOptions`.

  - Before, a factory Promise or a cleanup hook that never settled kept `disposeAsync()` waiting forever, so a shutdown could hang.
  - When the signal aborts, `disposeAsync()` gives each cleanup one more task to settle, then stops waiting for each cleanup and factory Promise that has not settled. Each of them becomes a failure with `signal.reason` in the `DisposalError`. A service with nothing left to clean up is no failure. The disposal goes on with the other services, and `maxAsyncDisposalConcurrency` still holds; a cleanup that still waits for a slot never starts and is a failure too.
  - After an abort, Kizuna starts no cleanup of a service whose consumer cleanup it stopped waiting for, also not of the services below it; they stay open and are failures with `signal.reason`. A dependency whose consumers settled still starts its cleanup. A cleanup that the disposal stopped waiting for can still run after `disposeAsync()` settled. The extra task is a 0 ms timer, so tests with fake timers advance the timers.
  - A cleanup that fails after the abort goes to the diagnostics listener as `UNAWAITED_CLEANUP_FAILED`.
  - A later call while the disposal runs can pass its own signal; it stops only its own wait and rejects with its `signal.reason`. Scopes and the singleton resolver accept the option too. Kizuna adds one abort listener per disposal and removes it at the end. Without a signal, nothing changes.

- 19f374f: Add a factory form that receives its dependencies. Pass an array of keys before the factory, for example `registerSingletonFactory('bookingService', ['bookingRepository', 'paymentGateway'], (repository, gateway) => new BookingService(repository, gateway))`.

  - The factory receives the resolved values in key order. It does not receive the container.
  - TypeScript gets each parameter type from its key. A multi-registration key gives an array, and a Promise factory value stays a Promise.
  - The keys are declared dependencies. `validate()` and `build()` report missing keys, cycles, and captive dependencies, and cleanup order uses the keys.
  - Every `register*Factory()` and `add*Factory()` method accepts the form. The form with the container stays unchanged.
  - In this form, a registration needs exactly one factory function after the key array. Otherwise it throws a `TypeError` at once, so a JavaScript call that mixes the two forms cannot drop keys.

- cd9f5ad: Order cleanup by the lookups that a factory makes while it creates its value.

  - While a singleton or scoped value is created, each key that its factory or constructor resolves becomes a dependency for the cleanup order, also through a transient service. Before, only declared keys counted. A factory that called `container.get('pool')` without declaring it could have its pool closed first by `dispose()`, and `disposeAsync()` cleaned both at once.
  - `disposeAsync()` still cleans independent services in parallel. Only a service that a creation looked up waits for its consumers.
  - Only a lookup that succeeds adds an edge. A factory can catch a failed lookup, and that lookup adds nothing.
  - Declared edges have priority. An observed edge that would close a cycle is dropped, so a lookup cannot undo a declared order.
  - Inside a layer, `dispose()` now cleans the value that was created last first. Before, registration order decided. A scope uses the creation order of its own values. The failures in the `DisposalError` of `dispose()` follow this cleanup order. `disposeAsync()` still lists its failures in registration order.
  - A lookup after an `await` in an `async` factory, or after the creation, adds no edge. Declare such a key after the factory, or inject it through the constructor.
  - A resolution outside a creation costs only one more length check. A resolution inside a creation also collects its keys in a small set.
  - A lookup counts for the creation that runs at that moment, also when other code makes it during that creation. When two observed edges would form a cycle, the edge of the registration that comes first in registration order stays.

- d59babe: Report a registration without a factory function with the new `InvalidRegistrationError` (code `INVALID_REGISTRATION`, field `key`).

  - Before, a factory registration without a factory, or with a factory that is not a function, threw a plain `Error` without a code. A key array followed by more than its factory threw a plain `TypeError`. A constructor registration without a class was accepted and failed only at resolution.
  - Each of these cases now throws `InvalidRegistrationError` at registration. It extends `TypeError`. TypeScript rejects these calls already; the check protects JavaScript callers and unsafe casts.
  - An invalid or repeated key is still reported first, with `InvalidServiceKeyError` or `RegistrationConflictError`.

### Patch Changes

- 86bd9ad: Leave the cleanup of a returned dependency to the registration that it came from.

  - A factory that returned the value of a dependency, for example `registerScopedFactory('db', ['pool'], (pool) => pool)` or a factory that returns `container.get('pool')`, gave the value two owners. A scope then closed the root singleton when it was disposed, and the root cleaned it up a second time. Two singletons that returned one value cleaned it up twice.
  - A cached value that is one of the singleton or scoped values its creation resolved is now an alias. The registration that the value came from cleans it up; the alias cleans up nothing. This also covers a borrowed singleton, a service of a multi-registration key, and an `async` singleton: the returned Promise and its settled value count.
  - A transient value has no other owner, so the registration that returns it still cleans it up.
  - A value that a factory gets in another way, for example a module-level object, still belongs to the registration that returns it. Each scope still releases such a value.

- fb79500: Test Kizuna on Bun `1.4.4` in CI.

  - A CI job runs the test suite on Bun `1.4.4`, on Linux amd64 and Linux arm64. The code under test runs on Bun.
  - The job also runs the built package on Bun: a container lifecycle with scopes and async cleanup hooks, the validation errors, and the ESM and CommonJS paths.
  - The README and the feature evidence matrix list Bun `1.4.4` as a tested runtime. A test keeps the documented version and the CI version in sync.

- 77229c1: Keep the observed cleanup order when a factory starts `disposeAsync()` of its own container.

  - A factory that looked up a pool and then started `disposeAsync()` of its container returned a late value, and the pool was cleaned up before that value. The disposal plan was built before the lookups of the running creation counted.
  - The plan now takes the lookups that running creations made so far, for that plan only. The late value is cleaned up before the pool, for singletons and scoped services. Failed lookups still add nothing, and a creation that fails keeps no edge for later scopes.

- 170b6b3: Align the API summary and the evidence matrix with observed lookups and the abort signal.

  - The README API summary shows `disposeAsync(options?: DisposeAsyncOptions)`.
  - The evidence matrix separates validation edges, which come only from declared keys, from cleanup order, which also uses the lookups that a creation makes before it returns.

- 00c99be: Follow-ups for the cleanup with an abort signal and for the factory docs.

  - A service without cleanup work, for example one that was never resolved or whose value has no cleanup hook, no longer takes a slot of `maxAsyncDisposalConcurrency`. After an abort, such a service is no failure, also with a concurrency limit.
  - The README and the skill reference no longer show a factory that returns the value of another registration. They say that a factory returns a new value: two registrations that own one value clean it up twice.
  - The README says that cleanup order sees a lookup that a factory makes before it returns.
  - `DisposalSignal`, the type of `DisposeAsyncOptions.signal`, is exported.

- 9c1235c: Resolve `disposeAsync()` at once when the cleanup hook of a Promise value calls it before its first `await`.

  - The README promised that a cleanup hook can call `disposeAsync()` of its own container or scope before its first `await`. For the hook of a value that an `async` factory created, the call waited for itself, and the disposal never finished.
  - Kizuna starts the hook of a Promise value after the Promise settles. The call from that start now resolves at once, as for the hook of a plain value. After an `await`, a hook still must not wait for `disposeAsync()` of its own container.
  - The same applies to the hook of a value that a factory returned after it called `disposeAsync()` of its own container. Kizuna now cleans up such a value in the turn of its registration, not at once, also when `maxAsyncDisposalConcurrency` delays that turn.
  - A hook still must not wait for `disposeAsync()` of another container whose hook waits for this disposal, for example of the root whose hook disposes the scope of the value. Kizuna cannot tell whether that hook waits, and a call that returned at once would report an unfinished cleanup as done.

- a0f560e: Read a cleanup hook once during `disposeAsync()`.

  - To decide whether a cleanup needs a slot of `maxAsyncDisposalConcurrency`, Kizuna read the cleanup hook of a value, and the cleanup read it again. A hook behind a getter that returned it only on the first read was then never called.
  - A cached value now selects its cleanup hook once and uses that selection to schedule and to run the cleanup. A hook property that holds no function takes no slot. A hook property that throws when it is read becomes a failure of that service; the others still clean up.

- 0c5b455: Return no value when a shutdown starts while the value is created.

  - A scoped factory that started the disposal of the root, for example with `root.dispose()` after it resolved a pool, still returned its value with the closed pool. The scope now throws a `ServiceResolutionError` whose cause is a `ContainerDisposedError`, for `get()` and `getAll()`. It keeps the value for its own cleanup.
  - A diagnostics listener that disposed the container while it received `SERVICE_CREATED` made the resolution return `undefined` or an object that was already cleaned up. The resolution now throws a `ContainerDisposedError`, and the disposal cleans the value up once.
  - A transient factory that disposes its own container or the root still gets its value, in a scope too: the caller owns a transient value.

- 90bac2d: A factory with injected dependencies now types each value as possibly `undefined` when its key array has no fixed length, such as `string[]`. Before, `registerSingletonFactory('report', keys, (value) => value)` with `keys: string[]` typed `value` as present, but an empty array gave `undefined` at runtime. A tuple, an inline array and an `as const` array keep their exact parameter types. A fixed element before a rest element also keeps its type. This applies to every `register*Factory()` and `add*Factory()` method.

## 1.0.0-rc.12

### Major Changes

- 7f3c155: Remove the deprecated aliases before 1.0.0.

  - `ServiceProviderToken` is removed. Use `ServiceContainerToken`. It holds the same symbol.
  - `TypeSafeServiceLocator` is removed. Use `ServiceContainer`.
  - `ContainerBuilder.count` is removed. Use `keyCount`, or `registrationCount` to count each `add*()` call.

### Patch Changes

- ecd4b82: Document why `disposeAsync()` can wait for itself.

  - The README section "When `disposeAsync()` never settles" shows the two patterns that wait for themselves: an `async` factory or a cleanup hook that awaits `disposeAsync()` of its own container after an `await`. It also shows how to correct them.
  - ADR-014 records why Kizuna keeps these patterns as usage rules and does not detect them.

## 1.0.0-rc.11

### Major Changes

- 19bc765: A cleanup hook that waits for `disposeAsync()` of its own container after an `await` no longer finishes.

  - `disposeAsync()` now waits for a running cleanup. A cleanup hook that awaits something and then awaits `disposeAsync()` of its own container or scope therefore waits for itself, and the disposal never settles. Before, that call returned at once.
  - Kizuna cannot detect this call without an asynchronous context. Call `disposeAsync()` before the first `await` of the hook, where it resolves at once, or do not call it from a cleanup hook.

### Minor Changes

- 519f44d: Add an optional limit for the async cleanups that run at once.

  - The build option `maxAsyncDisposalConcurrency` makes `disposeAsync()` run at most that many asynchronous cleanup hooks at once, also in scopes. It must be a positive integer; another value throws `InvalidBuildOptionsError`.
  - Without the option, every independent cleanup hook still starts at once.
  - A dependency still starts its cleanup only after its consumers.

### Patch Changes

- d2ba89d: Let concurrent `disposeAsync()` calls wait for the running cleanup.

  - A `disposeAsync()` call while the cleanup of the container or scope still runs now waits for it and resolves or rejects with the same `DisposalError`. Before, it returned at once, before the cleanup had finished.
  - A disposal call after the cleanup has finished is still a no-op.
  - When a cleanup hook calls `disposeAsync()` of its own container or scope before its first `await`, the call still resolves at once.

## 1.0.0-rc.10

### Major Changes

- 6f011d3: Report cleanup failures to callers without console output.

  - Attempt all owned cleanup before reporting errors.
  - Throw or reject with one public `DisposalError` that contains the original errors.
  - Extend the JavaScript `AggregateError` class for standard error handling.
  - Report Promise-based cleanup as invalid for sync `dispose()`.
  - Keep dependency cleanup active after a consumer cleanup fails.

- 23d4e27: Close a container before its disposal runs any cleanup.

  - `dispose()` and `disposeAsync()` close the container and its owned lifecycles first, including borrowed singletons. From then on, the container rejects resolution, also for a root singleton that a scope requests while the root disposes asynchronously.
  - A call on the disposed container throws `ContainerDisposedError`. A live container or scope that meets another disposed container throws `ServiceResolutionError` with the `ContainerDisposedError` as `cause`.
  - A singleton or scoped factory that disposes its own container no longer leaves its value behind. After `dispose()`, Kizuna runs the synchronous cleanup of the value, and a failure becomes the `cause`. After `disposeAsync()`, Kizuna runs the asynchronous cleanup in the normal disposal order: the registration waits for it before its declared dependencies are disposed, and a failure appears in the `DisposalError`. `disposeAsync()` does not wait for a Promise value from such a factory, so an `async` factory that calls `disposeAsync()` before its first `await` and then waits for it cannot block it.

- f7404a2: Support the maintained Node.js release lines and the current release.

  - `package.json` declares `"engines": { "node": ">=22.12.0" }`. Node.js 20 reached its end of life on 2026-04-30, and Kizuna no longer tests it.
  - CI tests Node.js `22.12.x`, `24.x`, and `26.x`. The package E2E workflow runs on Node.js 24.
  - A test keeps `engines`, the CI matrix, the workflows, and the documented versions in sync.

- 972f235: Limit the package root to supported consumer contracts and prevent typed registry drift.

  - Hide concrete providers, lifecycle implementations, wrappers, and legacy helper contracts.
  - Return the typed locator interface from `ServiceProviderToken`.
  - Require fixed literal keys for all factory registrations.
  - Remove `remove()` and `clear()` from `ContainerBuilder`.
  - Limit `isRegistered()` to string keys.
  - Document that async factories register Promise values without async resolution.

- e9dd30c: A scope stops creating services once its root starts its disposal.

  - A first resolution of a service in a scope now fails with a `ServiceResolutionError` whose cause is a `ContainerDisposedError` as soon as the root container starts `dispose()` or `disposeAsync()`. A shared singleton already failed this way. Before, such a scope still created scoped and transient services.
  - Services that the scope resolved before keep working, except shared singletons. A scope keeps working after its parent scope is disposed.
  - ADR-006 already required the application to dispose every scope before the root. At shutdown, stop accepting new requests and let the running requests dispose their scopes. Then dispose the root container. The README and the agent skill show this order for Express and NestJS.

- 7e93a4e: Separate single and multi-registration resolution.

  - `get()` resolves only keys from `register*()` and interface tokens. It rejects an `add*()` key at compile time and at runtime.
  - `getAll()` resolves only keys from `add*()`. It no longer wraps a single registration in an array.
  - Each runtime error names the correct method.
  - A constructor dependency on an `add*()` key still receives all services as an array.
  - The registry type marks an `add*()` key as `MultiRegistration<T>`, a new public type.
  - Add the builder properties `keyCount` and `registrationCount`. `count` becomes a deprecated alias of `keyCount`.

- 47293d0: Make dependency-graph validation deterministic and fail fast.

  - `validate()` now returns immutable `ValidationIssue` objects with stable codes and paths.
  - `ValidationIssue` now narrows required fields through its `code` property.
  - Each validation path includes structured segments that identify multi-registrations.
  - The legacy `path` value now comes from the structured path segments.
  - A dependency key must be a non-empty string.
  - `build()` now rejects missing, circular, and captive dependencies by default.
  - Use `build({ validation: 'deferred' })` only for a dynamic graph that needs runtime lookup errors.
  - Factory registrations now accept declared dependency keys after the factory.
  - Declared factory keys control graph validation and cleanup order.
  - Multi-registration errors now identify the applicable registration index.
  - `disableStrictParameterValidation()` no longer exists.
  - Kizuna no longer reads constructor source code or parameter names.
  - Validate large and dense graphs with iterative traversal instead of recursion.
  - Use traversal workspace that grows linearly for captive dependencies and independent cycles.
  - Validate immutable registration snapshots instead of lifecycle objects.

- 1f4ad8e: Throw typed errors with stable codes.

  - Add `ServiceNotRegisteredError`, `RegistrationKindError`, `ServiceResolutionError`, `ContainerDisposedError`, `RegistrationConflictError`, `BuilderAlreadyBuiltError`, `InvalidServiceKeyError`, and `SingletonBorrowError`. Each class has a literal `code` and the fields that a caller branches on.
  - Add the codes `CIRCULAR_DEPENDENCY` and `DISPOSAL_FAILED` to `CircularDependencyError` and `DisposalError`.
  - Export the types `RegistrationKind` and `SingletonBorrowFailureReason`.
  - A `ServiceResolutionError` holds the original error as its `cause`. Its message no longer contains `Failed to resolve instance:`.
  - `error.name` is the class name. `InvalidServiceKeyError` still extends `TypeError`.
  - `borrowSingletonFrom()` throws `SingletonBorrowError` for an incompatible source and an invalid reference instead of `TypeError`.

- 4f805d5: Add reusable interface tokens that carry an interface type and one fixed string
  key. Use tokens to register and resolve interface implementations without
  repeating interface, key, and constructor type arguments.

  Replace string interface registration arguments with tokens. Create a token with
  `interfaceToken<Service>()("service")`, pass it to an interface registration
  method, and resolve it with `container.get(token)` or `container.getAll(token)`.

  Type-check interface registration dependencies against registered service types
  and implementation constructor parameter positions.

  Require every public implementation constructor overload to return a service
  that is assignable to the token interface.

  Require TypeScript 5.0 or newer. Interface tokens use const type parameters to
  preserve literal service keys.

### Minor Changes

- fd70b63: Add `borrowSingletonFrom()` for selective, non-owning singleton imports.
  Require the source to be the root container that owns the singleton.
  Support borrowing across compatible ESM, CommonJS, and duplicate package copies.
  Emit declarations that work with TypeScript NodeNext module resolution.
  Type-check every TypeScript example.
  Correct examples that used unavailable APIs.
  Clarify that package builds do not emit example files.
- 241ba66: Use one set of container terms in the public API.

  - Add `ServiceContainer` as the type of the root container and every scope. Factories receive this type.
  - Add `ServiceContainerToken` to resolve the current container or scope.
  - Keep `TypeSafeServiceLocator` and `ServiceProviderToken` as deprecated aliases. `ServiceProviderToken` holds the same symbol as `ServiceContainerToken`.
  - Use the terms container, root container, scope, and factory in errors, JSDoc, and documentation.

- 9d3c0d8: Report diagnostic events to an optional listener.

  - `build({ diagnostics: { listener, level } })` passes typed events to the listener. Each event has a `code`, a `level`, and a `message`, so `listener: (event) => logger[event.level](event, event.message)` logs every event.
  - At the level `error`, the listener receives `UNAWAITED_CLEANUP_FAILED` for a cleanup failure that no caller waits for: the Promise value of a factory that disposed its own container with `disposeAsync()`, or an asynchronous cleanup that `dispose()` started. Before, Kizuna dropped these failures.
  - At the level `debug`, it also receives `CONTAINER_BUILT`, `SCOPE_STARTED`, `CONTAINER_DISPOSED`, and `SERVICE_CREATED` (each value that a lifecycle created, with its resolution path).
  - Scopes report to the listener of their root container. Without the option, Kizuna reports nothing and still never writes to the console.
  - New public types: `DiagnosticsOptions`, `DiagnosticListener`, `DiagnosticLevel`, `DiagnosticEvent`, `DiagnosticContainerKind`, and one type per event.
  - `build()` checks its options at runtime and throws the new `InvalidBuildOptionsError` (code `INVALID_BUILD_OPTIONS`, fields `option` and `value`) for options or a `diagnostics` option that is not a plain object, an unsupported `validation` mode, a `diagnostics.listener` that is not a function, or an unsupported `diagnostics.level`. Only `undefined` selects a default; `null` is an unsupported value. TypeScript already rejects these values. Before, JavaScript code that passed an unknown `validation` mode got eager validation without an error.

- 003f3ff: Report transient values that Kizuna never cleans up.

  - Add the diagnostic level `warn` between `error` and `debug`, and make it the default. A listener without a `level` receives `error` and `warn` events. Pass `level: 'error'` to receive only failures.
  - Add the `DISPOSABLE_TRANSIENT` event at the level `warn`. It reports a transient registration that created a value with `[Symbol.asyncDispose]`, `[Symbol.dispose]`, or `dispose()`. A root container and its scopes report each key once.
  - The event does not inspect the Promise of a transient `async` factory, because a handler on it would hide a rejection that the caller ignores. Register an `async` resource that needs cleanup as scoped or singleton.
  - A listener that calls `logger[event.level]` needs a logger with a `warn` method.
  - Export the `DisposableTransientEvent` type.

### Patch Changes

- 4868604: Resolve a cached service without a per-call allocation.

  - A warm `get()` allocated a closure and a request object. It now allocates nothing. In the benchmarks, a warm resolution takes 12 to 28 % less time, and `getAll()` 14 to 17 % less.

- 1db50f7: Resolve deep dependency chains without a quadratic cycle check.

  - The runtime cycle check searched the resolution stack linearly at every step, so a chain of depth d cost O(d²) comparisons. A stack deeper than 16 keys now uses a set and answers in constant time. Shallow resolutions keep the linear scan, which is faster for them.
  - `CircularDependencyError` keeps its full chain, and `SERVICE_CREATED` keeps its path.

- 65f96c1: Dispose consumers before their declared dependencies.

  - Use the same dependency graph for sync and async cleanup.
  - Wait for all async consumers before a dependency cleanup starts.
  - Include every service under a multi-registration key.
  - Keep registration order within each sync disposal layer.
  - Let independent async branches proceed when their own consumers settle.

- 0d4d6d5: Dispose the resolved values of singleton and scoped Promise factories.

  - Make `disposeAsync()` wait for each stored Promise before cleanup.
  - Report a Promise that rejects after disposal starts as a cleanup failure.
  - Report Promise-value cleanup as asynchronous when callers use `dispose()`.

- 3433f0d: Dispose singleton and scoped function values when they implement a supported cleanup hook.
- b8f6185: Document that a failed resolution does not clean up transient values.

  - If an entry of `getAll()` fails, the transient values of the earlier entries go to no caller and Kizuna does not dispose them.
  - The same applies to the transient constructor dependencies of a service that fails.
  - A transient factory can return a shared value, so Kizuna leaves these values alone. Register a service that needs cleanup as singleton or scoped.

- f6879c8: Resolve a multi-registration key without a callback for each call.

  - `getAll()` and a constructor dependency on a multi-registration key fill an array of the final length in a loop instead of calling `map()` with a closure. In the benchmarks, this takes 12 to 16 % less time.
  - Each `getAll()` call still returns a new array that the caller can change. The README now states this.

- 5b587a2: Resolve the dependencies of a service only when its lifecycle creates a value.

  - A cached singleton or scoped service no longer resolves its constructor dependencies again on each `get()`. Before, every call created its transient dependencies anew and dropped them without cleanup.
  - A lifecycle that the container closed for disposal rejects the resolution before it resolves any dependency.
  - `dispose()` and `disposeAsync()` also close transient registrations before any cleanup runs. If a dependency calls `dispose()` or `disposeAsync()` of the container, the service is not created and the resolution throws `ContainerDisposedError`.

- 8f04385: Start scopes in constant time.

  - `startScope()` no longer creates a wrapper for every registration. A scope creates the wrapper of a service on the first resolution of its key. With 1000 registrations, starting a scope took about 140 µs before and now takes well under 1 µs.
  - Scope disposal no longer builds the disposal graph for every scope. It orders only the services that the scope created, along a plan that the container computes once. A scope request that starts a scope, resolves three services, and disposes the scope is about 6 times faster with 10 registrations and more than 500 times faster with 1000. The disposal order and the cleanup rules do not change.
  - A warm `get()` takes one map lookup instead of two.

- 1607d9b: Build an empty container without console output.

  - `build()` no longer writes a warning when the builder has no registrations. An empty container is valid.
  - The library source has no console calls. A lint rule keeps it that way.

- dfad4eb: Retry singleton and scoped factories after a cached Promise rejects.

  - Keep pending and fulfilled Promises cached.
  - Preserve each factory result or rejection through a lifecycle-owned Promise.
  - Normalize cached Promise-like values to a native Promise in types and at runtime.
  - Remove only the rejected Promise from its active lifecycle.
  - Invoke the failed factory again on the next resolution request.

- a1bedb6: Ship only the files that consumers can reach.

  - The package no longer contains the `dist/api/index.*` and `dist/core/index.*` bundles. The export map never published these paths. A deep import such as `@shirudo/kizuna/dist/core/index` worked only with resolvers that ignore the export map, and it now fails at runtime. Import from `@shirudo/kizuna` instead.
  - The package no longer contains declaration maps. They pointed to `src/` files that the package does not ship.
  - The packed tarball shrinks from about 306 KB to 160 KB, and the unpacked size from 1.5 MB to 748 KB. The root bundles and their source maps with embedded sources stay.

- 6b39791: Restructure the packaged Kizuna skill for progressive disclosure.

  - `SKILL.md` now holds the core workflow, the registration and lifetime choices, the rules, and a table that routes each task to a reference. It shrinks from 697 to 144 lines.
  - The wrong and correct code pairs move to the new `references/common-mistakes.md`.
  - `references/registration-patterns.md` gains the borrowing example with an interface token and the builder inspection API. `references/lifecycle-guide.md` gains the `await using` example.

- a1084fb: Let a consumer bundle drop the unused diagnostics code.

  - The internal no-op diagnostics reporter carries a pure annotation. Before, a bundle that used only `interfaceToken` or an error class still kept it.
  - A test and the package E2E workflow build a Vite consumer that imports only `interfaceToken`. They fail when the bundle keeps container, resolution, diagnostics, validation, or borrowing code, still imports the package, or grows beyond 1 KiB. The test uses the Vite version that the repository pins, and the E2E workflow uses the current Vite release.

## 1.0.0-rc.9

### Major Changes

- c06177b: Type-check concrete constructor dependency keys against registered service types and constructor parameter positions. Register each dependency before its consumer.

  Fix keys whose service type does not match the parameter at the same position. Remove missing or additional keys.

  The second generic argument now represents the constructor type. Remove explicit instance-type arguments, or replace them with `typeof Service`.

  Require one fixed string literal for each concrete constructor registration key. Reject broad strings, unions, and open template patterns.

  Prevent a root builder from declaring services that do not exist in its runtime registry.

  Check public constructor overloads without a fixed library limit. Accept each declared parameter tuple and preserve different result types as a union.

## 1.0.0-rc.8

### Major Changes

- 73c153e: Remove arbitrary constructor tokens from `get()`. Resolve registered services
  through their string keys. Use `get(ServiceProviderToken)` for the one explicit
  infrastructure-token lookup. Replace existing `get(ServiceProvider)` calls with
  the new symbol token.

## 1.0.0-rc.7

### Patch Changes

- bf581a6: Keep the `ServiceProvider` constructor token separate from the string key `"ServiceProvider"`. A user registration with that string key is no longer overwritten by provider self-resolution.

## 1.0.0-rc.6

### Patch Changes

- d749ee3: Reject interface registration key types that can represent more than one runtime value. This includes unions and open template-literal patterns. Use one fixed string literal as the key type.

## 1.0.0-rc.5

### Patch Changes

- 5794d01: Require the literal service key when an interface registration uses explicit type arguments. This prevents the provider registry from widening to every string key. Update calls such as `registerSingletonInterface<ILogger>('logger', ConsoleLogger)` to `registerSingletonInterface<ILogger, 'logger'>('logger', ConsoleLogger)`.

## 1.0.0-rc.4

### Patch Changes

- 128b137: Add a SemVer release process that keeps package versions and the changelog in sync.

## [1.0.0-rc.3] - 2026-07-04

### Changed (behavior)

- **Duplicate `register*()` keys now throw.** Registering the same key twice
  previously logged a warning and silently overwrote the first registration,
  while the inferred type registry still claimed both types. It now throws an
  error. To replace a registration, call `remove(key)` first and register
  again. Appending multiple services under one key via `add*()` is unaffected.
- **`add*()` methods now validate keys.** Empty or whitespace-only keys were
  previously accepted by `addSingleton()`, `addScoped()`, `addTransient()` and
  their factory variants. They now throw, matching the `register*()` methods.

### Removed

- The unused public API surface has been pruned ahead of 1.0:
  `Constructor<T>` (type), `PendingService` and `ServiceRegistration`
  (interfaces), and `TypeSafeRegistrar.useInstance()`. None of these were
  reachable through the container builder.
- The undocumented `patch` constructor parameter of the container builder,
  which mutated the `name` property of functions in a passed namespace object.
- The accidentally published `intent` bin entry, which installed a broken
  global command for every consumer of the package.

### Added

- `sideEffects: false` in `package.json`, enabling better tree-shaking in
  consuming bundlers.
- `CircularDependencyError` is now exported. It carries the full resolution
  chain (`error.chain`) and a readable message such as
  `Circular dependency detected: a -> b -> a`.
- `validate()` now reports captive dependencies: a singleton depending on a
  scoped service would capture the scoped instance beyond its scope's
  lifetime and use it after the scope is disposed.

### Fixed

- Resolving a dependency cycle at runtime now fails fast with
  `CircularDependencyError` instead of recursing until the call stack
  overflows with an unreadable nested error message.
- `validate()` no longer reports phantom cycles for services that merely
  depend on a member of a real cycle.
- Synchronous `dispose()` now honors `[Symbol.dispose]` (previously only a
  plain `dispose()` method was invoked, so TC39-only resources leaked). As a
  last resort, `[Symbol.asyncDispose]` is invoked fire-and-forget from the
  sync path; use `disposeAsync()` to await it properly.
- Resolution errors now preserve the original error via `Error.cause`, so the
  failing constructor or factory keeps its stack trace.
- `jsr.json` version is synced with `package.json` (now guarded by a test).
- Outdated JSDoc examples that referenced a pre-1.0 registration API, and
  JSDoc snippets quoting error messages that differ from the actual ones.
- Documented that factories must be synchronous: a Promise-returning factory
  is cached as-is and its resolved value is never disposed by the container.
- Development-mode detection no longer requires Node.js type definitions
  (`process` is read via `globalThis`); runtime behavior is unchanged.

## [1.0.0-rc.2] and earlier

Older releases predate this changelog.
