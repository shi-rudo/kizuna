# Dependency key array for class registrations

A class registration now takes its dependency keys as one array after the class.
The keys are no longer separate arguments.

This change affects these methods:

- `registerSingleton`, `registerScoped`, `registerTransient`
- `registerSingletonInterface`, `registerScopedInterface`,
  `registerTransientInterface`
- `addSingleton`, `addScoped`, `addTransient`

The factory methods do not change.

## Migration

Put the keys after the class in an array. Keep their order:

```typescript
// Before
builder.registerScoped('userService', UserService, 'database', 'logger');

// After
builder.registerScoped('userService', UserService, ['database', 'logger']);
```

A class without dependencies needs no array:

```typescript
builder.registerSingleton('logger', Logger);
```

An interface token goes into the array like a string key:

```typescript
// Before
builder.registerScoped('userService', UserService, Database, 'logger');

// After
builder.registerScoped('userService', UserService, [Database, 'logger']);
```

## Find the registrations

TypeScript reports each registration in the old form. To change registrations on
one line, use this regular expression in an editor:

- Find: `((?:register|add)(?:Singleton|Scoped|Transient)(?:Interface)?\([^,()\n]+,\s*[\w.]+,\s*)([^\[\s][^()\n]*)\)`
- Replace: `$1[$2])`

Change registrations on several lines by hand.

In JavaScript, a registration in the old form throws an
`InvalidRegistrationError` with the text `needs its dependency keys in one
array`.
