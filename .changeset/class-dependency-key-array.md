---
"@shirudo/kizuna": major
---

Take the dependencies of a class registration as one key array, as the factory methods do: `registerScoped('userService', UserService, ['database', 'logger'])`. Before, the keys were separate arguments after the class.

- This applies to `registerSingleton()`, `registerScoped()`, `registerTransient()`, their `*Interface()` variants, `addSingleton()`, `addScoped()`, and `addTransient()`.
- The keys stay positional, and TypeScript checks them as before. The array is optional when the constructor needs no argument.
- The old form does not compile. In JavaScript, it throws an `InvalidRegistrationError` at the registration.
- Read the [migration](https://github.com/shi-rudo/kizuna/blob/main/docs/migrations/class-dependency-key-array.md) for a regular expression that changes most registrations.
