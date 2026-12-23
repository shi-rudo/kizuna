# ADR-017: Dependency Key Array for Class Registrations

## Status

Accepted. Changes the constructor and interface registrations of ADR-003.

## Context

A class registration took its dependency keys as trailing arguments:

```typescript
.registerScoped('userService', UserService, 'database', 'logger')
```

The key of the service and the keys of its dependencies are all strings in one
argument list. A reader must know the method to tell them apart. A registration
with many dependencies has no visible structure.

Factories already take an array of keys before the factory (ADR-016). Classes
and factories therefore used two different forms for the same thing.

## Decision

Each class registration takes its dependency keys as one array after the class:

```typescript
.registerScoped('userService', UserService, ['database', 'logger'])
```

This applies to `registerSingleton()`, `registerScoped()`,
`registerTransient()`, their `*Interface()` variants, `addSingleton()`,
`addScoped()`, and `addTransient()`.

The keys stay positional. TypeScript checks the count, the type, and the
position of each key as before. The array is optional when the constructor needs
no argument. A readonly tuple is valid. An array without fixed keys, such as
`string[]`, does not compile, because the compiler cannot check it.

The trailing form is removed, not deprecated. TypeScript rejects it. In
JavaScript, the registration throws an `InvalidRegistrationError`, so a string
is never read as a list of characters.

The change comes before 1.0, because it breaks each registration that has
dependencies.

The locator form of a factory keeps its trailing keys. They declare lookups, and
the factory does not receive their values.

## Consequences

Classes and factories use one form for the values that Kizuna passes in. The
array separates the dependencies from the key of the service.

For a misspelled key, TypeScript can now suggest the correct one. If a key is
missing, the error shows the type of the whole array and the expected length.
It is longer than the earlier message about the number of arguments.

The array does not prevent every mistake. If two parameters have the same type,
TypeScript accepts their keys in the wrong order.

Applications must change their registrations. The
[migration](../migrations/class-dependency-key-array.md) describes the change.

## Alternatives

- **Keep both forms.** Each method would then have two ways to declare the same
  dependencies, and both would be public API after 1.0.
- **An object with parameter names, for a constructor with several
  parameters.** TypeScript does not expose parameter names to types, and
  minification removes them at runtime. Kizuna would use the order of the
  properties, so the names would look checked, but they would not be.
- **An object with property names, for a constructor that takes one object.**
  TypeScript can check these names. This form can be added later without a
  breaking change, because an object is not an array.

## Related ADRs

- [Unified container API](./003-unified-container-api.md)
- [Injected factory dependencies](./016-injected-factory-dependencies.md)
