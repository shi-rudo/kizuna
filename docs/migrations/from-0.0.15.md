# Upgrade from 0.0.15

Version 1.0.0 changes how you register services and what the container does at
runtime. TypeScript reports most changes in registrations. It does not report the
runtime changes, so read that section first.

You need Node.js 22.12 or newer, and TypeScript 5.2 or newer if you use TypeScript.
Version 0.0.15 declared no minimum.

## Changes at runtime

| 0.0.15 | 1.0.0 |
| --- | --- |
| `container.get()` on the root container creates a scoped service. | It throws a `ScopeRequiredError`. Create a scope with `startScope()` and resolve the service there. |
| `dispose()` of the root container does not clean up singletons. | It runs the cleanup hook of each singleton that the container created. Remove your own cleanup of these services, or it runs twice. |
| A failed cleanup only prints a warning. | `dispose()` throws a `DisposalError` after it has tried each cleanup. |
| `build()` does not check the registrations. | It throws a `ContainerValidationError` for a missing, circular, or captive dependency. A captive dependency is a scoped service that a singleton uses. |
| `validate()` returns strings and compares parameter names. | It returns objects with a `code` and a `message`, and does not compare names. |
| A second registration of a key replaces the first one and prints a warning. | It throws a `RegistrationConflictError`. |

A service with an async cleanup hook needs `await container.disposeAsync()`. `dispose()`
cannot wait for the hook and throws.

## Changes in registrations

| 0.0.15 | 1.0.0 | Guide |
| --- | --- | --- |
| `registerSingleton('db', Db, 'logger')` | `registerSingleton('db', Db, ['logger'])` | [Key array](./class-dependency-key-array.md) |
| `registerSingletonInterface<IDb>('db', Db, 'logger')` | `registerSingletonInterface(DbToken, Db, ['logger'])` with `const DbToken = interfaceToken<IDb>()('db')` | [Interface tokens](./typed-interface-dependencies.md) |
| Dependency keys in any order | Each key must fit the constructor parameter at its position | [Constructor dependencies](./typed-constructor-dependencies.md) |
| `remove()`, `clear()`, `disableStrictParameterValidation()` | Removed | [Public API](./public-api-hardening.md) |
| `container.get(Database)` with a class | `container.get('db')` with the string key | [Public API](./public-api-hardening.md) |
| `builder.count` | `builder.keyCount` | |
| The type `TypeSafeServiceLocator` | `ServiceContainer`, or `RootServiceContainer` for the result of `build()` | [Public API](./public-api-hardening.md) |
