# ADR-019: Declared Scope Values

## Status

Accepted. Extends the scopes of ADR-006 and `runInScope()` of ADR-018.

## Context

A scope often stands for one request. Its services need the request, the user, or the
tenant. Before this decision, a scope could not receive a value. Applications used a
mutable scoped holder and filled it after `startScope()`, or async context storage. The
compiler and `build()` could not tell whether the value was there.

## Decision

The builder declares the key and its type. The scope receives the value when it starts:

```typescript
const CurrentUser = interfaceToken<User>()('currentUser');

const container = new ContainerBuilder().declareScopeValue(CurrentUser).build();

container.startScope({ values: { currentUser: user } });
container.runInScope(work, { values: { currentUser: user } });
```

- The key is a registration with the lifetime `scoped`. Validation, captive dependency
  checks, and key conflicts work as for each other key.
- A scope must receive exactly the declared keys. A missing or an unknown key throws an
  `InvalidScopeValuesError` when the scope starts, not at the first lookup.
- The scope copies the values when it starts.
- A scope rejects a Promise and each other thenable. It could not tell who owns the
  result: a factory that awaits the value and returns the result would hand the resource of
  the caller to the scope. Observing the Promise to find out would hide its rejection, or
  start a lazy query. A later version can accept thenables without a breaking change.
- The caller owns the values. The container holds them like a borrowed singleton and
  never cleans them up.
- A factory that creates a value, lends it to a scope, and returns it stays the owner of
  that value. If the factory returns a pending Promise of the scope, `disposeAsync()` waits
  for it, as for the Promise of each other factory. It does not report a rejection: the Promise belongs to the scope.
  A factory that reads the value from a scope that somebody else started
  returns an alias, which the container does not clean up, also when the factory lends the
  value to one more scope. The limits of aliases apply: a read after an `await`, from another
  root, or from a scope that a service of the lent scope started, is not tracked.
- A nested scope does not inherit values, because scopes are independent (ADR-006).
- The root has no value. It throws a `ScopeRequiredError`, also when
  `rootScopedServices` is `allow`.

`startScope()` and `runInScope()` take an options object, as `build()` and
`disposeAsync()` do. More options can follow without a breaking change.

## Alternatives

- **A second type parameter for the values:** each function or module that names only a
  part of the registry would stop to compile with a container that declares a value,
  also when it never starts a scope.
- **An optional argument in the types:** a forgotten value would then show only at
  runtime.
- **A method such as `scope.set(key, value)`:** a service could resolve the key before
  the call, and the value could change while services hold the old one.
- **Inherited values in nested scopes:** a nested scope could then read data that its
  code does not name. Inheritance can follow later without a breaking change.

## Consequences

- The registry type carries the declared values. A function that names only a part of the
  registry does not see them, so a missing value inside it is a runtime error.
- `ServiceContainer` and `ContainerBuilder` have a type-only property `~registry`.
  TypeScript compares registries through it. It keeps the error for a missing key exact.
- A generic function that starts a scope must take `...options: ScopeArguments<TRegistry>`,
  because its registry can declare values.
- `ScopeValueDeclaration`, `EmptyScopeOptions`, and `NoDeclaredScopeValues` are exported,
  so that TypeScript can name them in the declaration file of an exported container.
- The options of `startScope()` are a property lookup in the registry and not a conditional
  type. A conditional type made TypeScript compare each member of a container again for
  each included module.
