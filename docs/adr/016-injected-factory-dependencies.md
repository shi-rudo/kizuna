# ADR-016: Injected Factory Dependencies

## Status

Accepted.

## Context

A factory receives the container and looks up its dependencies in its body.
Kizuna does not inspect the factory body. Static validation and cleanup order
see only the keys that the registration declares after the factory.

Most factories do not declare their lookups. A missing key, a cycle, or a
captive dependency then shows up only at runtime. The cleanup order also gets
no edge for the lookup. One application had 85 singleton factories with 123
undeclared lookups.

Trailing keys solve this problem only when the author repeats each lookup.
Nothing checks that the list matches the body.

## Decision

Each `register*Factory()` and `add*Factory()` method gets a second form. The
second argument is an array of keys. The factory receives the resolved values
of these keys as positional parameters:

```typescript
builder.registerSingletonFactory(
  'bookingService',
  ['bookingRepository', 'paymentGateway'],
  (repository, gateway) => new BookingService(repository, gateway),
);
```

The keys are the declared dependencies of the registration. Validation and
cleanup order use them like constructor dependencies. The factory does not
receive the container, so it cannot make a lookup that the graph does not see.

TypeScript gets each parameter type from the registry entry of its key. It
uses the same mapping as a constructor dependency: a multi-registration key
gives an array, and a Promise factory value stays a Promise. A `const` type
parameter infers literal keys from the array. An unknown key or a wrong
parameter type does not compile.

A key array without a fixed length, such as `string[]`, can be shorter than
the parameter list of the factory. Each of its values therefore includes
`undefined` in its type. Only a fixed element of a tuple gives a value that is
always present.

At runtime, `Array.isArray()` on the second argument selects the form. The
keys go through the same path as constructor dependencies. Registration
rejects each key that is not a non-empty string with an
`InvalidServiceKeyError`. Resolution resolves the keys in order and passes the
values to the factory.

The locator form stays unchanged. Its overload comes last, because TypeScript
reports a failed overload match against the last overload. A call in the
locator form therefore gets the same error message as before.

## Consequences

A factory can make all of its dependencies visible without a second list.
Build validation then reports missing keys, cycles, and captive dependencies
before the first resolution. Cleanup order follows the keys.

The README recommends the new form. The locator form stays for a factory that
selects a key at runtime or that needs the container itself.

A failed call in the new form reports its TypeScript error against the locator
overload, on the key array argument. The message names the factory type of the
locator form, not the wrong key or parameter.

The new form adds no runtime mechanism. A constructor registration and a
factory with injected dependencies use the same argument path.

## Alternatives

- **Check the trailing keys against the factory body.** Kizuna would have to
  parse function source. Minification and closures make this unreliable.
- **Pass the values and the container.** The factory could then still make an
  undeclared lookup. The graph would again be incomplete.
- **Put the new overload last.** Errors in the new form would then name the
  new form. But each existing locator call with an error would get a new and
  less clear message.

## Related ADRs

- [Fail-fast error handling](./007-fail-fast-error-handling.md)
- [Factory function signature](./009-factory-function-signature.md)
- [Dependency-aware disposal order](./011-dependency-aware-disposal-order.md)
- [Singleton resolution through the root](./015-singleton-resolution-through-the-root.md)
