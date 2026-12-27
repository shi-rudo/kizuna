---
"@shirudo/kizuna": major
---

An option that does not exist is now an error, for example `build({ validaton: 'deferred' })`. Before, Kizuna ignored it.

- `build()` throws an `InvalidBuildOptionsError` with the name of the option in `option`.
- `startScope()` throws a `TypeError`, and `runInScope()` rejects with it. This also applies to options that are not an object.
- `disposeAsync()` rejects with a `TypeError` and does not close the container, so you can call it again.

TypeScript reports most of these errors already. It does not report an additional key on an object from a variable, so pass only the options of Kizuna.

The `diagnostics` object can still have other members, because it can be an object of your own with a `listener` method.
