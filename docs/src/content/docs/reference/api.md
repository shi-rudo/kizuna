---
title: API
description: The builder, the containers, the interface token, and all package exports.
---

## Terms

- **Container**: an object that resolves registered services. The
  `ServiceContainer` type describes it.
- **Root container**: the container that `build()` returns. It owns its
  singleton registrations and can lend them. By default, it rejects scoped
  services. Its type is `RootServiceContainer`.
- **Scope**: a container that `startScope()` returns. It creates its own scoped
  instances and uses the singletons of its root container.
- **Factory**: a function that creates a service. With an array of dependency keys, it
  receives the resolved values. Without it, it receives a container: a singleton factory
  gets the singleton resolver of the root, and each other factory gets the container that
  resolves the service.

## interfaceToken

Creates a reusable token that carries an interface type and one fixed string key:

```typescript
const EmailService = interfaceToken<IEmailService>()('EmailService');
```

Pass the token to an interface registration method, `container.get()`,
`borrowSingletonFrom()`, or the key array of a constructor or a factory. A token holds
one registration, so `add*()` methods and `container.getAll()` do not accept it. For
several implementations, use a string key.

## ContainerBuilder

The main class for configuring your dependency injection container.

Each registration method returns the same builder, with the registry type
extended. Do not create two variants from one builder. Read
[Variants of one base configuration](/kizuna/guides/modules-and-containers/#variants-of-one-base-configuration).

### Registration methods

The class and interface methods take the dependency keys as one array after the
class, for example `registerScoped('userService', UserService, ['db', 'logger'])`.

```typescript
// Singleton lifetime
.registerSingleton<K, TCtor>(key: LiteralServiceKey<K>, serviceType: TCtor, ...dependencies: DependencyArguments<TRegistry, ConstructorParameterTuples<TCtor>>)
.registerSingletonInterface<TToken extends InterfaceToken<unknown, string>, TCtor extends ServiceConstructor>(token: TToken, implementationType: InterfaceImplementationConstructor<InterfaceTokenService<TToken>, TCtor>, ...dependencies: DependencyArguments<TRegistry, ConstructorParameterTuples<TCtor>>)
.registerSingletonFactory<K, const TKeys, T>(key: LiteralServiceKey<K>, dependencies: TKeys, factory: (...values: InjectedValues<TRegistry, TKeys>) => T)
.registerSingletonFactory<K, T>(key: LiteralServiceKey<K>, factory: (container: ServiceContainer<TRegistry>) => T, ...dependencies: Array<keyof TRegistry & string>)

// Scoped lifetime (one instance per scope)
.registerScoped<K, TCtor>(key: LiteralServiceKey<K>, serviceType: TCtor, ...dependencies: DependencyArguments<TRegistry, ConstructorParameterTuples<TCtor>>)
.registerScopedInterface<TToken extends InterfaceToken<unknown, string>, TCtor extends ServiceConstructor>(token: TToken, implementationType: InterfaceImplementationConstructor<InterfaceTokenService<TToken>, TCtor>, ...dependencies: DependencyArguments<TRegistry, ConstructorParameterTuples<TCtor>>)
.registerScopedFactory<K, const TKeys, T>(key: LiteralServiceKey<K>, dependencies: TKeys, factory: (...values: InjectedValues<TRegistry, TKeys>) => T)
.registerScopedFactory<K, T>(key: LiteralServiceKey<K>, factory: (container: ServiceContainer<TRegistry>) => T, ...dependencies: Array<keyof TRegistry & string>)

// Transient lifetime (new instance every time)
.registerTransient<K, TCtor>(key: LiteralServiceKey<K>, serviceType: TCtor, ...dependencies: DependencyArguments<TRegistry, ConstructorParameterTuples<TCtor>>)
.registerTransientInterface<TToken extends InterfaceToken<unknown, string>, TCtor extends ServiceConstructor>(token: TToken, implementationType: InterfaceImplementationConstructor<InterfaceTokenService<TToken>, TCtor>, ...dependencies: DependencyArguments<TRegistry, ConstructorParameterTuples<TCtor>>)
.registerTransientFactory<K, const TKeys, T>(key: LiteralServiceKey<K>, dependencies: TKeys, factory: (...values: InjectedValues<TRegistry, TKeys>) => T)
.registerTransientFactory<K, T>(key: LiteralServiceKey<K>, factory: (container: ServiceContainer<TRegistry>) => T, ...dependencies: Array<keyof TRegistry & string>)
```

`LiteralServiceKey`, `InterfaceTokenService`, `InterfaceImplementationConstructor`, `ConstructorParameterTuples`, `DependencyArguments`, and `InjectedValues` are internal types. The builder infers them from each call. `DependencyArguments` is one array of keys, or no argument when the constructor needs none. `InjectedValues` maps each key in `TKeys` to the value that a constructor dependency on that key receives. For a rest element or a key array without a fixed length, the value type also includes `undefined`.

### Methods for multiple implementations

Read [Multiple implementations](/kizuna/guides/multiple-implementations/).

```typescript
// Append services under a shared key (resolved via getAll())
.addSingleton<K, TCtor>(key: LiteralServiceKey<K>, serviceType: TCtor, ...dependencies: DependencyArguments<TRegistry, ConstructorParameterTuples<TCtor>>)
.addScoped<K, TCtor>(key: LiteralServiceKey<K>, serviceType: TCtor, ...dependencies: DependencyArguments<TRegistry, ConstructorParameterTuples<TCtor>>)
.addTransient<K, TCtor>(key: LiteralServiceKey<K>, serviceType: TCtor, ...dependencies: DependencyArguments<TRegistry, ConstructorParameterTuples<TCtor>>)
.addSingletonFactory<K, const TKeys, T>(key: LiteralServiceKey<K>, dependencies: TKeys, factory: (...values: InjectedValues<TRegistry, TKeys>) => T)
.addSingletonFactory<K, T>(key: LiteralServiceKey<K>, factory: (container: ServiceContainer<TRegistry>) => T, ...dependencies: Array<keyof TRegistry & string>)
.addScopedFactory<K, const TKeys, T>(key: LiteralServiceKey<K>, dependencies: TKeys, factory: (...values: InjectedValues<TRegistry, TKeys>) => T)
.addScopedFactory<K, T>(key: LiteralServiceKey<K>, factory: (container: ServiceContainer<TRegistry>) => T, ...dependencies: Array<keyof TRegistry & string>)
.addTransientFactory<K, const TKeys, T>(key: LiteralServiceKey<K>, dependencies: TKeys, factory: (...values: InjectedValues<TRegistry, TKeys>) => T)
.addTransientFactory<K, T>(key: LiteralServiceKey<K>, factory: (container: ServiceContainer<TRegistry>) => T, ...dependencies: Array<keyof TRegistry & string>)
```

### Borrowed singletons

```typescript
.borrowSingletonFrom<TSourceRegistry, K>(source: RootServiceContainer<TSourceRegistry>, key: K)
.borrowSingletonFrom<TSourceRegistry, TToken>(source: RootServiceContainer<TSourceRegistry>, token: TToken)
```

The source must be the root container that registered and owns the singleton.
Scopes and borrowers cannot lend a registration.

### Modules

```typescript
.include<TModuleRegistry>(module: (builder: ContainerBuilder<TRegistry>) => ContainerBuilder<TModuleRegistry>)
```

The returned builder has the registry above and the new keys of the module.
Read [Modules](/kizuna/guides/modules-and-containers/#modules).

### Scope values

```typescript
.declareScopeValue<TToken>(token: TToken) // Each scope receives the value in startScope({ values })
```

Read [Pass values to a scope](/kizuna/guides/scopes/#pass-values-to-a-scope).

### Build and inspect

```typescript
.build(options?: ContainerBuildOptions): RootServiceContainer<TRegistry> // { validation?, diagnostics?, maxAsyncDisposalConcurrency?, rootScopedServices? }
.validate(): readonly ValidationIssue[]                // Validate the dependency graph
.keyCount: number                                      // Number of registered keys (a multi-registration key counts once)
.registrationCount: number                             // Number of registrations (each add*() call counts)
.isRegistered(key: string): boolean                    // Check if service is registered
.getRegisteredServiceNames(): string[]                 // List all registered keys
```

## RootServiceContainer and ServiceContainer

`build()` returns a `RootServiceContainer`. This type can lend owned singletons.
`startScope()` returns a `ServiceContainer`. A scope cannot lend services.

```typescript
interface RootServiceContainer<TRegistry>
  extends ServiceContainer<TRegistry> {}

interface ServiceContainer<TRegistry> {
  // K: a key from register*() or an interface token
  get<K extends keyof TRegistry>(key: K): TRegistry[K];                  // Resolve one service
  get(token: typeof ServiceContainerToken): ServiceContainer<TRegistry>; // Get the current container
  // K: a key from add*(); TRegistry[K] is MultiRegistration<T>
  getAll<K extends keyof TRegistry>(key: K): T[];                        // Resolve all services of the key
  // options: required when the builder declared scope values
  startScope(options?: ScopeOptions<TRegistry>): ServiceContainer<TRegistry>; // Create new scope
  runInScope<T>(work: (scope: ServiceContainer<TRegistry>) => T, options?: ScopeOptions<TRegistry>): Promise<Awaited<T>>; // Run work in a new scope, then dispose it
  dispose(): void;                                            // Synchronous cleanup
  disposeAsync(options?: DisposeAsyncOptions): Promise<void>; // Await async cleanup; options.signal stops the wait
  [Symbol.dispose](): void;                                   // TC39 `using` syntax
  [Symbol.asyncDispose](): Promise<void>;                     // TC39 `await using` syntax
}
```

Disposal attempts all cleanup operations before it reports failures. The sync
API throws one `DisposalError`. The async API rejects with one `DisposalError`
after all cleanup operations settle. The resource-management symbols use the
same behavior.

`ServiceContainerToken` is an explicit infrastructure token. Calling
`container.get(ServiceContainerToken)` returns the current root container or
scope. This symbol token is separate from string keys such as
`"ServiceContainer"` or `"ServiceProvider"`. Those strings remain available for
normal user registrations. Other constructors are not resolution keys. Resolve
registered services through their string keys.

### Typing helper functions

Give a helper function the exact registry that it needs. A container with more
registrations is assignable to this type:

```typescript
function useLogger(container: ServiceContainer<{ logger: Logger }>) {
  return container.get('logger');
}

function runPlugins(container: ServiceContainer<{ plugins: MultiRegistration<Plugin> }>) {
  return container.getAll('plugins');
}
```

Do not make the helper generic over its registry, for example
`<TRegistry extends { logger: Logger }>(container: ServiceContainer<TRegistry>)`.
TypeScript cannot tell whether a key of a generic registry has one or multiple
registrations, so `get()` and `getAll()` reject the key. The same applies to
[modules](/kizuna/guides/modules-and-containers/#modules).

## Package exports

The package root exports these runtime values:

- `ContainerBuilder`
- `interfaceToken`
- `ServiceContainerToken`
- `CircularDependencyError`
- `CaptiveDependencyError`
- `ScopeRequiredError`
- `ContainerValidationError`
- `DisposalError`
- `ServiceNotRegisteredError`
- `RegistrationKindError`
- `ServiceResolutionError`
- `ContainerDisposedError`
- `DisposalInProgressError`
- `RegistrationConflictError`
- `BuilderAlreadyBuiltError`
- `InvalidServiceKeyError`
- `InvalidBuildOptionsError`
- `InvalidRegistrationError`
- `InvalidScopeValuesError`
- `InvalidModuleError`
- `SingletonBorrowError`

It also exports these public types:

- `RootServiceContainer`
- `ServiceContainer`
- `ScopeArguments`
- `ScopeOptions`
- `ScopeValueDeclaration`
- `EmptyScopeOptions`
- `NoDeclaredScopeValues`
- `MultiRegistration`
- `RegistrationKind`
- `SingletonBorrowFailureReason`
- `InterfaceToken`
- `DisposalFailure`
- `DisposalOperation`
- `ContainerBuildOptions`
- `DiagnosticsOptions`
- `DisposeAsyncOptions`
- `DisposalMode`
- `DisposalSignal`
- `ServiceLifetime`
- `DiagnosticListener`
- `DiagnosticListenerErrorHandler`
- `DiagnosticLevel`
- `DiagnosticEvent`
- `DiagnosticContainerKind`
- `UnawaitedCleanupFailedEvent`
- `ContainerBuiltEvent`
- `ScopeStartedEvent`
- `ContainerDisposedEvent`
- `ServiceCreatedEvent`
- `DisposableTransientEvent`
- `UndeclaredDependencyEvent`
- `ValidationIssue`
- `DisposedRegistrationIssue`
- `MissingDependencyIssue`
- `CaptiveDependencyIssue`
- `CircularDependencyIssue`
- `ValidationIssueCode`
- `ValidationPathSegment`

Concrete providers, lifecycle classes, wrappers, and builder helper types are
internal.

Read the [public API hardening migration](https://github.com/shi-rudo/kizuna/blob/main/docs/migrations/public-api-hardening.md)
when you update code that imported an internal symbol.
